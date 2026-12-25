import * as proto from "../../../WAProto";
import type { WAMessage } from "../../defaults";
import { longToNumber } from "../utils";

export interface MessageRow {
  chat: string;
  id: string;
  fromMe: boolean;
  participant: string;
  timestamp: number;
  value: Uint8Array;
}

export const toRow = (message: WAMessage): MessageRow | undefined => {
  const { key } = message;
  if (!key?.id || !key.remoteJid) {
    return undefined;
  }
  if (!message.message && message.messageStubType === undefined) {
    return undefined;
  }
  return {
    chat: key.remoteJid,
    id: key.id,
    fromMe: !!key.fromMe,
    participant: key.participant || message.participant || "",
    timestamp: longToNumber(message.messageTimestamp),
    value: proto.WebMessageInfo.encode(message).finish(),
  };
};

export const fromValue = (value: Uint8Array): WAMessage =>
  proto.WebMessageInfo.decode(value);
