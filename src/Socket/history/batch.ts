import * as proto from "../../../WAProto";
import type { Chat, Contact, WAMessage } from "../../defaults";
import {
  BinaryReader,
  downloadMedia,
  inflateMedia,
  isLidJid,
  isPnJid,
  longToNumber,
} from "../../utils";
import type { LidPnPair } from "../lid";

const MAX_BATCH_MESSAGES = 1000;
const MAX_BATCH_ENTRIES = 5000;

const HISTORY_TAG = {
  conversation: 18,
  status: 26,
  pushname: 58,
  pastParticipants: 98,
  callLog: 106,
  lidMapping: 122,
  nctSalt: 154,
  inlineContact: 162,
} as const;

const { BIZ_PRIVACY_MODE_TO_BSP, BIZ_PRIVACY_MODE_TO_FB } =
  proto.WebMessageInfo_StubType;

const CONVERSATION_TAG = {
  id: 10,
  tcToken: 170,
  tcTokenTimestamp: 176,
  tcTokenSenderTimestamp: 224,
  pnJid: 314,
  lidJid: 338,
} as const;

export class HistoryBatch {
  readonly chats: Chat[] = [];
  readonly contacts: Contact[] = [];
  readonly messages: WAMessage[] = [];
  readonly statuses: WAMessage[] = [];
  readonly lidPnMappings: LidPnPair[] = [];
  readonly pastParticipants: proto.PastParticipants[] = [];
  readonly callLogs: proto.CallLogRecord[] = [];
  nctSalt: Buffer | undefined;
  isLast = false;
}

export type HistoryEssentials = Pick<
  HistoryBatch,
  "lidPnMappings" | "chats" | "nctSalt"
>;

const isFull = (batch: HistoryBatch) =>
  batch.messages.length + batch.statuses.length >= MAX_BATCH_MESSAGES ||
  batch.contacts.length + batch.lidPnMappings.length + batch.callLogs.length >=
    MAX_BATCH_ENTRIES;

const pnFromReceipt = ({ key, userReceipt }: WAMessage) => {
  const jid = key?.fromMe ? userReceipt?.[0]?.userJid : undefined;
  return isPnJid(jid) ? jid : undefined;
};

const verifiedContact = (message: WAMessage): Contact | undefined => {
  const { key, messageStubType, messageStubParameters } = message;
  if (
    messageStubType !== BIZ_PRIVACY_MODE_TO_BSP &&
    messageStubType !== BIZ_PRIVACY_MODE_TO_FB
  ) {
    return undefined;
  }
  const id = key?.participant || key?.remoteJid;
  const verifiedName = messageStubParameters?.[0];
  return id && verifiedName ? { id, verifiedName } : undefined;
};

const addConversation = (batch: HistoryBatch, chat: Chat) => {
  const { id, pnJid, lidJid, messages } = chat;
  if (!id) {
    return;
  }

  batch.contacts.push({
    id,
    name: chat.displayName || chat.name || chat.username || undefined,
    username: chat.username || undefined,
    lid: lidJid || chat.accountLid || undefined,
    phoneNumber: pnJid || undefined,
  });

  const isLid = isLidJid(id);
  let pn = isLid ? pnJid || undefined : undefined;
  let latest: proto.HistorySyncMsg | undefined;
  for (const { message } of messages ?? []) {
    if (!message) {
      continue;
    }
    batch.messages.push(message);
    latest ??= { message };
    if (isLid) {
      pn ??= pnFromReceipt(message);
    }
    if (!message.key?.fromMe && !chat.lastMessageRecvTimestamp) {
      chat.lastMessageRecvTimestamp = longToNumber(message.messageTimestamp);
    }
    const contact = verifiedContact(message);
    if (contact) {
      batch.contacts.push(contact);
    }
  }

  if (pn) {
    batch.lidPnMappings.push({ lid: id, pn });
  } else if (lidJid && isPnJid(id)) {
    batch.lidPnMappings.push({ lid: lidJid, pn: id });
  }
  chat.messages = latest ? [latest] : undefined;
  batch.chats.push(chat);
};

const addInlineContact = (batch: HistoryBatch, bytes: Uint8Array) => {
  const { pnJid, lidJid, fullName, firstName, username } =
    proto.InlineContact.decode(bytes);
  const id = pnJid || lidJid;
  if (!id) {
    return;
  }
  batch.contacts.push({
    id,
    name: fullName || firstName || username || undefined,
    username: username || undefined,
    lid: lidJid || undefined,
    phoneNumber: pnJid || undefined,
  });
  if (pnJid && lidJid) {
    batch.lidPnMappings.push({ lid: lidJid, pn: pnJid });
  }
};

const addField = (batch: HistoryBatch, tag: number, reader: BinaryReader) => {
  switch (tag) {
    case HISTORY_TAG.conversation:
      addConversation(batch, proto.Conversation.decode(reader.bytes()));
      break;
    case HISTORY_TAG.status:
      batch.statuses.push(proto.WebMessageInfo.decode(reader.bytes()));
      break;
    case HISTORY_TAG.pushname: {
      const { id, pushname } = proto.Pushname.decode(reader.bytes());
      if (id) {
        batch.contacts.push({ id, notify: pushname });
      }
      break;
    }
    case HISTORY_TAG.pastParticipants:
      batch.pastParticipants.push(
        proto.PastParticipants.decode(reader.bytes()),
      );
      break;
    case HISTORY_TAG.callLog:
      batch.callLogs.push(proto.CallLogRecord.decode(reader.bytes()));
      break;
    case HISTORY_TAG.lidMapping: {
      const { lidJid, pnJid } = proto.PhoneNumberToLIDMapping.decode(
        reader.bytes(),
      );
      if (lidJid && pnJid) {
        batch.lidPnMappings.push({ lid: lidJid, pn: pnJid });
      }
      break;
    }
    case HISTORY_TAG.inlineContact:
      addInlineContact(batch, reader.bytes());
      break;
    case HISTORY_TAG.nctSalt:
      batch.nctSalt = Buffer.from(reader.bytes());
      break;
    default:
      reader.skip(tag & 7, tag >>> 3);
  }
};

export function* readHistory(data: Uint8Array): Generator<HistoryBatch> {
  const reader = new BinaryReader(data);
  let batch = new HistoryBatch();
  while (reader.pos < reader.len) {
    if (isFull(batch)) {
      yield batch;
      batch = new HistoryBatch();
    }
    addField(batch, reader.uint32(), reader);
  }
  batch.isLast = true;
  yield batch;
}

const readConversation = (data: Uint8Array): Chat => {
  const reader = new BinaryReader(data);
  const chat: Chat = {};
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    switch (tag) {
      case CONVERSATION_TAG.id:
        chat.id = reader.string();
        break;
      case CONVERSATION_TAG.tcToken:
        chat.tcToken = Buffer.from(reader.bytes());
        break;
      case CONVERSATION_TAG.tcTokenTimestamp:
        chat.tcTokenTimestamp = reader.uint64();
        break;
      case CONVERSATION_TAG.tcTokenSenderTimestamp:
        chat.tcTokenSenderTimestamp = reader.uint64();
        break;
      case CONVERSATION_TAG.pnJid:
        chat.pnJid = reader.string();
        break;
      case CONVERSATION_TAG.lidJid:
        chat.lidJid = reader.string();
        break;
      default:
        reader.skip(tag & 7, tag >>> 3);
    }
  }
  return chat;
};

const pairOf = ({ id, pnJid, lidJid }: Chat): LidPnPair | undefined => {
  if (id && isLidJid(id)) {
    return pnJid ? { lid: id, pn: pnJid } : undefined;
  }
  return lidJid && id && isPnJid(id) ? { lid: lidJid, pn: id } : undefined;
};

export const readHistoryEssentials = (data: Uint8Array): HistoryEssentials => {
  const reader = new BinaryReader(data);
  const batch = new HistoryBatch();
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if (tag === HISTORY_TAG.conversation) {
      const chat = readConversation(reader.bytes());
      const pair = pairOf(chat);
      if (pair) {
        batch.lidPnMappings.push(pair);
      }
      batch.chats.push(chat);
    } else if (
      tag === HISTORY_TAG.lidMapping ||
      tag === HISTORY_TAG.inlineContact ||
      tag === HISTORY_TAG.nctSalt
    ) {
      addField(batch, tag, reader);
    } else {
      reader.skip(tag & 7, tag >>> 3);
    }
  }
  const { lidPnMappings, chats, nctSalt } = batch;
  return { lidPnMappings, chats, nctSalt };
};

export const downloadHistory = async (
  notification: proto.Message_HistorySyncNotification,
  proxy?: string,
) => {
  const inline = notification.initialHistBootstrapInlinePayload;
  return inflateMedia(
    inline?.length
      ? inline
      : await downloadMedia(notification, "md-msg-hist", proxy),
  );
};
