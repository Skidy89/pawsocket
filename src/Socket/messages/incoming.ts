import type { BinaryNode } from "@skidy89/signal-protocol";
import { proto } from "../../../WAProto";
import {
  getBinaryContent,
  getChild,
  getChildren,
  isBroadcastJid,
  isGroupJid,
  isUserJid,
  jidNormalizedUser,
  KeyedMutex,
  S_WHATSAPP_NET,
  toError,
  unpadRandomMax16,
} from "../../utils";
import type { Socket } from "../socket";
import {
  fromNotification,
  isMe,
  one,
  pairFrom,
  type Extracted,
  type Me,
} from "../signal/lidMapping-Extract";
import { lidUser } from "../signal/";
import { toIncomingNotification, type EncryptUpdate } from "./notifications";

export interface MessageKey {
  id: string;
  /** the chat: a group JID, or the other person's account JID (even for messages we sent from another device) */
  remoteJid: string;
  fromMe: boolean;
  /** the device that sent it */
  senderJid: string;
}

export interface IncomingMessage {
  key: MessageKey;
  /** plain object holding only the fields that were sent, no protobuf defaults */
  message: proto.Message.$Properties;
  /** the sender's display name, when the server includes it */
  pushName?: string;
  /** unix seconds */
  timestamp: number;
  /** `peer` for protocol messages from our own phone (history sync, app state keys) */
  category?: string;
  stanza: BinaryNode;
}

/** `msg` and `pkmsg` use the one-to-one session, `skmsg` the group sender key */
type EncType = "msg" | "pkmsg" | "skmsg";

const isEncType = (type: string | undefined): type is EncType =>
  type === "msg" || type === "pkmsg" || type === "skmsg";

/** a one-to-one `<message>`: from a user JID (us on another device included) */
export const isPrivateMessage = (node: BinaryNode): boolean =>
  node.tag === "message" &&
  isUserJid(node.attrs["from"]) &&
  !node.attrs["participant"];

/** a group `<message>`: `from` is the group, `participant` the device that sent it */
export const isGroupMessage = (node: BinaryNode): boolean =>
  node.tag === "message" &&
  isGroupJid(node.attrs["from"]) &&
  !!node.attrs["participant"];

/** Receives private and group messages: decrypts them, emits `message`, and acks them to the server. */
export class Messages {
  /** one message at a time per sender: a message can carry the key the next one needs */
  private readonly locks = new KeyedMutex();

  constructor(private readonly sock: Socket) {}

  register() {
    this.sock.onNode(
      (node) => isPrivateMessage(node) || isGroupMessage(node),
      (node) => this.onMessage(node),
    );
    this.sock.onNode(
      (node) => node.tag === "notification",
      (node) => this.handleNotification(node),
    );
  }

  private async onMessage(node: BinaryNode) {
    const { id, from, participant } = node.attrs;
    if (!id || !from) return;
    const sender = participant ?? from;
    try {
      await this.locks.run(sender, () =>
        this.handleMessage(node, id, from, sender),
      );
    } finally {
      this.sock.sendAck(node);
    }
  }
  private async handleNotification(node: BinaryNode) {
    const { from } = node.attrs;
    if (!from) return;
    try {
      await this.locks.run(`notification:${from}`, () =>
        this.processNotification(node, from),
      );
    } finally {
      this.sock.sendAck(node);
    }
  }

  private async processNotification(node: BinaryNode, from: string) {
    await this.learnMappings(fromNotification(node));

    const notification = toIncomingNotification(node, from);
    switch (notification.type) {
      case "encrypt":
        if (from === S_WHATSAPP_NET) {
          await this.refreshPreKeys(notification.updates);
        }
        break;
      case "devices":
        if (notification.action === "remove") {
          await this.sock.sessions.delete(
            notification.devices.flatMap(({ jid, lid }) =>
              lid ? [jid, lid] : [jid],
            ),
          );
        }
        break;
      case "newsletter":
        this.emitNewsletterMessages(node, from);
        break;
      case "unknown":
        this.sock.logger?.warn(
          "[NOTIFICATION] unknown type",
          notification.name,
          node,
        );
        break;
    }
    this.sock.emit("notification", notification);
  }

  private async learnMappings(extracted: Extracted[]) {
    for (const { source, pairs } of extracted) {
      try {
        await this.sock.lidMapping.learnMany(pairs, source);
      } catch (error) {
        this.sock.logger?.warn(
          "[LID-MAPPING] not stored",
          source,
          toError(error).message,
        );
      }
    }
  }

  private async refreshPreKeys(updates: EncryptUpdate[]) {
    for (const { action } of updates) {
      if (action === "count") await this.sock.prekeys.uploadIfRequired();
      if (action === "digest") await this.sock.prekeys.verifyDigest();
    }
  }

  private emitNewsletterMessages(node: BinaryNode, from: string) {
    for (const child of getChildren(node, "message")) {
      const plaintext = getBinaryContent(getChild(child, "plaintext"));
      const id = child.attrs["message_id"] ?? child.attrs["server_id"];
      if (!plaintext || !id) continue;
      try {
        this.sock.emit("message", {
          key: { id, remoteJid: from, fromMe: false, senderJid: from },
          message: proto.Message.toObject(proto.Message.decode(plaintext)),
          timestamp: Number(child.attrs["t"] ?? node.attrs["t"] ?? 0),
          stanza: node,
        });
      } catch (error) {
        this.sock.reportError(error);
      }
    }
  }

  private handleMessageMapping(node: BinaryNode, me: Me) {
    const attrs = node.attrs;
    const from = attrs["from"];
    if (isGroupJid(from) || isBroadcastJid(from)) {
      return one(
        "process-phone-number-mapping",
        pairFrom(attrs["participant"], attrs["participant_pn"]) ??
          pairFrom(attrs["participant"], attrs["participant_lid"]),
      );
    }
    const author = from;
    const chat = attrs["recipient"];
    if (!isMe(author, me)) {
      return one(
        "process-phone-number-mapping",
        pairFrom(author, attrs["sender_pn"]) ??
          pairFrom(author, attrs["sender_lid"]),
      );
    }
    if (!chat) return [];
    const latest = attrs["recipient_latest_lid"];
    const direct =
      pairFrom(chat, attrs["recipient_pn"]) ??
      pairFrom(chat, attrs["recipient_lid"]);
    if (direct) return one("process-phone-number-mapping", direct);
    const peer =
      pairFrom(chat, attrs["peer_recipient_pn"]) ??
      pairFrom(chat, attrs["peer_recipient_lid"]);
    if (!peer) return [];
    if (latest && lidUser(latest)) {
      return one(
        "recipient-latest-lid",
        { ...peer, old: true },
        { lid: latest, pn: peer.pn },
      );
    }
    return one(lidUser(chat) ? "peer-lid-message" : "peer-pn-message", peer);
  }
  private async handleMessage(
    node: BinaryNode,
    id: string,
    from: string,
    sender: string,
  ) {
    const me = this.sock.auth.creds.me;
    if (!me) return;

    await this.learnMappings(this.handleMessageMapping(node, me));

    const fromMe = isMe(sender, me);
    let remoteJid = isGroupJid(from)
      ? from
      : jidNormalizedUser(
          fromMe && node.attrs["recipient"] ? node.attrs["recipient"] : from,
        );

    let message = await this.decryptContent(node, id, from, sender);
    if (!message) return;

    const sent = message.deviceSentMessage;
    if (sent?.message) {
      if (sent.destinationJid)
        remoteJid = jidNormalizedUser(sent.destinationJid);
      message = proto.Message.create({
        ...sent.message,
        messageContextInfo:
          message.messageContextInfo ?? sent.message.messageContextInfo,
      });
    }

    this.sock.emit("message", {
      key: { id, remoteJid, fromMe, senderJid: sender },
      message: proto.Message.toObject(message),
      pushName: node.attrs["notify"],
      timestamp: Number(node.attrs["t"] ?? 0),
      category: node.attrs["category"],
      stanza: node,
    });
  }

  /**
   * Decrypts every `<enc>` in order. A sender's first group message has two: a
   * `pkmsg`/`msg` that only hands us their sender key, then the `skmsg` with
   * the content. The first may fail while we already hold the key, so one
   * failure doesn't stop the rest.
   */
  private async decryptContent(
    node: BinaryNode,
    id: string,
    from: string,
    sender: string,
  ) {
    const encs = getChildren(node, "enc");
    const hasGroupContent = encs.some((enc) => enc.attrs["type"] === "skmsg");
    let content: proto.Message | undefined;

    for (const enc of encs) {
      const type = enc.attrs["type"];
      const ciphertext = getBinaryContent(enc);
      if (!isEncType(type) || !ciphertext) continue;
      try {
        const plaintext =
          type === "skmsg"
            ? await this.sock.senderKeys.decrypt(from, sender, ciphertext)
            : await this.sock.sessions.decrypt(sender, type, ciphertext);
        const message = proto.Message.decode(unpadRandomMax16(plaintext));
        if (type === "skmsg" || !hasGroupContent) content = message;

        const { groupId, axolotlSenderKeyDistributionMessage: senderKey } =
          message.senderKeyDistributionMessage ?? {};
        if (groupId && senderKey?.length) {
          await this.sock.senderKeys.store(groupId, sender, senderKey);
        }
      } catch (error) {
        this.sock.logger?.warn(
          "[MESSAGE] decrypt failed",
          id,
          type,
          sender,
          toError(error).message,
        );
      }
    }

    if (!content) this.sock.logger?.log("[MESSAGE] no readable content in", id);
    return content;
  }
}
