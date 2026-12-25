import * as proto from "../../../WAProto";
import type { WAMessage } from "../../defaults";
import {
  BinaryReader,
  downloadMedia,
  inflateMedia,
  longToNumber,
  TimeMs,
  unixTimestampSeconds,
} from "../../utils";
import { isMe, type Me } from "../lid";
import { normalizeMessageContent } from "../messages/content";

const BUNDLE_WINDOW_SECONDS = (14 * TimeMs.Day) / 1000;
const MESSAGE_WINDOW_SECONDS = (90 * TimeMs.Day) / 1000;

const GROUP_HISTORY_TAG = {
  message: 10,
  associatedList: 18,
  comment: 26,
  outOfWindowPin: 34,
  theme: 42,
} as const;

const ASSOCIATED_LIST_TAG = { message: 10, associationType: 24 } as const;

export interface GroupHistory {
  id: string;
  groupJid: string;
  senderJid: string;
  messages: WAMessage[];
}

export const canReadGroupHistory = (
  bundle: proto.Message_MessageHistoryBundle,
  sentAt: number,
  me: Me,
  now = unixTimestampSeconds(),
) => {
  const metadata = bundle.messageHistoryMetadata;
  return (
    bundle.mimetype === "application/protobuf" &&
    bundle.fileSha256?.length === 32 &&
    bundle.fileEncSha256?.length === 32 &&
    bundle.mediaKey?.length === 32 &&
    metadata?.oldestMessageTimestampInWindow !== undefined &&
    longToNumber(metadata.messageCount) > 0 &&
    sentAt > 0 &&
    now <= sentAt + BUNDLE_WINDOW_SECONDS &&
    !!metadata.historyReceivers?.some((jid) => isMe(jid, me))
  );
};

const isSupported = (message: WAMessage) => {
  const content = normalizeMessageContent(message.message);
  return !!(
    content &&
    (content.conversation ||
      !!(
        content.extendedTextMessage ??
        content.imageMessage ??
        content.audioMessage ??
        content.videoMessage ??
        content.ptvMessage ??
        content.documentMessage ??
        content.stickerMessage ??
        content.contactMessage ??
        content.contactsArrayMessage ??
        content.locationMessage ??
        content.liveLocationMessage ??
        content.groupInviteMessage ??
        content.albumMessage ??
        content.pollCreationMessage ??
        content.pollCreationMessageV2 ??
        content.pollCreationMessageV3 ??
        content.pollUpdateMessage ??
        content.pollAddOptionMessage ??
        content.eventMessage
      ) ||
      content.protocolMessage?.type ===
        proto.Message_ProtocolMessage_Type.REVOKE)
  );
};

const isExpired = (message: WAMessage, now: number) => {
  const { ephemeralDuration, ephemeralStartTimestamp, keepInChat } = message;
  if (
    !ephemeralDuration ||
    keepInChat?.keepType === proto.KeepType.KEEP_FOR_ALL
  ) {
    return false;
  }
  const start =
    longToNumber(ephemeralStartTimestamp) ||
    longToNumber(message.messageTimestamp);
  return start > 0 && start + ephemeralDuration <= now;
};

const isTooOld = (message: WAMessage, now: number) => {
  const timestamp = longToNumber(message.messageTimestamp);
  return timestamp > 0 && now > timestamp + MESSAGE_WINDOW_SECONDS;
};

const readAssociatedList = (data: Uint8Array) => {
  const reader = new BinaryReader(data);
  const messages: WAMessage[] = [];
  let associationType: proto.MessageAssociation_AssociationType =
    proto.MessageAssociation_AssociationType.UNKNOWN;
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if (tag === ASSOCIATED_LIST_TAG.message) {
      messages.push(proto.WebMessageInfo.decode(reader.bytes()));
    } else if (tag === ASSOCIATED_LIST_TAG.associationType) {
      associationType = reader.int32();
    } else {
      reader.skip(tag & 7, tag >>> 3);
    }
  }
  return associationType ===
    proto.MessageAssociation_AssociationType.POLL_ADD_OPTION
    ? messages
    : [];
};

export const readGroupHistory = (
  data: Uint8Array,
  groupJid: string,
  now = unixTimestampSeconds(),
) => {
  const reader = new BinaryReader(data);
  const messages: WAMessage[] = [];
  const add = (message: WAMessage, isPin = false) => {
    if (
      message.key?.remoteJid === groupJid &&
      isSupported(message) &&
      !isExpired(message, now) &&
      (isPin || !isTooOld(message, now))
    ) {
      messages.push(message);
    }
  };
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    switch (tag) {
      case GROUP_HISTORY_TAG.message:
      case GROUP_HISTORY_TAG.comment:
      case GROUP_HISTORY_TAG.theme:
        add(proto.WebMessageInfo.decode(reader.bytes()));
        break;
      case GROUP_HISTORY_TAG.outOfWindowPin:
        add(proto.WebMessageInfo.decode(reader.bytes()), true);
        break;
      case GROUP_HISTORY_TAG.associatedList:
        for (const message of readAssociatedList(reader.bytes())) {
          add(message);
        }
        break;
      default:
        reader.skip(tag & 7, tag >>> 3);
    }
  }
  return messages;
};

export const downloadGroupHistory = async (
  bundle: proto.Message_MessageHistoryBundle,
  groupJid: string,
  proxy?: string,
) =>
  readGroupHistory(
    await inflateMedia(await downloadMedia(bundle, "group-history", proxy)),
    groupJid,
  );
