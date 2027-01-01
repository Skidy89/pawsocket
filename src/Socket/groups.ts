import type { BinaryNode } from "@skidy89/signal-protocol";
import { randomBytes } from "node:crypto";
import {
  areJidsSameUser,
  getChild,
  getChildren,
  isLidJid,
  jidNormalizedUser,
} from "../utils";
import { fromGroupNode, isMe } from "./lid";
import { parseGroupInfo } from "./notifications/group";
import type {
  GroupInfo,
  GroupParticipant,
  GroupUpdate,
} from "./notifications/types";
import { QueryError } from "./queries";
import { SavedCache } from "./saved-cache";
import type { Socket } from "./socket";

const MAX_CACHED_GROUPS = 1_000;
/** not authorized, forbidden, not found: asking again gives the same answer */
const NO_ACCESS_CODES = new Set([401, 403, 404]);

export interface GroupSettings {
  /** only admins can send messages */
  announcement?: boolean;
  /** only admins can edit the group's info */
  locked?: boolean;
  noFrequentlyForwarded?: boolean;
  /** members can report messages to the admins */
  adminReports?: boolean;
  /** joining needs the approval of an admin */
  joinApproval?: boolean;
  /** in seconds; 0 turns disappearing messages off */
  ephemeralDuration?: number;
}

export interface GroupParticipantsUpdate {
  group: string;
  action: "add" | "remove" | "promote" | "demote";
  /** give the phone number of who is known by it, instead of the LID */
  returnJid?: boolean;
  participants: string[];
}

export interface GroupParticipantResult {
  status: "error" | "success";
  jid: string;
  content: BinaryNode[];
}

export interface GroupSettingsUpdate {
  group: string;
  action: GroupUpdate["action"];
  participants?: GroupParticipant[];
  author?: string;
}

/** a setting, and the tags that turn it on and off */
const TOGGLES = [
  ["announcement", "announcement", "not_announcement"],
  ["locked", "locked", "unlocked"],
  [
    "noFrequentlyForwarded",
    "no_frequently_forwarded",
    "frequently_forwarded_ok",
  ],
  ["adminReports", "allow_admin_reports", "not_allow_admin_reports"],
] as const;

const settingNodes = (settings: GroupSettings): BinaryNode[] => {
  const nodes: BinaryNode[] = [];
  for (const [name, on, off] of TOGGLES) {
    const enabled = settings[name];
    if (enabled === undefined) {
      continue;
    }
    nodes.push({ tag: enabled ? on : off, attrs: {} });
  }
  const { ephemeralDuration, joinApproval } = settings;
  if (ephemeralDuration !== undefined) {
    nodes.push(
      ephemeralDuration > 0
        ? { tag: "ephemeral", attrs: { expiration: `${ephemeralDuration}` } }
        : { tag: "not_ephemeral", attrs: {} },
    );
  }
  if (joinApproval !== undefined) {
    nodes.push({
      tag: "membership_approval_mode",
      attrs: {},
      content: [
        { tag: "group_join", attrs: { state: joinApproval ? "on" : "off" } },
      ],
    });
  }
  return nodes;
};

const isIn = (participants: readonly GroupParticipant[], jid: string) => {
  for (const other of participants) {
    if (areJidsSameUser(other.jid, jid)) {
      return true;
    }
  }
  return false;
};

const without = (
  participants: readonly GroupParticipant[],
  removed: readonly GroupParticipant[],
) => participants.filter((participant) => !isIn(removed, participant.jid));

const applyUpdate = (info: GroupInfo, update: GroupUpdate): boolean => {
  switch (update.action) {
    case "add":
      info.participants = [
        ...without(info.participants, update.participants),
        ...update.participants,
      ];
      return true;
    case "remove":
    case "leave":
      info.participants = without(info.participants, update.participants);
      return true;
    case "promote":
    case "demote": {
      const role = update.action === "promote" ? "admin" : undefined;
      const participants: GroupParticipant[] = [];
      for (const participant of info.participants) {
        const { jid } = participant;
        participants.push(
          isIn(update.participants, jid)
            ? {
                jid,
                lid: participant.lid,
                pn: participant.pn,
                username: participant.username,
                displayName: participant.displayName,
                role,
                label: participant.label,
                joinTime: participant.joinTime,
              }
            : participant,
        );
      }
      info.participants = participants;
      return true;
    }
    case "subject":
      info.subject = update.subject;
      info.subjectOwner = update.owner;
      info.subjectOwnerPn = update.ownerPn;
      info.subjectTime = update.time;
      return true;
    case "description":
      info.description = update.description;
      info.descriptionId = update.id;
      info.descriptionOwner = update.owner;
      info.descriptionOwnerPn = update.ownerPn;
      info.descriptionTime = update.time;
      return true;
    case "ephemeral":
      info.ephemeralDuration = update.duration || undefined;
      return true;
    case "announcement":
      info.announcement = update.enabled;
      return true;
    case "locked":
      info.locked = update.enabled;
      return true;
    case "no_frequently_forwarded":
      info.noFrequentlyForwarded = update.enabled;
      return true;
    case "allow_admin_reports":
      info.adminReports = update.enabled;
      return true;
    case "allow_non_admin_sub_group_creation":
      info.nonAdminSubGroupCreation = update.enabled;
      return true;
    case "suspended":
      info.isSuspended = update.enabled;
      return true;
    case "member_add_mode":
      info.memberAddMode = update.mode;
      return true;
    case "membership_approval_mode":
      info.joinApproval = update.state === "on";
      return true;
    case "invite":
    case "membership_request":
      return true;
    case "create":
    case "modify":
    case "dirty":
    case "unknown":
    default:
      return false;
  }
};

export class Groups {
  private readonly cache: SavedCache<GroupInfo>;
  private readonly pending = new Map<string, Promise<GroupInfo>>();
  private readonly unavailable = new Map<string, Error>();

  constructor(private readonly sock: Socket) {
    const { keys } = sock.auth;
    this.cache = new SavedCache<GroupInfo>({
      max: MAX_CACHED_GROUPS,
      storage: sock.config.features.has("OptimalCache")
        ? {
            read: async (ids) => {
              const saved = await keys.get("group-info", ids);
              // saved by a version that read less of the metadata
              for (const [id, record] of saved) {
                if (record.value && !("isSuspended" in record.value)) {
                  saved.delete(id);
                }
              }
              return saved;
            },
            write: async (records) =>
              keys.set({ "group-info": Object.fromEntries(records) }),
          }
        : undefined,
      onError: (error) => sock.reportError(error),
    });
  }

  async createGroup(
    subject: string,
    participants: string[],
  ): Promise<GroupInfo> {
    const id = this.sock.messageTagGenerator.generateMessageId();
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: "@g.us", type: "set", xmlns: "w:g2" },
      content: [
        {
          tag: "create",
          attrs: { subject, key: id },
          content: participants.map((jid) => ({
            tag: "participant",
            attrs: { jid },
          })),
        },
      ],
    });
    const node = getChild(reply, "group");
    if (!node) {
      throw new Error(`No metadata for ${id}`);
    }
    await this.sock.lidMapping.learnExtracted(fromGroupNode(reply));
    return parseGroupInfo(node);
  }

  async leaveGroup(group: string): Promise<void> {
    await this.sock.query({
      tag: "iq",
      attrs: { to: "@g.us", type: "set", xmlns: "w:g2" },
      content: [
        {
          tag: "leave",
          attrs: {},
          content: [{ tag: "group", attrs: { id: group } }],
        },
      ],
    });
    await this.invalidate(group);
  }

  async groupUpdateSubject(group: string, subject: string): Promise<void> {
    await this.change(group, [
      { tag: "subject", attrs: {}, content: Buffer.from(subject, "utf-8") },
    ]);
  }

  async groupParticipantsUpdate({
    group,
    action,
    participants,
    returnJid,
  }: GroupParticipantsUpdate): Promise<GroupParticipantResult[]> {
    const reply = await this.change(group, [
      {
        tag: action,
        attrs: {},
        content: participants.map((jid) => ({
          tag: "participant",
          attrs: { jid },
        })),
      },
    ]).catch((error: unknown) => {
      if (error instanceof QueryError && error.code === 403) {
        throw new Error(`Not an admin of ${group}`);
      }
      return undefined;
    });
    if (!reply) {
      throw new Error(`Failed to ${action} participants of ${group}`);
    }
    const child = getChild(reply, action);
    if (!child) {
      throw new Error(`cannot ${action} participants of ${group}`);
    }

    const results: GroupParticipantResult[] = [];
    for (const participant of getChildren(child, "participant")) {
      const { jid, error } = participant.attrs;
      if (!jid) {
        throw new Error("participant missing jid");
      }
      results.push(
        error
          ? // probably will be better to throw an error, so the query refuses and the developer can handle it
            { status: "error", jid, content: [] }
          : {
              status: "success",
              jid: jidNormalizedUser(jid),
              content: [participant],
            },
      );
    }
    if (!returnJid) {
      return results;
    }

    const lids: string[] = [];
    for (const { status, jid } of results) {
      if (status === "success" && isLidJid(jid)) {
        lids.push(jid);
      }
    }
    const pns = await this.sock.lidMapping.getPns(lids);
    for (const result of results) {
      if (result.status === "success") {
        result.jid = pns.get(result.jid) ?? result.jid;
      }
    }
    return results;
  }

  async groupUpdateDescription(
    group: string,
    description?: string,
  ): Promise<void> {
    const { descriptionId } = await this.fetchMetadata(group);
    const attrs: BinaryNode["attrs"] = {
      id: randomBytes(8).toString("hex").toUpperCase(),
    };
    if (descriptionId) {
      attrs["prev"] = descriptionId;
    }
    if (!description) {
      attrs["delete"] = "true";
    }
    await this.change(group, [
      {
        tag: "description",
        attrs,
        content: description
          ? [
              {
                tag: "body",
                attrs: {},
                content: Buffer.from(description, "utf-8"),
              },
            ]
          : undefined,
      },
    ]);
  }

  async groupUpdateSettings(
    group: string,
    settings: GroupSettings,
  ): Promise<void> {
    const nodes = settingNodes(settings);
    if (nodes.length) {
      await this.change(group, nodes);
    }
  }

  async get(group: string): Promise<GroupInfo> {
    const refused = this.unavailable.get(group);
    if (refused) {
      throw refused;
    }
    const cached = (await this.cache.getMany([group])).get(group);
    if (cached && this.cache.isTrusted(group)) {
      return cached;
    }

    const request = this.pending.get(group) ?? this.fetchMetadata(group);
    this.pending.set(group, request);
    try {
      const info = await request;
      const isCurrent =
        this.pending.get(group) === request || this.cache.peek(group) === info;
      if (!isCurrent) {
        return await this.get(group);
      }
      if (this.cache.peek(group) !== info) {
        this.cache.setFresh(group, info);
        await this.cache.flush();
      }
      return info;
    } catch (error) {
      if (
        this.pending.get(group) === request &&
        error instanceof QueryError &&
        NO_ACCESS_CODES.has(error.code)
      ) {
        this.unavailable.set(
          group,
          new QueryError(error.code, error.text, error.node),
        );
      }
      throw error;
    } finally {
      if (this.pending.get(group) === request) {
        this.pending.delete(group);
      }
    }
  }

  async apply(group: string, updates: readonly GroupUpdate[], author?: string) {
    this.pending.delete(group);
    await this.cache.getMany([group]);
    for (const update of updates) {
      this.applyOne(group, update);
      this.sock.emit("group-update", { group, author, action: update.action });
    }
    await this.cache.flush();
  }

  peek(group: string): GroupInfo | undefined {
    return this.cache.peek(group);
  }

  async invalidate(group: string) {
    this.forget(group);
    await this.cache.flush();
  }

  async invalidateAll() {
    this.pending.clear();
    this.unavailable.clear();
    await this.cache.clear();
  }

  confirm() {
    this.cache.confirm();
  }

  disconnect() {
    this.pending.clear();
    this.unavailable.clear();
    this.cache.disconnect();
  }

  release() {
    this.cache.release();
  }

  private async change(group: string, content: BinaryNode[]) {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: group, type: "set", xmlns: "w:g2" },
      content,
    });
    await this.invalidate(group);
    return reply;
  }

  private forget(group: string) {
    this.pending.delete(group);
    this.cache.delete(group);
  }

  private applyOne(group: string, update: GroupUpdate) {
    this.pending.delete(group);
    if (update.action === "dirty") {
      for (const jid of update.groups) {
        this.unavailable.delete(jid);
        this.forget(jid);
      }
      return;
    }
    if (update.action === "create") {
      this.unavailable.delete(group);
      this.cache.setFresh(group, update.group);
      return;
    }
    if (update.action === "add" && this.includesMe(update.participants)) {
      this.unavailable.delete(group);
      this.cache.delete(group);
      return;
    }
    const isGone =
      (update.action === "unknown" && update.tag === "delete") ||
      ((update.action === "remove" || update.action === "leave") &&
        this.includesMe(update.participants));
    if (isGone) {
      this.cache.delete(group);
      this.unavailable.set(group, new Error(`Not a member of ${group}`));
      return;
    }
    const info = this.cache.peek(group);
    if (!info) {
      this.cache.delete(group);
    } else if (applyUpdate(info, update)) {
      this.cache.set(group, info);
    } else {
      this.cache.delete(group);
    }
  }

  private includesMe(participants: readonly GroupParticipant[]) {
    const { me } = this.sock.auth.creds;
    return participants.some(
      ({ jid, lid, pn }) => isMe(jid, me) || isMe(lid, me) || isMe(pn, me),
    );
  }
  async inviteCode(jid: string) {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: jid, type: "get", xmlns: "w:g2" },
      content: [{ tag: "invite", attrs: {} }],
    });
    const code = getChild(reply, "invite")?.attrs["code"];
    if (!code) {
      throw new Error(`Cannot get invite code for ${jid}`);
    }
    return code;
  }
  async revokeInvite(jid: string) {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: jid, type: "set", xmlns: "w:g2" },
      content: [{ tag: "invite", attrs: {} }],
    });
    const code = getChild(reply, "invite")?.attrs["code"];
    if (!code) {
      throw new Error(`Cannot get invite code for ${jid}`);
    }
    return code;
  }
  async inviteInfo(code: string): Promise<GroupInfo> {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: "@g.us", type: "get", xmlns: "w:g2" },
      content: [{ tag: "invite", attrs: { code } }],
    });
    const node = getChild(reply, "group");
    if (!node) {
      throw new Error("No group behind that invite");
    }
    return parseGroupInfo(node);
  }
  async acceptInvite(
    code: string,
  ): Promise<{ group: string; pending: boolean }> {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: "@g.us", type: "set", xmlns: "w:g2" },
      content: [{ tag: "invite", attrs: { code } }],
    });
    const joined = getChild(reply, "group");
    const requested = getChild(reply, "membership_approval_request");
    const group = joined?.attrs["jid"] ?? requested?.attrs["jid"];
    if (!group) {
      throw new Error("No group found in the invite response");
    }
    const jid = group.includes("@") ? group : `${group}@g.us`;
    if (joined) {
      await this.invalidate(jid);
    }
    return { group: jid, pending: !joined && !!requested };
  }
  async participating(): Promise<GroupInfo[]> {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: "@g.us", type: "get", xmlns: "w:g2" },
      content: [
        {
          tag: "participating",
          attrs: {},
          content: [
            { tag: "participants", attrs: {} },
            { tag: "description", attrs: {} },
          ],
        },
      ],
    });
    await this.sock.lidMapping.learnExtracted(fromGroupNode(reply));
    const groups: GroupInfo[] = [];
    for (const node of getChildren(getChild(reply, "groups"), "group")) {
      const info = parseGroupInfo(node);
      groups.push(info);
      this.unavailable.delete(info.id);
      this.cache.set(info.id, info);
    }
    return groups;
  }
  async membershipRequests(
    group: string,
  ): Promise<{ jid: string; requestedAt: Date | undefined }[]> {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: group, type: "get", xmlns: "w:g2" },
      content: [{ tag: "membership_approval_requests", attrs: {} }],
    });
    return getChildren(
      getChild(reply, "membership_approval_requests"),
      "membership_approval_request",
    ).flatMap(({ attrs }) =>
      attrs["jid"]
        ? [
            {
              jid: attrs["jid"],
              requestedAt: attrs["request_time"]
                ? new Date(Number(attrs["request_time"]) * 1000)
                : undefined,
            },
          ]
        : [],
    );
  }
  async memberShipRequestAction(
    group: string,
    participants: readonly string[],
    action: "approve" | "reject",
  ): Promise<{ jid: string; error: number | undefined }[]> {
    const reply = await this.change(group, [
      {
        tag: "membership_requests_action",
        attrs: {},
        content: [
          {
            tag: action,
            attrs: {},
            content: participants.map((jid) => ({
              tag: "participant",
              attrs: { jid },
            })),
          },
        ],
      },
    ]);
    return getChildren(
      getChild(getChild(reply, "membership_requests_action"), action),
      "participant",
    ).flatMap(({ attrs }) =>
      attrs["jid"]
        ? [
            {
              jid: attrs["jid"],
              error: attrs["error"] ? Number(attrs["error"]) : undefined,
            },
          ]
        : [],
    );
  }

  private async fetchMetadata(group: string): Promise<GroupInfo> {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: group, type: "get", xmlns: "w:g2" },
      content: [{ tag: "query", attrs: { request: "interactive" } }],
    });
    const node = getChild(reply, "group");
    if (!node) {
      throw new Error(`No metadata for ${group}`);
    }
    await this.sock.lidMapping.learnExtracted(fromGroupNode(reply));
    return parseGroupInfo(node);
  }
}
