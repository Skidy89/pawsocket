import type { BinaryNode } from "@skidy89/signal-protocol";
import type * as proto from "../../../WAProto";
import { isBotJid, isBroadcastJid, isGroupJid, isUserJid } from "../../utils";

export interface MessageKey {
  id: string;
  /** the chat: a group JID, or the other person's account JID (even for messages we sent from another device) */
  remoteJid: string;
  /** the other person's other address, when known: their LID if `remoteJid` is a phone number, and the reverse */
  remoteJidAlt?: string;
  fromMe: boolean;
  /** the device that sent it */
  senderJid: string;
  /** the same device's other address, when known */
  senderAlt?: string;
}

export interface MessageRef {
  id?: string;
  remoteJid?: string;
  fromMe?: boolean;
  participant?: string;
  senderJid?: string;
}

export interface IncomingReceipt {
  ids: string[];
  remoteJid: string;
  remoteJidAlt?: string;
  senderJid: string;
  senderAlt?: string;
  fromMe: boolean;
  status: "delivered" | "read" | "played";
  timestamp: number;
}

export interface BotInfo {
  editType?: string;
  editTargetId?: string;
  senderTimestampMs?: number;
  targetId?: string;
  targetSenderJid?: string;
  targetChatJid?: string;
}

export interface IncomingMessage {
  key: MessageKey;
  /** plain object holding only the fields that were sent, no protobuf defaults */
  message: proto.Message;
  /** the sender's display name, when the server includes it */
  pushName?: string;
  /** unix seconds */
  timestamp: number;
  /** `peer` for protocol messages from our own phone (history sync, app state keys) */
  category?: string;
  bot?: BotInfo;
  stanza: BinaryNode;
}

/** statuses may arrive as `<status>`, which otherwise is a `<message>` */
const isMessageTag = ({ tag }: BinaryNode) =>
  tag === "message" || tag === "status";

/** a one-to-one message: from a user JID (us on another device included) */
export const isPrivateMessage = (node: BinaryNode): boolean =>
  isMessageTag(node) &&
  (isUserJid(node.attrs["from"]) || isBotJid(node.attrs["from"])) &&
  !node.attrs["participant"];

/** a group message: `from` is the group, `participant` the device that sent it */
export const isGroupMessage = (node: BinaryNode): boolean =>
  isMessageTag(node) &&
  isGroupJid(node.attrs["from"]) &&
  !!node.attrs["participant"];

/** a status or a broadcast list: `participant` is the device that sent it */
export const isBroadcastMessage = (node: BinaryNode): boolean =>
  isMessageTag(node) &&
  isBroadcastJid(node.attrs["from"]) &&
  !!node.attrs["participant"];
