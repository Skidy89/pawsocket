import Long from "long";
import * as proto from "../../../WAProto";
import { isGroupJid, jidNormalizedUser, longToNumber } from "../../utils";
import type { MessageRef } from "../messages/types";
import type { AppStateCollection } from "./collections";
import type { Mutation } from "./crypto";

const { SET, REMOVE } = proto.SyncdMutation_SyncdOperation;

export interface OutgoingChange extends Mutation {
  collection: AppStateCollection;
}

export interface LastMessage {
  key?: MessageRef;
  timestamp?: number;
  messageTimestamp?: Long;
}

export const appStateSetting = (
  collection: AppStateCollection,
  actionVersion: number,
  index: readonly string[],
  value: proto.SyncActionValue,
): OutgoingChange => ({
  collection,
  operation: SET,
  index,
  value,
  actionVersion,
});

export const appStateRemoval = (
  collection: AppStateCollection,
  index: readonly string[],
): OutgoingChange => ({
  collection,
  operation: REMOVE,
  index,
  value: {},
  actionVersion: 0,
});

const participantOf = (chat: string, key: MessageRef) => {
  if (!isGroupJid(chat) || key.fromMe) {
    return undefined;
  }
  const author = key.participant ?? key.senderJid;
  if (!author) {
    throw new Error("A group message needs its participant");
  }
  return jidNormalizedUser(author);
};

export const messageIndex = (chat: string, key: MessageRef) => {
  if (!key.id) {
    throw new Error("A message needs its id");
  }
  return [
    chat,
    key.id,
    key.fromMe ? "1" : "0",
    participantOf(chat, key) ?? "0",
  ];
};

export const messageRange = (
  chat: string,
  last: readonly LastMessage[],
): proto.SyncActionValue_SyncActionMessageRange => {
  let newest = 0;
  const messages: proto.SyncActionValue_SyncActionMessage[] = [];
  for (const { key, timestamp, messageTimestamp } of last) {
    const seconds = timestamp ?? longToNumber(messageTimestamp);
    if (!key?.id || !seconds) {
      throw new Error("The last message needs its key and timestamp");
    }
    newest = Math.max(newest, seconds);
    messages.push({
      key: {
        remoteJid: chat,
        fromMe: !!key.fromMe,
        id: key.id,
        participant: participantOf(chat, key),
      },
      timestamp: Long.fromNumber(seconds),
    });
  }
  if (!messages.length) {
    throw new Error("The last message is missing");
  }
  return { lastMessageTimestamp: Long.fromNumber(newest), messages };
};
