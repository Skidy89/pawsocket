import { ContextInfo, Message } from "../../../WAProto";
import { isGroupJid, jidNormalizedUser } from "../../utils";
import { normalizeMessageContent } from "./content";
import type { QuotedMessage } from "./message-content";

const copyMessage = (message: Message): Message =>
  Message.decode(Message.encode(message).finish());

const copyContext = (context: ContextInfo): ContextInfo =>
  ContextInfo.decode(ContextInfo.encode(context).finish());

const dropContext = (part: { contextInfo?: ContextInfo } | undefined) => {
  if (part) {
    part.contextInfo = undefined;
  }
};

const quotedContent = (message: Message): Message => {
  const copy = copyMessage(normalizeMessageContent(message) ?? message);
  copy.messageContextInfo = undefined;
  dropContext(copy.extendedTextMessage);
  dropContext(copy.imageMessage);
  dropContext(copy.videoMessage);
  dropContext(copy.audioMessage);
  dropContext(copy.documentMessage);
  dropContext(copy.stickerMessage);
  dropContext(copy.interactiveMessage);
  dropContext(copy.buttonsMessage);
  return copy;
};

const addQuoted = (
  context: ContextInfo,
  { key, message }: QuotedMessage,
  chat: string,
  me: string,
) => {
  const author = key?.fromMe
    ? me
    : (key?.participant ?? key?.senderJid ?? key?.remoteJid);
  if (!key?.id || !author || !message) {
    throw new Error("Cannot quote a message without its key and content");
  }
  context.stanzaId = key.id;
  context.participant = jidNormalizedUser(author);
  context.quotedMessage = quotedContent(message);
  if (key.remoteJid !== chat && isGroupJid(key.remoteJid)) {
    context.remoteJid = key.remoteJid;
  }
};

export interface ContextParts {
  chat: string;
  me: string;
  base: ContextInfo | undefined;
  mentions: string[] | undefined;
  quoted: QuotedMessage | undefined;
}

export const buildContext = ({
  chat,
  me,
  base,
  mentions,
  quoted,
}: ContextParts): ContextInfo | undefined => {
  if (!mentions && !quoted) {
    return base;
  }
  const context: ContextInfo = base ? copyContext(base) : {};
  if (mentions) {
    context.mentionedJid = mentions;
  }
  if (quoted) {
    addQuoted(context, quoted, chat, me);
  }
  return context;
};
