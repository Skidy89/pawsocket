import type { BinaryNode } from "@skidy89/signal-protocol";
import { proto } from "../../../WAProto";
import {
  areJidsSameUser,
  getBinaryContent,
  getChild,
  getChildren,
  isUserJid,
  jidNormalizedUser,
  toError,
  unpadRandomMax16,
} from "../../utils";
import type { SignalMessageType } from "../signal";
import type { Socket } from "../socket";

export interface MessageKey {
  id: string;
  /** the chat: the other person's account JID, even for messages we sent from another device */
  remoteJid: string;
  fromMe: boolean;
  /** the device that sent it */
  senderJid: string;
}

export interface IncomingMessage {
  key: MessageKey;
  message: proto.Message;
  /** the sender's display name, when the server includes it */
  pushName?: string;
  /** unix seconds */
  timestamp: number;
  /** `peer` for protocol messages from our own phone (history sync, app state keys) */
  category?: string;
  stanza: BinaryNode;
}

const isEncType = (type: string | undefined): type is SignalMessageType =>
  type === "msg" || type === "pkmsg";

/** a one-to-one `<message>`: from a user JID (us on another device included), not a group or broadcast */
export const isPrivateMessage = (node: BinaryNode) =>
  node.tag === "message" &&
  isUserJid(node.attrs["from"]) &&
  !node.attrs["participant"];

/** a `<receipt>` for a one-to-one message */
export const isPrivateReceipt = (node: BinaryNode) =>
  node.tag === "receipt" &&
  isUserJid(node.attrs["from"]) &&
  !node.attrs["participant"];

/** Receives one-to-one messages: decrypts them, emits `message`, and acks them to the server. */
export class PrivateMessages {
  constructor(private readonly sock: Socket) {}

  register() {
    this.sock.onNode(isPrivateMessage, (node) => this.onMessage(node));
    this.sock.onNode(isPrivateReceipt, (node) => this.onReceipt(node));
  }

  private async onMessage(node: BinaryNode) {
    const { id, from } = node.attrs;
    if (!id || !from) return;
    try {
      await this.handleMessage(node, id, from);
    } finally {
      this.sock.sendAck(node);
    }
  }

  private async handleMessage(node: BinaryNode, id: string, from: string) {
    const me = this.sock.auth.creds.me;
    if (!me) return;

    const fromMe =
      areJidsSameUser(from, me.id) || areJidsSameUser(from, me.lid);
    const isUnavailable = getChild(node, "unavailable") !== undefined;
    if (fromMe && isUnavailable) {
      this.sock.logger?.log("[MESSAGE] ignoring unavailable from me", id);
      return;
    }
    let remoteJid = jidNormalizedUser(
      fromMe && node.attrs["recipient"] ? node.attrs["recipient"] : from,
    );

    const encs = getChildren(node, "enc").filter((enc) =>
      isEncType(enc.attrs["type"]),
    );
    if (!encs.length) {
      this.sock.logger?.log("[MESSAGE] nothing to decrypt in", id);
      return;
    }

    let message: proto.Message | undefined;
    try {
      for (const enc of encs) {
        const ciphertext = getBinaryContent(enc);
        if (!ciphertext) continue;
        const plaintext = await this.sock.sessions.decrypt(
          from,
          enc.attrs["type"] as SignalMessageType,
          ciphertext,
        );
        message = proto.Message.decode(unpadRandomMax16(plaintext));
      }
    } catch (error) {
      this.sock.logger?.warn(
        "[MESSAGE] decrypt failed",
        id,
        from,
        toError(error).message,
      );
      return;
    }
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
      key: { id, remoteJid, fromMe, senderJid: from },
      message,
      pushName: node.attrs["notify"],
      timestamp: Number(node.attrs["t"] ?? 0),
      category: node.attrs["category"],
      stanza: node,
    });
  }

  private onReceipt(node: BinaryNode) {
    try {
      const ids = [
        node.attrs["id"],
        ...getChildren(getChild(node, "list"), "item").map(
          (item) => item.attrs["id"],
        ),
      ].filter((id): id is string => !!id);
      this.sock.emit("receipt", {
        ids,
        from: node.attrs["from"]!,
        type: node.attrs["type"] ?? "delivery",
        timestamp: Number(node.attrs["t"] ?? 0),
      });
    } finally {
      this.sock.sendAck(node);
    }
  }
}
