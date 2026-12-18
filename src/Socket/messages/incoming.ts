import type { BinaryNode } from "@skidy89/signal-protocol";
import { proto } from "../../../WAProto";
import {
  areJidsSameUser,
  getBinaryContent,
  getChild,
  getChildren,
  isGroupJid,
  isUserJid,
  jidNormalizedUser,
  KeyedMutex,
  toError,
  unpadRandomMax16,
  type MessageStanza,
} from "../../utils";
import type { Socket } from "../socket";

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
export const isPrivateMessage = (node: BinaryNode): node is MessageStanza =>
  node.tag === "message" &&
  isUserJid(node.attrs["from"]) &&
  !node.attrs["participant"];

/** a group `<message>`: `from` is the group, `participant` the device that sent it */
export const isGroupMessage = (node: BinaryNode): node is MessageStanza =>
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
  }

  private async onMessage(node: MessageStanza) {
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
    const notification = getChild(node, "notification");
    if (!notification) return;
    const type = notification.attrs["type"];
    if (!type) return;
    const from = jidNormalizedUser(notification.attrs["from"]!);
    if (!from) return;
    switch (type) {
      case "newsletter": {

        break;
      }
      case "mex": {

        break;
      }
      case "server_sync": {

      }
      break
      case "gp:2": {

        break;
      }


      
    }
  }

  private async handleMessage(
    node: MessageStanza,
    id: string,
    from: string,
    sender: string,
  ) {
    const me = this.sock.auth.creds.me;
    if (!me) return;

    const fromMe =
      areJidsSameUser(sender, me.id) || areJidsSameUser(sender, me.lid);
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
    node: MessageStanza,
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
