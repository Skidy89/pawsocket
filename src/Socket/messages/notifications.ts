import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  areJidsSameUser,
  getBinaryContent,
  getChild,
  getChildren,
  getContentString,
  GROUP_SERVER,
  jidEncode,
  jidNormalizedUser,
} from "../../utils";
import { pairFrom } from "../signal/lidMapping-Extract";

export interface GroupParticipant {
  jid: string;
  lid?: string;
  pn?: string;
  username?: string;
  role?: string;
}

export interface GroupInfo {
  id: string;
  subject?: string;
  creation?: number;
  owner?: string;
  ownerPn?: string;
  description?: string;
  addressingMode?: string;
  linkedParent?: string;
  ephemeralDuration?: number;
  memberAddMode?: string;
  announcement: boolean;
  locked: boolean;
  isCommunity: boolean;
  joinApproval: boolean;
  participants: GroupParticipant[];
}

export type GroupUpdate =
  | { action: "create"; group: GroupInfo }
  | {
      action: "add" | "remove" | "leave" | "promote" | "demote" | "modify";
      participants: GroupParticipant[];
    }
  | { action: "subject"; subject?: string }
  | { action: "description"; description?: string }
  | { action: "ephemeral"; duration: number }
  | { action: "announcement" | "locked"; enabled: boolean }
  | { action: "invite"; code?: string }
  | { action: "member_add_mode"; mode?: string }
  | { action: "membership_approval_mode"; state?: string }
  | {
      action: "membership_request";
      status: "created" | "revoked" | "rejected";
      method?: string;
      participants: GroupParticipant[];
    }
  | { action: "unknown"; tag: string };

export type NewsletterUpdate =
  | { action: "reaction"; serverId?: string; reaction?: string }
  | { action: "view"; serverId?: string; count: number }
  | { action: "participant"; user?: string; change?: string; role?: string }
  | { action: "settings"; name?: string; description?: string }
  | { action: "message"; serverId?: string }
  | { action: "unknown"; tag: string };

export type AccountUpdate =
  | { action: "disappearing_mode"; duration: number; timestamp: number }
  | { action: "blocklist"; items: { jid?: string; blocked: boolean }[] }
  | { action: "unknown"; tag: string };

export type EncryptUpdate =
  | { action: "count"; count: number }
  | { action: "digest" }
  | { action: "identity" }
  | { action: "unknown"; tag: string };

export interface NotificationDevice {
  jid: string;
  lid?: string;
  keyIndex?: number;
}

export interface TrustedContactToken {
  token: Buffer;
  timestamp: number;
}

export type MediaRetryResult =
  { ciphertext: Buffer; iv: Buffer } | { errorCode: number };

export type NotificationContent =
  | { type: "w:gp2"; updates: GroupUpdate[] }
  | { type: "newsletter"; updates: NewsletterUpdate[] }
  | { type: "account_sync"; updates: AccountUpdate[] }
  | { type: "encrypt"; updates: EncryptUpdate[] }
  | { type: "devices"; action?: string; devices: NotificationDevice[] }
  | {
      type: "contacts";
      action?: string;
      oldJid?: string;
      newJid?: string;
    }
  | {
      type: "picture";
      action?: "set" | "delete";
      pictureId?: string;
      setBy?: string;
    }
  | { type: "server_sync"; collections: { name: string; version: number }[] }
  | {
      type: "mediaretry";
      key: {
        id?: string;
        remoteJid?: string;
        fromMe: boolean;
        participant?: string;
      };
      result: MediaRetryResult;
    }
  | {
      type: "mex";
      operation?: string;
      data: Record<string, unknown>;
      errors: unknown[];
    }
  | {
      type: "link_code_companion_reg";
      stage?: string;
      ref?: Buffer;
      forceManualRefresh: boolean;
    }
  | { type: "privacy_token"; tokens: TrustedContactToken[] }
  | { type: "unknown"; name?: string };

export type IncomingNotification = NotificationContent & {
  id?: string;
  from: string;
  author?: string;
  timestamp: number;
  stanza: BinaryNode;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const getChildString = (node: BinaryNode | undefined, tag: string) =>
  getContentString(getChild(node, tag));

const optionalNumber = (value: string | undefined) =>
  value === undefined ? undefined : Number(value);

const parseParticipant = ({ attrs }: BinaryNode): GroupParticipant[] => {
  const jid = attrs["jid"];
  if (!jid) return [];
  return [
    {
      jid,
      ...(pairFrom(jid, attrs["phone_number"]) ?? pairFrom(jid, attrs["lid"])),
      username: attrs["participant_username"] ?? attrs["username"],
      role: attrs["type"],
    },
  ];
};

const parseParticipants = (node: BinaryNode, tag = "participant") =>
  getChildren(node, tag).flatMap(parseParticipant);

const parseGroupInfo = (group: BinaryNode): GroupInfo => {
  const { attrs } = group;
  const id = attrs["id"];
  if (!id) throw new Error("Missing group id in create notification");
  return {
    id: id.includes("@") ? id : jidEncode(id, GROUP_SERVER),
    subject: attrs["subject"],
    creation: optionalNumber(attrs["creation"]),
    owner: attrs["creator"],
    ownerPn: attrs["creator_pn"],
    description: getChildString(getChild(group, "description"), "body"),
    addressingMode: attrs["addressing_mode"],
    linkedParent: getChild(group, "linked_parent")?.attrs["jid"],
    ephemeralDuration: optionalNumber(
      getChild(group, "ephemeral")?.attrs["expiration"],
    ),
    memberAddMode: getChildString(group, "member_add_mode"),
    announcement: !!getChild(group, "announcement"),
    locked: !!getChild(group, "locked"),
    isCommunity: !!getChild(group, "parent"),
    joinApproval: !!getChild(group, "membership_approval_mode"),
    participants: parseParticipants(group),
  };
};

const parseGroupUpdate = (node: BinaryNode, child: BinaryNode): GroupUpdate => {
  const { participant: author, participant_pn: authorPn } = node.attrs;
  const isAuthor = (jid: string | undefined) =>
    areJidsSameUser(jid, author) || areJidsSameUser(jid, authorPn);

  switch (child.tag) {
    case "create": {
      const group = getChild(child, "group");
      if (!group) throw new Error("Missing group in create notification");
      return { action: "create", group: parseGroupInfo(group) };
    }
    case "add":
    case "remove":
    case "promote":
    case "demote":
    case "modify": {
      const participants = parseParticipants(child);
      const left =
        child.tag === "remove" &&
        participants.length === 1 &&
        isAuthor(participants[0]?.jid);
      return { action: left ? "leave" : child.tag, participants };
    }
    case "subject":
      return { action: "subject", subject: child.attrs["subject"] };
    case "description":
      return {
        action: "description",
        description: getChildString(child, "body"),
      };
    case "ephemeral":
    case "not_ephemeral":
      return {
        action: "ephemeral",
        duration: Number(child.attrs["expiration"] ?? 0),
      };
    case "announcement":
    case "not_announcement":
      return {
        action: "announcement",
        enabled: child.tag === "announcement",
      };
    case "locked":
    case "unlocked":
      return { action: "locked", enabled: child.tag === "locked" };
    case "invite":
      return { action: "invite", code: child.attrs["code"] };
    case "member_add_mode":
      return { action: "member_add_mode", mode: getContentString(child) };
    case "membership_approval_mode":
      return {
        action: "membership_approval_mode",
        state: getChild(child, "group_join")?.attrs["state"],
      };
    case "created_membership_requests":
    case "revoked_membership_requests": {
      const listed = [
        ...parseParticipants(child),
        ...parseParticipants(child, "requested_user"),
      ];
      const participants =
        listed.length || !author
          ? listed
          : [{ jid: author, ...pairFrom(author, authorPn) }];
      const status =
        child.tag === "created_membership_requests"
          ? "created"
          : isAuthor(participants[0]?.jid)
            ? "revoked"
            : "rejected";
      return {
        action: "membership_request",
        status,
        method: child.attrs["request_method"],
        participants,
      };
    }
    default:
      return { action: "unknown", tag: child.tag };
  }
};

const parseNewsletterUpdate = (child: BinaryNode): NewsletterUpdate => {
  const { attrs, tag } = child;
  switch (tag) {
    case "reaction":
      return {
        action: "reaction",
        serverId: attrs["message_id"],
        reaction: getChildString(child, "reaction"),
      };
    case "view":
      return {
        action: "view",
        serverId: attrs["message_id"],
        count: Number(getContentString(child) ?? 0),
      };
    case "participant":
      return {
        action: "participant",
        user: attrs["jid"],
        change: attrs["action"],
        role: attrs["role"],
      };
    case "update": {
      const settings = getChild(child, "settings");
      return {
        action: "settings",
        name: getChildString(settings, "name"),
        description: getChildString(settings, "description"),
      };
    }
    case "message":
      return {
        action: "message",
        serverId: attrs["message_id"] ?? attrs["server_id"],
      };
    default:
      return { action: "unknown", tag };
  }
};

const parseAccountUpdate = (child: BinaryNode): AccountUpdate => {
  switch (child.tag) {
    case "disappearing_mode":
      return {
        action: "disappearing_mode",
        duration: Number(child.attrs["duration"] ?? 0),
        timestamp: Number(child.attrs["t"] ?? 0),
      };
    case "blocklist":
      return {
        action: "blocklist",
        items: getChildren(child, "item").map(({ attrs }) => ({
          jid: attrs["jid"],
          blocked: attrs["action"] === "block",
        })),
      };
    default:
      return { action: "unknown", tag: child.tag };
  }
};

const parseEncryptUpdate = (child: BinaryNode): EncryptUpdate => {
  switch (child.tag) {
    case "count":
      return { action: "count", count: Number(child.attrs["value"] ?? 0) };
    case "digest":
    case "identity":
      return { action: child.tag };
    default:
      return { action: "unknown", tag: child.tag };
  }
};

const parseMediaRetryResult = (node: BinaryNode): MediaRetryResult => {
  const error = getChild(node, "error");
  if (error) return { errorCode: Number(error.attrs["code"] ?? 0) };
  const encrypted = getChild(node, "encrypt");
  const ciphertext = getBinaryContent(getChild(encrypted, "enc_p"));
  const iv = getBinaryContent(getChild(encrypted, "enc_iv"));
  return ciphertext && iv ? { ciphertext, iv } : { errorCode: 404 };
};

const parseMex = (node: BinaryNode): NotificationContent => {
  const mex = getChild(node, "mex");
  const payload = mex?.content
    ? mex
    : (getChild(node, "update") ?? getChildren(node)[0]);
  const content = getContentString(payload);
  if (!content) throw new Error("Missing payload in mex notification");
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed)) throw new Error("Invalid payload in mex notification");
  const { operation, data, errors } = parsed;
  return {
    type: "mex",
    operation:
      typeof operation === "string" ? operation : payload?.attrs["op_name"],
    data: isRecord(data) ? data : parsed,
    errors: Array.isArray(errors) ? errors : [],
  };
};

export const parseNotification = (node: BinaryNode): NotificationContent => {
  const children = getChildren(node);
  const [child] = children;
  const type = node.attrs["type"];

  switch (type) {
    case "w:gp2":
      return {
        type,
        updates: children.map((update) => parseGroupUpdate(node, update)),
      };
    case "newsletter":
      return { type, updates: children.map(parseNewsletterUpdate) };
    case "account_sync":
      return { type, updates: children.map(parseAccountUpdate) };
    case "encrypt":
      return { type, updates: children.map(parseEncryptUpdate) };
    case "devices":
      return {
        type,
        action: child?.tag,
        devices: getChildren(child, "device").flatMap(({ attrs }) =>
          attrs["jid"]
            ? [
                {
                  jid: attrs["jid"],
                  lid: attrs["lid"],
                  keyIndex: optionalNumber(attrs["key-index"]),
                },
              ]
            : [],
        ),
      };
    case "contacts":
      return {
        type,
        action: child?.tag,
        oldJid: child?.attrs["old"],
        newJid: child?.attrs["new"],
      };
    case "picture": {
      const set = getChild(node, "set");
      const picture = set ?? getChild(node, "delete");
      return {
        type,
        action: set ? "set" : picture ? "delete" : undefined,
        pictureId: set?.attrs["id"],
        setBy: picture?.attrs["author"],
      };
    }
    case "server_sync":
      return {
        type,
        collections: getChildren(node, "collection").flatMap(({ attrs }) =>
          attrs["name"]
            ? [{ name: attrs["name"], version: Number(attrs["version"] ?? 0) }]
            : [],
        ),
      };
    case "mediaretry": {
      const rmr = getChild(node, "rmr");
      return {
        type,
        key: {
          id: node.attrs["id"],
          remoteJid: rmr?.attrs["jid"],
          fromMe: rmr?.attrs["from_me"] === "true",
          participant: rmr?.attrs["participant"],
        },
        result: parseMediaRetryResult(node),
      };
    }
    case "mex":
      return parseMex(node);
    case "link_code_companion_reg": {
      const link = getChild(node, "link_code_companion_reg");
      return {
        type,
        stage: link?.attrs["stage"],
        ref: getBinaryContent(getChild(link, "link_code_pairing_ref")),
        forceManualRefresh: link?.attrs["force_manual_refresh"] === "true",
      };
    }
    case "privacy_token":
      return {
        type,
        tokens: getChildren(getChild(node, "tokens"), "token").flatMap(
          (item) => {
            const token = getBinaryContent(item);
            const timestamp = Number(item.attrs["t"] ?? 0);
            return item.attrs["type"] === "trusted_contact" &&
              token &&
              timestamp
              ? [{ token, timestamp }]
              : [];
          },
        ),
      };
    default:
      return { type: "unknown", name: type };
  }
};

export const toIncomingNotification = (
  node: BinaryNode,
  from: string,
): IncomingNotification => ({
  ...parseNotification(node),
  id: node.attrs["id"],
  from: jidNormalizedUser(from),
  author: node.attrs["participant"],
  timestamp: Number(node.attrs["t"] ?? 0),
  stanza: node,
});
