import { createHash, randomUUID } from "node:crypto";
import Long from "long";
import {
  Message_StickerPackMessage_StickerPackOrigin,
  type ContextInfo,
  type Message,
  type Message_AudioMessage,
  type Message_StickerPackMessage_Sticker,
} from "../../../WAProto";
import {
  isWebp,
  parseAudioSeconds,
  randomMediaKey,
  readMedia,
  readStickerMetadata,
  storedZip,
  webpInfo,
  withoutEditLists,
  withStickerMetadata,
  type MediaStream,
  type StickerMetadata,
} from "../../utils";
import type { MediaConn } from "./media-conn";
import type {
  PackSticker,
  StickerContent,
  StickerPackContent,
} from "./message-content";

/*
 * The limits are those of WhatsApp Web, which refuses a pack that exceeds them
 * and drops, without an error, a sound it doesn't like.
 */
const MAX_STICKERS = 60;
const MAX_STICKER_BYTES = 1024 * 1024;
const MAX_SOUND_BYTES = 1_000_000;
const MAX_SOUND_SECONDS = 30;
// WhatsApp Web counts the padding of AAC too, up to some 80 ms
const MAX_M4A_SECONDS = 29.9;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

const MAX_STICKER_SIDE = 1024;

const STICKER_SIDE = 512;
const THUMBNAIL_SIDE = 252;
const QUALITIES = [60, 50] as const;
const LOTTIE_MIMETYPE = "application/was";

interface Sound {
  data: Buffer;
  hash: Buffer;
  mimetype: string;
  extension: string;
  seconds: number;
}

interface Sticker {
  data: Buffer;
  mimetype: string;
  metadata: StickerMetadata;
  isLottie: boolean;
  isAnimated: boolean;
  width: number | undefined;
  height: number | undefined;
  sound: Sound | undefined;
}

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest();

const fileNameOf = (hash: Buffer, extension: string) =>
  `${hash.toString("base64").replaceAll("/", "-")}.${extension}`;

export const transform = async (image: Buffer, side: number) => {
  // only who sends something that isn't a WebP needs it
  const { Transformer } = await import("@napi-rs/image");
  return new Transformer(image).resize(side, side);
};

const toWebp = async (image: Buffer) => {
  if (isWebp(image)) {
    return image;
  }
  const [quality, lower] = QUALITIES;
  const webp = await (await transform(image, STICKER_SIDE)).webp(quality);
  return webp.length <= MAX_STICKER_BYTES
    ? webp
    : (await transform(image, STICKER_SIDE)).webp(lower);
};

const loadSound = async (media: MediaStream): Promise<Sound> => {
  const file = await readMedia(media, MAX_SOUND_BYTES);
  const isOpus =
    file.toString("latin1", 0, 4) === "OggS" &&
    file.subarray(0, 256).includes("OpusHead");
  if (!isOpus && file.toString("latin1", 4, 8) !== "ftyp") {
    throw new Error("The sound of a sticker has to be M4A or OGG with Opus");
  }
  const data = isOpus ? file : withoutEditLists(file);
  const seconds = parseAudioSeconds(data);
  const limit = isOpus ? MAX_SOUND_SECONDS : MAX_M4A_SECONDS;
  if (!seconds || seconds > limit) {
    throw new Error(
      `The sound of a sticker has to say its duration, up to ${limit} seconds`,
    );
  }
  return {
    data,
    hash: sha256(data),
    mimetype: isOpus ? "audio/ogg; codecs=opus" : "audio/mp4",
    extension: isOpus ? "opus" : "m4a",
    seconds: Math.ceil(seconds),
  };
};

const loadSticker = async (
  { data: media, emojis, accessibilityLabel, isLottie, ...rest }: PackSticker,
  pack: StickerMetadata,
): Promise<Sticker> => {
  const given = new Map<string, unknown>([
    ...Object.entries(pack),
    ...Object.entries(rest.metadata ?? {}),
  ]);
  if (emojis) {
    given.set("emojis", emojis);
  }
  if (accessibilityLabel) {
    given.set("accessibility-text", accessibilityLabel);
  }

  if (isLottie) {
    if (rest.sound) {
      throw new Error("A Lottie sticker cannot have a sound");
    }
    return {
      data: await readMedia(media, MAX_STICKER_BYTES),
      mimetype: LOTTIE_MIMETYPE,
      metadata: Object.fromEntries(given),
      isLottie: true,
      isAnimated: true,
      width: undefined,
      height: undefined,
      sound: undefined,
    };
  }

  const [image, sound] = await Promise.all([
    readMedia(media, MAX_IMAGE_BYTES),
    rest.sound && loadSound(rest.sound),
  ]);
  const webp = await toWebp(image);
  // also when there is no sound: the file may name the one it used to have
  const hash = sound?.hash.toString("base64");
  const has = readStickerMetadata(webp)["sound-sha256"];
  if (hash !== has) {
    given.set("sound-sha256", hash);
  }

  const data = given.size
    ? withStickerMetadata(webp, Object.fromEntries(given))
    : webp;
  if (data.length > MAX_STICKER_BYTES) {
    throw new Error(
      `The sticker is too large: ${data.length} bytes of ${MAX_STICKER_BYTES}`,
    );
  }
  const { width, height, isAnimated } = webpInfo(data);
  if (Math.max(width, height) > MAX_STICKER_SIDE) {
    throw new Error(
      `The sticker is too large: ${width}x${height}, over ${MAX_STICKER_SIDE}`,
    );
  }
  return {
    data,
    mimetype: "image/webp",
    metadata: readStickerMetadata(data),
    isLottie: false,
    isAnimated,
    width,
    height,
    sound,
  };
};

const emojisOf = ({ emojis }: StickerMetadata) =>
  Array.isArray(emojis) ? emojis : undefined;

const uploadSound = async (
  conn: MediaConn,
  sound: Sound,
): Promise<Message_AudioMessage> => {
  const file = await conn.upload(sound.data, "audio");
  return {
    url: file.url,
    mimetype: sound.mimetype,
    fileSha256: file.fileSha256,
    fileLength: Long.fromNumber(file.fileLength, true),
    seconds: sound.seconds,
    mediaKey: file.mediaKey,
    fileEncSha256: file.fileEncSha256,
    directPath: file.directPath,
    mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
  };
};

export const buildSticker = async (
  conn: MediaConn,
  content: StickerContent,
  contextInfo: ContextInfo | undefined,
): Promise<Message> => {
  const sticker = await loadSticker(
    {
      data: content.sticker,
      emojis: content.emojis,
      accessibilityLabel: content.accessibilityLabel,
      isLottie: content.isLottie,
      sound: content.sound,
      metadata: content.metadata,
    },
    {},
  );
  const [file, audioMessage] = await Promise.all([
    conn.upload(sticker.data, "sticker"),
    sticker.sound && uploadSound(conn, sticker.sound),
  ]);
  const message: Message = {
    stickerMessage: {
      url: file.url,
      fileSha256: file.fileSha256,
      fileEncSha256: file.fileEncSha256,
      mediaKey: file.mediaKey,
      mimetype: sticker.mimetype,
      height: sticker.height,
      width: sticker.width,
      directPath: file.directPath,
      fileLength: Long.fromNumber(file.fileLength, true),
      mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
      isAnimated: sticker.isAnimated,
      isLottie: sticker.isLottie,
      accessibilityLabel: sticker.metadata["accessibility-text"],
      emojis: emojisOf(sticker.metadata)?.join(" "),
      contextInfo,
      audioMessage,
    },
  };
  if (audioMessage) {
    return { audioStickerMessage: { message } };
  }
  return sticker.isLottie ? { lottieStickerMessage: { message } } : message;
};

const loadPackStickers = async (
  stickers: readonly PackSticker[],
  pack: StickerMetadata,
) =>
  Promise.all(
    stickers.map(async (sticker, index) => {
      try {
        return await loadSticker(sticker, pack);
      } catch (error) {
        throw new Error(`Sticker ${index + 1} of the pack is not valid`, {
          cause: error,
        });
      }
    }),
  );

export const buildStickerPack = async (
  conn: MediaConn,
  { stickerPack: pack }: StickerPackContent,
  contextInfo: ContextInfo | undefined,
): Promise<Message> => {
  const count = pack.stickers.length;
  if (!count || count > MAX_STICKERS) {
    throw new Error(`A sticker pack needs from 1 to ${MAX_STICKERS} stickers`);
  }
  const packId = pack.packId ?? randomUUID();
  if (!/^[\w.-]{1,120}$/.test(packId)) {
    throw new Error("packId can only have letters, digits, '.', '_' and '-'");
  }
  const [loaded, cover] = await Promise.all([
    loadPackStickers(pack.stickers, {
      "sticker-pack-id": packId,
      "sticker-pack-name": pack.name,
      "sticker-pack-publisher": pack.publisher,
    }),
    readMedia(pack.cover, MAX_IMAGE_BYTES),
  ]);

  const files = new Map<string, Uint8Array>();
  const stickers: Message_StickerPackMessage_Sticker[] = [];
  for (const sticker of loaded) {
    const { data, sound, metadata, isLottie, isAnimated, mimetype } = sticker;
    const fileName = fileNameOf(sha256(data), isLottie ? "was" : "webp");
    if (files.has(fileName)) {
      continue;
    }
    files.set(fileName, data);
    const soundName = sound && fileNameOf(sound.hash, sound.extension);
    if (sound && soundName) {
      files.set(soundName, sound.data);
    }
    stickers.push({
      fileName,
      isAnimated,
      emojis: emojisOf(metadata),
      accessibilityLabel: metadata["accessibility-text"],
      isLottie,
      mimetype,
      audio: sound && {
        fileName: soundName,
        fileSha256: sound.hash,
        mimetype: sound.mimetype,
      },
    });
  }

  const trayIconFileName = `${packId}.webp`;
  const [tray, thumbnail] = await Promise.all([
    toWebp(cover),
    pack.thumbnail ??
      transform(cover, THUMBNAIL_SIDE)
        .then(async (image) => image.jpeg())
        .then((jpeg) => ({
          media: jpeg,
          width: THUMBNAIL_SIDE,
          height: THUMBNAIL_SIDE,
        })),
  ]);
  if (tray.length > MAX_STICKER_BYTES) {
    throw new Error("The cover of the sticker pack is too large");
  }
  files.set(trayIconFileName, tray);

  // the message has room for one key only, so both are encrypted with it
  const mediaKey = randomMediaKey();
  const [file, thumb] = await Promise.all([
    conn.upload(storedZip(files), "sticker-pack", mediaKey),
    conn.upload(thumbnail.media, "thumbnail-sticker-pack", mediaKey),
  ]);
  const fileLength = Long.fromNumber(file.fileLength, true);
  const message: Message = {
    stickerPackMessage: {
      stickerPackId: packId,
      name: pack.name,
      publisher: pack.publisher,
      stickers,
      fileLength,
      fileSha256: file.fileSha256,
      fileEncSha256: file.fileEncSha256,
      mediaKey: file.mediaKey,
      directPath: file.directPath,
      caption: pack.caption,
      contextInfo,
      packDescription: pack.description,
      mediaKeyTimestamp: Long.fromNumber(file.mediaKeyTimestamp),
      trayIconFileName,
      thumbnailDirectPath: thumb.directPath,
      thumbnailSha256: thumb.fileSha256,
      thumbnailEncSha256: thumb.fileEncSha256,
      thumbnailHeight: thumbnail.height,
      thumbnailWidth: thumbnail.width,
      imageDataHash: thumb.fileSha256.toString("base64"),
      stickerPackSize: fileLength,
      stickerPackOrigin:
        Message_StickerPackMessage_StickerPackOrigin.USER_CREATED,
    },
  };
  return stickers.some(({ audio }) => audio)
    ? { audioStickerPackMessage: { message } }
    : message;
};
