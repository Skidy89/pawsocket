import Long from "long";
import type { ContextInfo, Message } from "../../../WAProto";
import { randomMediaKey, type MediaStream, type MediaType } from "../../utils";
import { buildSticker, buildStickerPack } from "./build-stickers";
import type { MediaConn, UploadType } from "./media-conn";
import type {
  AnyMediaContent,
  AnyMessageContent,
  MediaThumbnail,
} from "./message-content";

const THUMBNAIL_TYPES = {
  image: "thumbnail-image",
  video: "thumbnail-video",
  document: "thumbnail-document",
} as const satisfies Partial<Record<MediaType, UploadType>>;

export const isMediaContent = (
  content: AnyMessageContent,
): content is AnyMediaContent =>
  !!(
    content.image ??
    content.video ??
    content.audio ??
    content.document ??
    content.sticker ??
    content.stickerPack
  );

const uploadBoth = async (
  conn: MediaConn,
  media: MediaStream,
  type: UploadType,
  thumbnail: MediaThumbnail | undefined,
  thumbnailType: UploadType,
) => {
  // the message has room for one key only, so both are encrypted with it
  const mediaKey = randomMediaKey();
  const [file, thumb] = await Promise.all([
    conn.upload(media, type, mediaKey),
    thumbnail && conn.upload(thumbnail.media, thumbnailType, mediaKey),
  ]);
  return { file, thumb };
};

/** uploads the media of `content` and builds the message that points to it */
export const buildMedia = async (
  conn: MediaConn,
  content: AnyMediaContent,
  contextInfo: ContextInfo | undefined,
): Promise<Message> => {
  if (content.image) {
    const { file, thumb } = await uploadBoth(
      conn,
      content.image,
      "image",
      content.thumbnail,
      THUMBNAIL_TYPES.image,
    );
    return {
      imageMessage: {
        url: file.url,
        mimetype: content.mimetype ?? "image/jpeg",
        caption: content.caption,
        fileSha256: file.fileSha256,
        fileLength: Long.fromNumber(file.fileLength, true),
        height: content.height,
        width: content.width,
        mediaKey: file.mediaKey,
        fileEncSha256: file.fileEncSha256,
        directPath: file.directPath,
        mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
        jpegThumbnail: content.jpegThumbnail,
        contextInfo,
        thumbnailDirectPath: thumb?.directPath,
        thumbnailSha256: thumb?.fileSha256,
        thumbnailEncSha256: thumb?.fileEncSha256,
      },
    };
  }

  if (content.video) {
    const { file, thumb } = await uploadBoth(
      conn,
      content.video,
      content.gifPlayback && !content.ptv ? "gif" : "video",
      content.thumbnail,
      THUMBNAIL_TYPES.video,
    );
    const video = {
      url: file.url,
      mimetype: content.mimetype ?? "video/mp4",
      fileSha256: file.fileSha256,
      fileLength: Long.fromNumber(file.fileLength, true),
      seconds: content.seconds,
      mediaKey: file.mediaKey,
      caption: content.caption,
      gifPlayback: content.gifPlayback,
      height: content.height,
      width: content.width,
      fileEncSha256: file.fileEncSha256,
      directPath: file.directPath,
      mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
      jpegThumbnail: content.jpegThumbnail,
      contextInfo,
      thumbnailDirectPath: thumb?.directPath,
      thumbnailSha256: thumb?.fileSha256,
      thumbnailEncSha256: thumb?.fileEncSha256,
    };
    return content.ptv ? { ptvMessage: video } : { videoMessage: video };
  }

  if (content.audio) {
    const file = await conn.upload(
      content.audio,
      content.ptt ? "ptt" : "audio",
    );
    return {
      audioMessage: {
        url: file.url,
        mimetype: content.mimetype,
        fileSha256: file.fileSha256,
        fileLength: Long.fromNumber(file.fileLength, true),
        seconds: content.seconds,
        ptt: !!content.ptt,
        mediaKey: file.mediaKey,
        fileEncSha256: file.fileEncSha256,
        directPath: file.directPath,
        mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
        contextInfo,
        waveform: content.waveform,
      },
    };
  }

  if (content.document) {
    const { thumbnail } = content;
    const { file, thumb } = await uploadBoth(
      conn,
      content.document,
      "document",
      thumbnail,
      THUMBNAIL_TYPES.document,
    );
    const message: Message = {
      documentMessage: {
        url: file.url,
        mimetype: content.mimetype,
        title: content.fileName,
        fileSha256: file.fileSha256,
        fileLength: Long.fromNumber(file.fileLength, true),
        pageCount: content.pageCount,
        mediaKey: file.mediaKey,
        fileName: content.fileName,
        fileEncSha256: file.fileEncSha256,
        directPath: file.directPath,
        mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
        thumbnailDirectPath: thumb?.directPath,
        thumbnailSha256: thumb?.fileSha256,
        thumbnailEncSha256: thumb?.fileEncSha256,
        jpegThumbnail: content.jpegThumbnail,
        contextInfo,
        thumbnailHeight: thumbnail?.height,
        thumbnailWidth: thumbnail?.width,
        caption: content.caption,
      },
    };
    return content.caption
      ? { documentWithCaptionMessage: { message } }
      : message;
  }

  return content.sticker
    ? buildSticker(conn, content, contextInfo)
    : buildStickerPack(conn, content, contextInfo);
};
