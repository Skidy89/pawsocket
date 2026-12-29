import type { BinaryNode } from "@skidy89/signal-protocol";
import Long from "long";
import { encodeSignedDeviceIdentity } from "../../crypto/signal-utils";
import { proto, type WAMessage } from "../../defaults";
import {
  encodeWAMessage,
  isBot,
  isGroupJid,
  isLidJid,
  isUserJid,
  jidDecode,
  jidEncode,
  jidNormalizedUser,
  KeyedMutex,
  LID_SERVER,
  padRandomMax16,
  S_WHATSAPP_NET,
  TimeMs,
  toError,
  unixTimestampSeconds,
} from "../../utils";
import { hashDevices } from "../devices";
import { isMe } from "../lid";
import { MessageRefusedError } from "../queries";
import { DeletedDeviceError, type Plaintext } from "../signal";
import type { Socket } from "../socket";
import { buildButtonsContent } from "./build-buttons";
import { buildContent, buildText } from "./build-content";
import { buildContext } from "./build-context";
import {
  buildInteractiveContent,
  fromNativeButtons,
} from "./build-interactive";
import { buildMedia, isMediaContent } from "./build-media";
import { normalizeMessageContent } from "./content";
import { getBizBinaryNode } from "./interactive-utils";
import { SenderKeyHolders } from "./key-holders";
import { kindOf, type MessageKind } from "./kind";
import type {
  AnyMediaContent,
  AnyMessageContent,
  ButtonsMessageContent,
  InteractiveMessageContent,
  QuotedMessage,
} from "./message-content";
import { RecentMessages, type SentMessage } from "./recent";
import { distributionKeyId, rotationReason } from "./sender-key-rotation";
import {
  buildReportingNode,
  canHaveReportingToken,
  editedIdOf,
  withMessageSecret,
} from "./reporting";
import type { MessageRef } from "./types";

const RESEND_TIMEOUT_MS = 5 * TimeMs.Minute;

export interface MessageOpts {
  messageId?: string;
  /** more attributes for the `<message>`, such as `edit` */
  additionalAttributes?: Record<string, string>;
  /** more children for the `<message>`, such as `<meta>` */
  additionalNodes?: BinaryNode[];
  /** this includes biz nodes for interactive Messages */
  shouldIncludeBizNodes?: boolean;
  /** wait for ack */
  waitForAck?: boolean;
}

export interface SendMessageOpts extends MessageOpts {
  quoted?: QuotedMessage;
}

interface Outgoing {
  id: string;
  chat: string;
  message: proto.Message;
  content: Uint8Array;
  kind: MessageKind;
  opts: MessageOpts;
  reporting: BinaryNode | undefined;
}

interface Built {
  node: BinaryNode;
  phash: string;
  devices: ReadonlySet<string>;
}

interface Delivery {
  outgoing: Outgoing;
  devices: ReadonlySet<string>;
  excludedUsers: ReadonlySet<string>;
  ackedAt: number;
}

interface Recipient {
  jid: string;
  content: Uint8Array;
}

interface Encrypted {
  encs: Map<string, BinaryNode>;
  failed: Map<string, Error>;
}

const encNode = (
  type: string,
  content: Uint8Array,
  { mediaType, isHidden }: MessageKind,
  count?: number,
): BinaryNode => {
  const attrs: Record<string, string> = { v: "2", type };
  if (mediaType) {
    attrs["mediatype"] = mediaType;
  }
  if (isHidden) {
    attrs["decrypt-fail"] = "hide";
  }
  if (count !== undefined) {
    attrs["count"] = String(count);
  }
  return { tag: "enc", attrs, content };
};

const encode = (message: proto.Message) =>
  proto.Message.encode(message).finish();

const userOf = (jid: string) => jidDecode(jid)?.user ?? jid;

const isOutdated = (ack: BinaryNode, phash: string) => {
  const expected = ack.attrs["phash"];
  return !!expected && expected !== phash;
};

const revokedIdOf = (message: proto.Message) => {
  const protocol = normalizeMessageContent(message)?.protocolMessage;
  return protocol?.type === proto.Message_ProtocolMessage_Type.REVOKE
    ? protocol.key?.id
    : undefined;
};

const POLL_META: BinaryNode = {
  tag: "meta",
  attrs: { polltype: "creation" },
};

const copyOpts = (opts: MessageOpts): MessageOpts => ({
  messageId: opts.messageId,
  additionalAttributes: opts.additionalAttributes,
  additionalNodes: opts.additionalNodes,
  shouldIncludeBizNodes: opts.shouldIncludeBizNodes,
  waitForAck: opts.waitForAck,
});

const withPollMeta = (opts: MessageOpts) => {
  const copy = copyOpts(opts);
  copy.additionalNodes = [...(opts.additionalNodes ?? []), POLL_META];
  return copy;
};

const withEdit = (opts: MessageOpts, edit: string) => {
  const copy = copyOpts(opts);
  copy.additionalAttributes = Object.fromEntries([
    ...Object.entries(opts.additionalAttributes ?? {}),
    ["edit", edit],
  ]);
  return copy;
};

const withBizNodes = (opts: MessageOpts) => {
  const copy = copyOpts(opts);
  copy.shouldIncludeBizNodes ??= true;
  return copy;
};

const deviceSent = (chat: string, message: proto.Message): proto.Message => ({
  deviceSentMessage: { destinationJid: chat, message },
  messageContextInfo: message.messageContextInfo,
});

export class SendingSocket {
  readonly recent: RecentMessages;
  private readonly locks = new KeyedMutex();
  readonly keyHolders: SenderKeyHolders;
  private readonly resendable = new Map<string, Set<string>>();

  constructor(private readonly sock: Socket) {
    this.recent = new RecentMessages(sock);
    this.keyHolders = new SenderKeyHolders(sock);
  }

  async sendContent(
    jid: string,
    content: AnyMessageContent,
    opts: SendMessageOpts = {},
  ): Promise<WAMessage> {
    if (content.delete) {
      return this.buildDelete(jid, content.delete, opts);
    }
    if (content.interactive) {
      return this.sendInteractive(jid, content, opts);
    }
    if (content.buttons) {
      return this.sendButtons(jid, content, opts);
    }
    if (content.nativeButtons) {
      return this.sendInteractive(jid, fromNativeButtons(content), opts);
    }
    const chat = await this.chatOf(jid);
    if (content.react) {
      return this.send(chat, buildContent(content, chat, undefined), opts);
    }
    const contextInfo = this.contextOf(
      chat,
      content.contextInfo,
      content.mentions,
      opts.quoted,
    );
    if (isMediaContent(content)) {
      return this.send(
        chat,
        await buildMedia(this.sock.mediaConn, content, contextInfo),
        opts,
      );
    }
    if (content.edit) {
      const edited = buildText(content.text, contextInfo);
      return this.buildEdit(chat, content.edit, edited, opts);
    }
    return this.send(
      chat,
      buildContent(content, chat, contextInfo),
      content.poll ? withPollMeta(opts) : opts,
    );
  }

  async prepareMessageMedia(content: AnyMediaContent): Promise<proto.Message> {
    if (!isMediaContent(content)) {
      throw new Error("The content has no media");
    }
    const contextInfo = buildContext({
      chat: "",
      me: "",
      base: content.contextInfo,
      mentions: content.mentions,
      quoted: undefined,
    });
    return buildMedia(this.sock.mediaConn, content, contextInfo);
  }

  async sendInteractive(
    jid: string,
    content: InteractiveMessageContent,
    opts: SendMessageOpts = {},
  ): Promise<WAMessage> {
    const chat = await this.chatOf(jid);
    const contextInfo = this.contextOf(
      chat,
      content.interactive.contextInfo,
      content.mentions,
      opts.quoted,
    );
    const message = buildInteractiveContent(content, contextInfo);
    return this.send(chat, message, withBizNodes(opts));
  }

  async sendButtons(
    jid: string,
    { buttons, mentions }: ButtonsMessageContent,
    opts: SendMessageOpts = {},
  ): Promise<WAMessage> {
    const chat = await this.chatOf(jid);
    const contextInfo = this.contextOf(
      chat,
      buttons.contextInfo,
      mentions,
      opts.quoted,
    );
    const message = buildButtonsContent(buttons, contextInfo);
    return this.send(chat, message, withBizNodes(opts));
  }

  private contextOf(
    chat: string,
    base: proto.ContextInfo | undefined,
    mentions: string[] | undefined,
    quoted: QuotedMessage | undefined,
  ) {
    const isLid =
      isLidJid(chat) || this.sock.groups.peek(chat)?.addressingMode === "lid";
    const me = quoted?.key?.fromMe ? this.ownAddress(isLid).user : "";
    return buildContext({ chat, me, base, mentions, quoted });
  }

  async buildDelete(
    jid: string,
    key: MessageRef | undefined,
    opts: MessageOpts = {},
  ) {
    if (!key?.id) {
      throw new Error("Cannot delete message without key");
    }
    const chat = await this.chatOf(jid);
    const author = key.participant ?? key.senderJid;
    const fromMe = key.fromMe || isMe(author, this.sock.auth.creds.me);
    if (!fromMe && !isGroupJid(chat)) {
      throw new Error("Cannot delete message sent by another user");
    }
    if (!fromMe && !author) {
      throw new Error("Cannot delete message without its participant");
    }
    return this.send(
      chat,
      {
        protocolMessage: {
          key: {
            id: key.id,
            remoteJid: chat,
            fromMe,
            participant:
              !fromMe && author ? jidNormalizedUser(author) : undefined,
          },
          type: proto.Message_ProtocolMessage_Type.REVOKE,
        },
      },
      withEdit(opts, fromMe ? "7" : "8"),
    );
  }

  /** builds an edit message */
  async buildEdit(
    jid: string,
    key: WAMessage["key"],
    edit: proto.Message,
    opts: MessageOpts = {},
  ): Promise<WAMessage> {
    if (!key) {
      throw new Error("Cannot edit message without key");
    }
    const chat = await this.chatOf(jid);
    const targetId = key.id;
    const isMyId = key.fromMe;
    if (!isMyId) {
      throw new Error("Cannot edit message sent by another user");
    }
    const msg = await this.send(
      chat,
      {
        editedMessage: {
          message: {
            protocolMessage: {
              key: {
                id: targetId,
                remoteJid: key.remoteJid,
                fromMe: true,
              },
              type: proto.Message_ProtocolMessage_Type.MESSAGE_EDIT,
              editedMessage: edit,
              timestampMs: Long.fromNumber(Date.now(), true),
            },
          },
        },
      },
      withEdit(opts, "1"),
    );
    return msg;
  }
  async send(
    jid: string,
    original: proto.Message,
    opts: MessageOpts = {},
  ): Promise<WAMessage> {
    const chat = await this.chatOf(jid);
    const message = await this.withSecret(chat, original);
    const id =
      opts.messageId ?? this.sock.messageTagGenerator.generateMessageId();
    const revokedId = revokedIdOf(message);
    if (revokedId) {
      this.resendable.delete(revokedId);
    }
    const excludedUsers = new Set<string>();
    this.resendable.set(id, excludedUsers);
    let ack: BinaryNode = {
      tag: "ack",
      attrs: { t: String(unixTimestampSeconds()) },
    };
    try {
      const { answer, outgoing, built } = await this.locks.run(
        chat,
        async () => {
          const content = encode(message);
          const prepared: Outgoing = {
            id,
            chat,
            message,
            content,
            kind: kindOf(message),
            opts,
            reporting: this.reportingNode({ id, chat, message, content }),
          };
          const stanza = await this.buildMessage(prepared);
          // a device may ask for it again before the server has answered
          this.recent.add(id, chat, content);
          return {
            answer: this.sock.sendMessageNode(stanza.node),
            outgoing: prepared,
            built: stanza,
          };
        },
      );
      if (opts.waitForAck) {
        ack = await this.settle(chat, answer, built.phash);
        if (isOutdated(ack, built.phash)) {
          this.sendToMissed({
            outgoing,
            devices: built.devices,
            excludedUsers,
            ackedAt: performance.now(),
          }).catch((error: unknown) => this.sock.reportError(error));
        } else {
          this.stopResending(id, excludedUsers);
        }
      } else {
        void this.settle(chat, answer, built.phash)
          .then((settledAck) => {
            if (isOutdated(settledAck, built.phash)) {
              this.sendToMissed({
                outgoing,
                devices: built.devices,
                excludedUsers,
                ackedAt: performance.now(),
              }).catch((error: unknown) => this.sock.reportError(error));
              return undefined;
            } else {
              this.stopResending(id, excludedUsers);
              return settledAck;
            }
          })
          .catch((error: unknown) => {
            this.stopResending(id, excludedUsers);
            this.sock.logger?.warn(
              "[SEND] cannot wait for server ACK",
              chat,
              toError(error).message,
            );
          });
      }
    } catch (error) {
      this.stopResending(id, excludedUsers);
      throw error;
    }

    if (
      this.usesTcToken(chat) &&
      !normalizeMessageContent(message)?.protocolMessage
    ) {
      this.sock.tcTokens
        .issueIfNeeded(chat)
        .catch((error: unknown) => this.sock.reportError(error));
    }

    const sent: WAMessage = {
      key: { id, remoteJid: chat, fromMe: true, participant: undefined },
      message,
      messageTimestamp: Long.fromNumber(
        Number(ack.attrs["t"]) || unixTimestampSeconds(),
        true,
      ),
    };
    await this.sock.messages.archive.add([sent]);
    return sent;
  }

  /** sends a message again */
  async resend(
    { id, chat, message }: SentMessage,
    device: string,
    count: number,
  ) {
    const isOurs = isMe(device, this.sock.auth.creds.me);
    const kind = kindOf(message);
    const encoded = encode(message);
    const { type, ciphertext } = await this.sock.sessions.encrypt(
      device,
      isOurs
        ? encodeWAMessage(deviceSent(chat, message))
        : padRandomMax16(encoded),
    );
    const attrs: Record<string, string> = { id, type: kind.type };
    if (isGroupJid(chat)) {
      attrs["to"] = chat;
      attrs["participant"] = device;
      attrs["addressing_mode"] = isLidJid(device) ? "lid" : "pn";
    } else {
      attrs["to"] = device;
      attrs["device_fanout"] = "false";
      if (isOurs) {
        attrs["recipient"] = chat;
      }
    }
    const content = [encNode(type, ciphertext, kind, count)];
    if (type === "pkmsg") {
      content.push(this.deviceIdentity());
    }
    const reporting = isOurs
      ? undefined
      : this.reportingNode({ id, chat, message, content: encoded });
    if (reporting) {
      content.push(reporting);
    }
    this.sock.sendNode({ tag: "message", attrs, content });
  }

  /** our other devices; at least the phone, which has no device number */
  async ownDevices(): Promise<readonly string[]> {
    const own = this.ownAddress(!!this.sock.auth.creds.me?.lid);
    const lists = await this.sock.devices.get([own.user]);
    const others = (lists.get(own.user) ?? []).filter(
      (jid) => jid !== own.device,
    );
    return others.length ? others : [own.user];
  }

  /** sends what only our own devices need, such as keys; resolves if it got to any of them */
  async sendPeer(devices: readonly string[], message: proto.Message) {
    const results = await Promise.allSettled(
      devices.map(async (device) => this.sendToPeer(device, message)),
    );
    const failed = results.filter(({ status }) => status === "rejected");
    for (const result of failed) {
      if (result.status !== "rejected") {
        continue;
      }
      const { message: reason } = toError(result.reason);
      if (failed.length === results.length) {
        throw new Error(reason);
      }
      this.sock.logger?.warn("[SEND] not sent to our device", reason);
    }
  }

  private async sendToPeer(device: string, message: proto.Message) {
    const failed = await this.sock.sessions.ensure([device]);
    const error = failed.get(device);
    if (error) {
      throw error;
    }
    const { type, ciphertext } = await this.sock.sessions.encrypt(
      device,
      encodeWAMessage(message),
    );
    const content: BinaryNode[] = [
      { tag: "enc", attrs: { v: "2", type }, content: ciphertext },
    ];
    if (type === "pkmsg") {
      content.push(this.deviceIdentity());
    }
    content.push({ tag: "meta", attrs: { appdata: "default" } });
    await this.sock.sendMessageNode({
      tag: "message",
      attrs: {
        id: this.sock.messageTagGenerator.generateMessageId(),
        to: device,
        type: "text",
        category: "peer",
        push_priority: "high",
      },
      content,
    });
  }

  excludeFromResends(jids: readonly string[]) {
    for (const excludedUsers of this.resendable.values()) {
      for (const jid of jids) {
        excludedUsers.add(userOf(jid));
      }
    }
  }

  private isReported(chat: string, message: proto.Message) {
    return (
      !isBot(chat) &&
      !isMe(chat, this.sock.auth.creds.me) &&
      canHaveReportingToken(message)
    );
  }

  /** a copy of the message with the secret its reporting token is made from */
  private async withSecret(
    chat: string,
    message: proto.Message,
  ): Promise<proto.Message> {
    if (
      message.messageContextInfo?.messageSecret?.length ||
      !this.isReported(chat, message)
    ) {
      return message;
    }
    const editedId = editedIdOf(message);
    if (!editedId) {
      return withMessageSecret(message);
    }
    const edited = await this.recent.find(editedId, chat);
    const secret = edited?.message.messageContextInfo?.messageSecret;
    return secret?.length ? withMessageSecret(message, secret) : message;
  }

  private reportingNode({
    id,
    chat,
    message,
    content,
  }: Pick<Outgoing, "id" | "chat" | "message" | "content">) {
    const { me } = this.sock.auth.creds;
    const secret = message.messageContextInfo?.messageSecret;
    if (!me || !secret?.length || !this.isReported(chat, message)) {
      return undefined;
    }
    try {
      return buildReportingNode({
        id,
        chat,
        sender: jidNormalizedUser(me.lid ?? me.id),
        secret,
        content,
      });
    } catch (error) {
      this.sock.logger?.warn(
        "[SEND] no reporting token for",
        id,
        toError(error).message,
      );
      return undefined;
    }
  }

  private async sendToMissed(delivery: Delivery) {
    const { outgoing, excludedUsers } = delivery;
    const { id, chat } = outgoing;
    try {
      const resent = await this.locks.run(chat, async () => {
        const built = await this.buildForMissed(delivery);
        return (
          built && {
            answer: this.sock.sendMessageNode(built.node),
            built,
          }
        );
      });
      if (!resent) {
        return;
      }
      const ack = await resent.answer;
      this.sock.logger?.log("[SEND] sent to missed devices", id, chat);
      if (isOutdated(ack, resent.built.phash)) {
        await this.forgetLists(chat);
      }
    } catch (error) {
      this.sock.logger?.warn(
        "[SEND] cannot send to missed devices",
        id,
        toError(error).message,
      );
    } finally {
      this.stopResending(id, excludedUsers);
    }
  }

  private async buildForMissed(delivery: Delivery): Promise<Built | undefined> {
    const { outgoing, devices: reached, excludedUsers } = delivery;
    const { chat, content, kind } = outgoing;
    const { devices, attrs } = await this.resendTargets(chat);
    const users = new Set(Array.from(reached, userOf));
    users.add(userOf(chat));
    const missed = [...devices].filter(
      (jid) => !reached.has(jid) && users.has(userOf(jid)),
    );
    if (!missed.length || !this.mayResend(delivery)) {
      return undefined;
    }

    const { me } = this.sock.auth.creds;
    const wrapped = missed.some((jid) => isMe(jid, me))
      ? encode(deviceSent(chat, proto.Message.decode(content)))
      : content;
    const { encs, failed } = await this.encrypt(
      missed
        .filter((jid) => !excludedUsers.has(userOf(jid)))
        .map((jid) => ({ jid, content: isMe(jid, me) ? wrapped : content })),
      kind,
    );
    const remaining = this.withoutDeleted(devices, failed);
    const allowed = new Map(
      [...encs].filter(([jid]) => !excludedUsers.has(userOf(jid))),
    );
    if (!allowed.size || !this.mayResend(delivery)) {
      return undefined;
    }
    return {
      node: this.messageNode(outgoing, attrs, allowed, undefined),
      phash: hashDevices(remaining),
      devices: remaining,
    };
  }

  private async resendTargets(chat: string) {
    const attrs: Record<string, string> = { device_fanout: "false" };
    if (isGroupJid(chat)) {
      const { devices, isLid } = await this.groupDevices(chat);
      attrs["addressing_mode"] = isLid ? "lid" : "pn";
      return { devices, attrs };
    }
    const { own, theirs, ours } = await this.privateDevices(chat);
    return { devices: new Set([...theirs, ...ours, own.device]), attrs };
  }

  private mayResend({ outgoing, excludedUsers, ackedAt }: Delivery) {
    return (
      this.resendable.get(outgoing.id) === excludedUsers &&
      performance.now() - ackedAt <= RESEND_TIMEOUT_MS
    );
  }

  private stopResending(id: string, excludedUsers: ReadonlySet<string>) {
    if (this.resendable.get(id) === excludedUsers) {
      this.resendable.delete(id);
    }
  }

  private async settle(
    chat: string,
    answer: Promise<BinaryNode>,
    phash: string,
  ): Promise<BinaryNode> {
    try {
      const ack = await answer;
      if (isOutdated(ack, phash)) {
        this.sock.logger?.warn("[SEND] device list is outdated", chat);
        await this.forgetLists(chat);
      }
      await this.keyHolders.save(chat);
      return ack;
    } catch (error) {
      if (isGroupJid(chat)) {
        await this.keyHolders.forget(chat);
      }
      if (error instanceof MessageRefusedError) {
        await this.forgetLists(chat);
      }
      throw error;
    }
  }

  private async buildMessage(outgoing: Outgoing): Promise<Built> {
    return isGroupJid(outgoing.chat)
      ? this.buildGroupMessage(outgoing)
      : this.buildPrivateMessage(outgoing);
  }

  private async buildPrivateMessage(outgoing: Outgoing): Promise<Built> {
    const { chat, message, content, kind } = outgoing;
    const { own, theirs, ours } = await this.privateDevices(chat);
    const wrapped = ours.length
      ? encode(deviceSent(chat, message))
      : new Uint8Array();
    const { encs, failed } = await this.encrypt(
      [
        ...theirs.map((jid) => ({ jid, content })),
        ...ours.map((jid) => ({ jid, content: wrapped })),
      ],
      kind,
    );
    const devices = this.withoutDeleted(
      new Set([...theirs, ...ours, own.device]),
      failed,
    );
    const required = theirs.length ? theirs : ours;
    if (!required.some((jid) => encs.has(jid))) {
      const reason = failed.get(required[0] ?? "");
      throw new Error(
        `Cannot encrypt for ${chat}: ${reason?.message ?? "no devices"}`,
        { cause: reason },
      );
    }
    const tokens = this.usesTcToken(chat)
      ? await this.sock.tcTokens.nodesFor(chat)
      : undefined;
    return {
      node: this.messageNode(outgoing, {}, encs, undefined, tokens),
      phash: hashDevices(devices),
      devices,
    };
  }

  private usesTcToken(chat: string) {
    return (
      isUserJid(chat) && !isBot(chat) && !isMe(chat, this.sock.auth.creds.me)
    );
  }

  private async privateDevices(chat: string) {
    const own = this.ownAddress(isLidJid(chat));
    const lists = await this.sock.devices.get([chat, own.user]);
    const theirs = chat === own.user ? [] : (lists.get(chat) ?? []);
    if (chat !== own.user && !theirs.length) {
      throw new Error(`${chat} has no devices to send to`);
    }
    const ours = (lists.get(own.user) ?? []).filter(
      (jid) => jid !== own.device,
    );
    return { own, theirs, ours };
  }

  private async groupDevices(group: string) {
    const { participants, addressingMode } = await this.sock.groups.get(group);
    const isLid = addressingMode === "lid";
    const own = this.ownAddress(isLid);
    const lists = await this.sock.devices.get([
      ...participants.map(({ jid }) => jid),
      own.user,
    ]);
    const devices = new Set([...lists.values()].flat());
    devices.add(own.device);
    return { own, isLid, devices };
  }

  private async buildGroupMessage(outgoing: Outgoing): Promise<Built> {
    const { chat, content, kind } = outgoing;
    const { own, isLid, devices } = await this.groupDevices(chat);
    let holders = await this.keyHoldersOf(chat, devices);
    const { ciphertext, distribution } = await this.sock.senderKeys.encrypt(
      chat,
      padRandomMax16(content),
    );
    if (this.keyHolders.useKey(chat, distributionKeyId(distribution))) {
      holders = new Map();
    }
    const keyContent = encode({
      senderKeyDistributionMessage: {
        groupId: chat,
        axolotlSenderKeyDistributionMessage: distribution,
      },
    });
    const missing: Recipient[] = [];
    for (const jid of devices) {
      if (jid !== own.device && !holders.get(jid)) {
        missing.push({ jid, content: keyContent });
      }
    }
    const { encs, failed } = await this.encrypt(missing, kind);
    this.keyHolders.add(
      chat,
      await this.sock.sessions.identities([...encs.keys()]),
    );
    const reached = this.withoutDeleted(devices, failed);

    const phash = hashDevices(reached);
    return {
      node: this.messageNode(
        outgoing,
        { phash, addressing_mode: isLid ? "lid" : "pn" },
        encs,
        encNode("skmsg", ciphertext, kind),
      ),
      phash,
      devices: reached,
    };
  }

  private async keyHoldersOf(
    group: string,
    devices: ReadonlySet<string>,
  ): Promise<ReadonlyMap<string, string | false>> {
    const state = await this.keyHolders.get(group);
    const reason = rotationReason(
      state,
      await this.sock.senderKeys.ownKeyId(group),
      devices,
      unixTimestampSeconds(),
    );
    if (!reason && state) {
      return state.holders;
    }
    if (state || reason !== "sender-key-not-created") {
      this.sock.logger?.log("[SENDER-KEY] new key for", group, reason);
    }
    await this.keyHolders.reset(group);
    await this.sock.senderKeys.rotate(group);
    return new Map();
  }

  private async encrypt(
    recipients: readonly Recipient[],
    kind: MessageKind,
  ): Promise<Encrypted> {
    const encs = new Map<string, BinaryNode>();
    const failed = await this.sock.sessions.ensure(
      recipients.map(({ jid }) => jid),
    );
    const ready = recipients.filter(({ jid }) => !failed.has(jid));
    try {
      const items: Plaintext[] = [];
      for (const { jid, content } of ready) {
        items.push({ jid, plaintext: padRandomMax16(content) });
      }
      const encrypted = await this.sock.sessions.encryptMany(items);
      for (const [index, { jid }] of ready.entries()) {
        const result = encrypted[index] ?? new Error("No result");
        if (result instanceof Error) {
          failed.set(jid, result);
        } else {
          encs.set(jid, encNode(result.type, result.ciphertext, kind));
        }
      }
    } catch (error) {
      for (const { jid } of ready) {
        failed.set(jid, toError(error));
      }
    }
    for (const [jid, error] of failed) {
      this.sock.logger?.warn("[SEND] left out", jid, error.message);
    }
    return { encs, failed };
  }

  /** leaves out the devices that turned out to be unlinked, and asks for their users' lists again */
  private withoutDeleted(
    devices: ReadonlySet<string>,
    failed: ReadonlyMap<string, Error>,
  ): ReadonlySet<string> {
    const deleted = new Set<string>();
    for (const [jid, error] of failed) {
      if (error instanceof DeletedDeviceError) {
        deleted.add(jid);
      }
    }
    if (!deleted.size) {
      return devices;
    }
    // the message doesn't wait for the lists
    this.sock.devices.refresh([...deleted]).catch((error: unknown) => {
      this.sock.logger?.warn(
        "[SEND] cannot refresh device lists",
        toError(error).message,
      );
    });
    return new Set([...devices].filter((jid) => !deleted.has(jid)));
  }

  private messageNode(
    { id, chat, message, kind, opts, reporting }: Outgoing,
    groupAttrs: Record<string, string>,
    encs: ReadonlyMap<string, BinaryNode>,
    groupEnc: BinaryNode | undefined,
    tokens: readonly BinaryNode[] = [],
  ): BinaryNode {
    const content: BinaryNode[] = [];
    if (encs.size) {
      content.push({
        tag: "participants",
        attrs: {},
        content: Array.from(encs, ([jid, enc]) => ({
          tag: "to",
          attrs: { jid },
          content: [enc],
        })),
      });
    }
    if (groupEnc) {
      content.push(groupEnc);
    }
    if ([...encs.values()].some(({ attrs }) => attrs["type"] === "pkmsg")) {
      content.push(this.deviceIdentity());
    }
    if (reporting) {
      content.push(reporting);
    }
    if (opts.shouldIncludeBizNodes) {
      content.push(
        getBizBinaryNode(normalizeMessageContent(message) ?? message),
      );
    }
    content.push(...tokens, ...(opts.additionalNodes ?? []));
    return {
      tag: "message",
      attrs: {
        type: kind.type,
        ...groupAttrs,
        ...opts.additionalAttributes,
        id,
        to: chat,
      },
      content,
    };
  }

  private deviceIdentity(): BinaryNode {
    const { account } = this.sock.auth.creds;
    if (!account) {
      throw new Error("Cannot send messages before pairing");
    }
    return {
      tag: "device-identity",
      attrs: {},
      content: encodeSignedDeviceIdentity(account, true),
    };
  }

  private async chatOf(jid: string): Promise<string> {
    const { me } = this.sock.auth.creds;
    if (!me) {
      throw new Error("Cannot send messages before login");
    }
    if (isGroupJid(jid)) {
      return jid;
    }
    const normalized = jidNormalizedUser(jid);
    const user = jidDecode(normalized)?.user;
    if (!user || !isUserJid(normalized)) {
      throw new Error(`Cannot send messages to ${jid}`);
    }
    if (!isLidJid(normalized)) {
      return jidEncode(user, S_WHATSAPP_NET);
    }
    const lid = jidEncode(user, LID_SERVER);
    if (me.lid) {
      return lid;
    }
    const pn = await this.sock.lidMapping.getPn(lid);
    if (!pn) {
      throw new Error(`Cannot send to ${jid}: our own LID is unknown`);
    }
    return pn;
  }

  private ownAddress(byLid: boolean) {
    const { me } = this.sock.auth.creds;
    const user = jidDecode(byLid ? me?.lid : me?.id)?.user;
    if (!user) {
      throw new Error(`Our own ${byLid ? "LID" : "JID"} is unknown`);
    }
    const server = byLid ? LID_SERVER : S_WHATSAPP_NET;
    return {
      user: jidEncode(user, server),
      device: jidEncode(user, server, jidDecode(me?.id)?.device),
    };
  }

  private async forgetLists(chat: string) {
    if (isGroupJid(chat)) {
      const { me } = this.sock.auth.creds;
      const jids = [me?.id, me?.lid].filter((jid) => jid !== undefined);
      for (const { jid } of this.sock.groups.peek(chat)?.participants ?? []) {
        jids.push(jid);
      }
      await this.sock.groups.invalidate(chat);
      await this.sock.devices.invalidate(jids);
      return;
    }
    const own = this.ownAddress(isLidJid(chat));
    await this.sock.devices.invalidate([chat, own.user]);
  }
}
