import type { Message } from "../../../WAProto";
import { normalizeMessageContent } from "./content";
import { isGroupRootKeyProtocolType } from "./group-root-key";

export interface MessageKind {
  /** the `type` of the `<message>` */
  type: "text" | "media" | "reaction" | "poll" | "event";
  /** the `mediatype` of its `<enc>` */
  mediaType: string | undefined;
  /** a recipient who can't decrypt it isn't shown anything */
  isHidden: boolean;
}

const mediaTypeOf = (content: Message): string | undefined => {
  if (content.imageMessage) {
    return "image";
  }
  if (content.videoMessage) {
    return content.videoMessage.gifPlayback ? "gif" : "video";
  }
  if (content.ptvMessage) {
    return "ptv";
  }
  if (content.audioMessage) {
    return content.audioMessage.ptt ? "ptt" : "audio";
  }
  if (content.documentMessage) {
    return "document";
  }
  if (content.stickerMessage) {
    return "sticker";
  }
  if (content.stickerPackMessage) {
    return "sticker_pack";
  }
  if (content.contactMessage) {
    return "vcard";
  }
  if (content.contactsArrayMessage) {
    return "contact_array";
  }
  if (content.liveLocationMessage) {
    return "livelocation";
  }
  if (content.locationMessage) {
    return "location";
  }
  if (content.groupInviteMessage) {
    return "url";
  }
  if (content.extendedTextMessage?.matchedText) {
    return "url";
  }
  return undefined;
};

const typeOf = (
  content: Message,
  mediaType: string | undefined,
): MessageKind["type"] => {
  if (content.reactionMessage || content.encReactionMessage) {
    return "reaction";
  }
  if (
    content.pollCreationMessage ||
    content.pollCreationMessageV2 ||
    content.pollCreationMessageV3 ||
    content.pollUpdateMessage
  ) {
    return "poll";
  }
  if (content.eventMessage) {
    return "event";
  }
  return mediaType ? "media" : "text";
};

export const kindOf = (message: Message): MessageKind => {
  const content = normalizeMessageContent(message) ?? message;
  const mediaType = mediaTypeOf(content);
  return {
    type: typeOf(content, mediaType),
    mediaType,
    isHidden: !!(
      message.editedMessage ??
      content.reactionMessage ??
      content.encReactionMessage ??
      content.pollUpdateMessage ??
      content.pinInChatMessage ??
      content.keepInChatMessage ??
      content.protocolMessage?.editedMessage ??
      isGroupRootKeyProtocolType(content.protocolMessage?.type)
    ),
  };
};
