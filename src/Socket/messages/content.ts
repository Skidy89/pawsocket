import type { Message } from "../../../WAProto";
import type { proto } from "../../defaults";

const MAX_WRAPPERS = 5;

const unwrap = (message: Message) =>
  (
    message.ephemeralMessage ??
    message.viewOnceMessage ??
    message.documentWithCaptionMessage ??
    message.lottieStickerMessage ??
    message.audioStickerMessage ??
    message.viewOnceMessageV2 ??
    message.viewOnceMessageV2Extension ??
    message.editedMessage ??
    message.associatedChildMessage ??
    message.groupStatusMessage ??
    message.groupStatusMessageV2 ??
    message.botForwardedMessage ??
    message.newsletterAdminProfileMessage ??
    message.newsletterAdminProfileStatusMessage ??
    message.botPlatformRegistrationSuccessMessage ??
    message.newsletterScheduledMessage ??
    message.acp2SettingMessage ??
    message.audioStickerPackMessage
  )?.message;

export const normalizeMessageContent = (message: Message | undefined) => {
  let content = message;
  for (let i = 0; content && i < MAX_WRAPPERS; i++) {
    const inner = unwrap(content);
    if (!inner) {
      break;
    }
    content = inner;
  }
  return content;
};

/** the media of a message and what its keys are derived for */
export const assertMediaContent = (message: proto.Message | undefined) => {
  const content = normalizeMessageContent(message);
  if (content?.documentMessage) {
    return { media: content.documentMessage, type: "document" } as const;
  }
  const image = content?.instantImageMessage ?? content?.imageMessage;
  if (image) {
    return { media: image, type: "image" } as const;
  }
  const video = content?.instantVideoMessage ?? content?.videoMessage;
  if (video) {
    return { media: video, type: "video" } as const;
  }
  if (content?.ptvMessage) {
    return { media: content.ptvMessage, type: "ptv" } as const;
  }
  if (content?.audioMessage) {
    return { media: content.audioMessage, type: "audio" } as const;
  }
  if (content?.stickerMessage) {
    return { media: content.stickerMessage, type: "sticker" } as const;
  }
  if (content?.stickerPackMessage) {
    return { media: content.stickerPackMessage, type: "sticker-pack" } as const;
  }
  throw new Error("given message is not a media message");
};
