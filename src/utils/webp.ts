import { asBuffer } from "./WABinary";

type Flag = 0 | 1;

export interface StickerMetadata {
  "sticker-pack-id"?: string;
  "sticker-pack-name"?: string;
  "sticker-pack-publisher"?: string;
  "accessibility-text"?: string;
  "android-app-store-link"?: string;
  "ios-app-store-link"?: string;
  emojis?: string[];
  "is-first-party-sticker"?: Flag;
  "is-from-sticker-maker"?: Flag;
  "is-avatar-sticker"?: Flag;
  "avatar-sticker-template-id"?: string;
  "is-ai-sticker"?: Flag;
  premium?: number;
  "is-avatar-country-sticker"?: Flag;
  "is-avatar-instant-sticker"?: Flag;
  "sticker-maker-source-type"?: number;
  "is-avatar-social-sticker"?: Flag;
  "avatar-sticker-style"?: string | number;
  "avatar-sticker-revision-id"?: string | number;
  "is-from-user-created-pack"?: string | Flag;
  "origin-pack-id"?: string;
  "is-text-sticker"?: Flag;
  "sound-sha256"?: string;
}

interface Chunk {
  id: string;
  data: Buffer;
}

export interface WebpInfo {
  width: number;
  height: number;
  isAnimated: boolean;
}

const RIFF_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const VP8X_BYTES = 10;
const ANIMATED = 0x02;
const HAS_EXIF = 0x08;
const HAS_ALPHA = 0x10;

const EXIF_HEADER = Buffer.from([
  0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x41, 0x57, 7, 0, 0, 0, 0, 0, 0x16, 0,
  0, 0,
]);
const EXIF_LENGTH_AT = 14;

export const isWebp = (data: Uint8Array) => {
  const bytes = asBuffer(data);
  return (
    bytes.length >= RIFF_HEADER_BYTES &&
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP"
  );
};

const readChunks = (webp: Uint8Array): Chunk[] => {
  if (!isWebp(webp)) {
    throw new Error("Not a WebP");
  }
  const bytes = asBuffer(webp);
  const end = CHUNK_HEADER_BYTES + bytes.readUInt32LE(4);
  if (end > bytes.length) {
    throw new Error("The WebP is cut off");
  }
  const chunks: Chunk[] = [];
  for (let at = RIFF_HEADER_BYTES; at + CHUNK_HEADER_BYTES <= end;) {
    const size = bytes.readUInt32LE(at + 4);
    const start = at + CHUNK_HEADER_BYTES;
    if (start + size > end) {
      throw new Error("The WebP is cut off");
    }
    chunks.push({
      id: bytes.toString("latin1", at, at + 4),
      data: bytes.subarray(start, start + size),
    });
    at = start + size + (size % 2);
  }
  return chunks;
};

const writeChunks = (chunks: readonly Chunk[]) => {
  const parts: Buffer[] = [Buffer.from("RIFF\0\0\0\0WEBP", "latin1")];
  for (const { id, data } of chunks) {
    const header = Buffer.alloc(CHUNK_HEADER_BYTES);
    header.write(id, "latin1");
    header.writeUInt32LE(data.length, 4);
    parts.push(header, data);
    if (data.length % 2) {
      parts.push(Buffer.alloc(1));
    }
  }
  const webp = Buffer.concat(parts);
  webp.writeUInt32LE(webp.length - CHUNK_HEADER_BYTES, 4);
  return webp;
};

const extendedHeader = (chunks: readonly Chunk[]): Buffer => {
  const [first] = chunks;
  if (first?.id === "VP8X" && first.data.length >= VP8X_BYTES) {
    return Buffer.from(first.data);
  }
  let width = 0;
  let height = 0;
  let flags = 0;
  if (first?.id === "VP8 " && first.data.length >= 10) {
    width = first.data.readUInt16LE(6) & 0x3fff;
    height = first.data.readUInt16LE(8) & 0x3fff;
  } else if (first?.id === "VP8L" && first.data.length >= 5) {
    const bits = first.data.readUInt32LE(1);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
    if ((bits >>> 28) & 1) {
      flags = HAS_ALPHA;
    }
  }
  if (!width || !height) {
    throw new Error("The WebP has no readable size");
  }
  const header = Buffer.alloc(VP8X_BYTES);
  header.writeUInt8(flags);
  header.writeUIntLE(width - 1, 4, 3);
  header.writeUIntLE(height - 1, 7, 3);
  return header;
};

export const webpInfo = (webp: Uint8Array): WebpInfo => {
  const header = extendedHeader(readChunks(webp));
  return {
    width: header.readUIntLE(4, 3) + 1,
    height: header.readUIntLE(7, 3) + 1,
    isAnimated: (header.readUInt8() & ANIMATED) !== 0,
  };
};

const parseExif = (exif: Buffer): StickerMetadata => {
  const end = exif.lastIndexOf("}");
  if (end < 0) {
    return {};
  }
  const start = exif.lastIndexOf(0, end) + 1;
  try {
    const parsed: unknown = JSON.parse(exif.toString("utf8", start, end + 1));
    return typeof parsed === "object" && parsed && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
};

export const readStickerMetadata = (webp: Uint8Array): StickerMetadata => {
  const exif = readChunks(webp).find(({ id }) => id === "EXIF");
  return exif ? parseExif(exif.data) : {};
};

export const withStickerMetadata = (
  webp: Uint8Array,
  metadata: StickerMetadata,
): Buffer => {
  const chunks = readChunks(webp);
  const header = extendedHeader(chunks);
  header.writeUInt8(header.readUInt8() | HAS_EXIF);

  const merged = new Map<string, unknown>([
    ...Object.entries(readStickerMetadata(webp)),
    ...Object.entries(metadata),
  ]);
  const json = Buffer.from(JSON.stringify(Object.fromEntries(merged)));
  const exif = Buffer.concat([EXIF_HEADER, json]);
  exif.writeUInt32LE(json.length, EXIF_LENGTH_AT);

  return writeChunks([
    { id: "VP8X", data: header },
    ...chunks.filter(({ id }) => id !== "VP8X" && id !== "EXIF"),
    { id: "EXIF", data: exif },
  ]);
};
