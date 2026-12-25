import { CryptoHasher } from "bun";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { inflate } from "node:zlib";
import { aesDecryptWithIV, hkdf } from "../crypto";
import { WA_ORIGIN } from "../defaults";

const MEDIA_HOST = "https://mmg.whatsapp.net";
const MEDIA_TIMEOUT_MS = 120_000;
/** how long a streamed download can go without receiving anything */
const MEDIA_STALL_MS = 60_000;
const MAC_LENGTH = 10;
const MAX_DOWNLOAD_BYTES = 110 * 1024 * 1024;
const MAX_INFLATED_BYTES = 100 * 1024 * 1024;
const INFLATE_CHUNK_BYTES = 256 * 1024;
const MEMORY_CHUNK_BYTES = 1024 * 1024;

/** HKDF info per media type, from WAWebCryptoMediaTypeInfo and WAMediaHkdfInfo */
const MEDIA_KEY_INFO = {
  audio: "WhatsApp Audio Keys",
  ptt: "WhatsApp Audio Keys",
  document: "WhatsApp Document Keys",
  "maiba-file": "WhatsApp Document Keys",
  image: "WhatsApp Image Keys",
  product: "WhatsApp Image Keys",
  sticker: "WhatsApp Image Keys",
  "xma-image": "WhatsApp Image Keys",
  video: "WhatsApp Video Keys",
  gif: "WhatsApp Video Keys",
  ptv: "WhatsApp Video Keys",
  "sticker-pack": "WhatsApp Sticker Pack Keys",
  "thumbnail-document": "WhatsApp Document Thumbnail Keys",
  "thumbnail-image": "WhatsApp Image Thumbnail Keys",
  "thumbnail-video": "WhatsApp Video Thumbnail Keys",
  "thumbnail-link": "WhatsApp Link Thumbnail Keys",
  "thumbnail-sticker-pack": "WhatsApp Sticker Pack Thumbnail Keys",
  "md-msg-hist": "WhatsApp History Keys",
  "md-app-state": "WhatsApp App State Keys",
  "group-history": "Group History",
  "payment-bg-image": "WhatsApp Payment Background Keys",
  "music-artwork": "WhatsApp Music Artwork Keys",
  "ads-image": "ads-image",
  "ads-video": "ads-video",
} as const;

export type MediaType = keyof typeof MEDIA_KEY_INFO;

export interface EncryptedMedia {
  directPath?: string;
  mediaKey?: Uint8Array;
  fileSha256?: Uint8Array;
  fileEncSha256?: Uint8Array;
}

export type MediaStream =
  Uint8Array | Blob | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;

const inflateAsync = promisify(inflate);

const isSame = (actual: Uint8Array, expected: Uint8Array) =>
  actual.length === expected.length && timingSafeEqual(actual, expected);

const matchesSha256 = (data: Uint8Array, expected: Uint8Array) =>
  isSame(new CryptoHasher("sha256").update(data).digest(), expected);

const uintOf = function* (bytes: Uint8Array) {
  for (let start = 0; start < bytes.length; start += MEMORY_CHUNK_BYTES) {
    yield bytes.subarray(start, start + MEMORY_CHUNK_BYTES);
  }
};

const toChunks = (media: MediaStream) => {
  if (media instanceof Uint8Array) {
    return uintOf(media);
  }
  return media instanceof Blob ? media.stream() : media;
};

/** all of it in memory, for small files that have to be looked into */
export const readMedia = async (media: MediaStream, maxBytes: number) => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of toChunks(media)) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new Error(`Media exceeds ${maxBytes} bytes`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
};

const readBody = async (response: Response, maxBytes: number) => {
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
    await response.body?.cancel();
    throw new Error(`Media exceeds ${maxBytes} bytes`);
  }
  return readMedia(response.body ?? new Blob(), maxBytes);
};

export const decryptMedia = (
  encrypted: Uint8Array,
  { mediaKey, fileSha256, fileEncSha256 }: EncryptedMedia,
  type: MediaType,
) => {
  if (mediaKey?.length !== 32) {
    throw new Error("Invalid media key");
  }
  if (encrypted.length <= MAC_LENGTH) {
    throw new Error("Media is too short");
  }
  if (fileEncSha256?.length && !matchesSha256(encrypted, fileEncSha256)) {
    throw new Error("Encrypted media hash mismatch");
  }

  const keys = hkdf(mediaKey, 112, { info: MEDIA_KEY_INFO[type] });
  const iv = keys.subarray(0, 16);
  const ciphertext = encrypted.subarray(0, -MAC_LENGTH);
  const mac = new CryptoHasher("sha256", keys.subarray(48, 80))
    .update(iv)
    .update(ciphertext)
    .digest()
    .subarray(0, MAC_LENGTH);
  if (!isSame(mac, encrypted.subarray(-MAC_LENGTH))) {
    throw new Error("Media MAC mismatch");
  }

  const plaintext = aesDecryptWithIV(ciphertext, keys.subarray(16, 48), iv);
  if (fileSha256?.length && !matchesSha256(plaintext, fileSha256)) {
    throw new Error("Media hash mismatch");
  }
  return plaintext;
};

/** the server didn't give a download */
export class MediaDownloadError extends Error {
  constructor(readonly status: number) {
    super(`Media download failed: ${status}`);
    this.name = "MediaDownloadError";
  }

  /** it is no longer there, but the phone may upload it again */
  get isGone() {
    return this.status === 404 || this.status === 410;
  }
}

const fetchMedia = async (
  { directPath }: EncryptedMedia,
  signal: AbortSignal,
  proxy: string | undefined,
) => {
  if (!directPath?.startsWith("/")) {
    throw new Error("Invalid media path");
  }
  const response = await fetch(`${MEDIA_HOST}${directPath}`, {
    headers: { Origin: WA_ORIGIN },
    signal,
    proxy,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new MediaDownloadError(response.status);
  }
  return response;
};

export const downloadMedia = async (
  media: EncryptedMedia,
  type: MediaType,
  proxy?: string,
) => {
  const response = await fetchMedia(
    media,
    AbortSignal.timeout(MEDIA_TIMEOUT_MS),
    proxy,
  );
  return decryptMedia(
    await readBody(response, MAX_DOWNLOAD_BYTES),
    media,
    type,
  );
};

export const inflateMedia = async (
  data: Uint8Array,
  maxOutputLength = MAX_INFLATED_BYTES,
) => inflateAsync(data, { chunkSize: INFLATE_CHUNK_BYTES, maxOutputLength });

export const deriveKeys = (mediaKey: Uint8Array, type: MediaType) => {
  const keys = hkdf(mediaKey, 112, { info: MEDIA_KEY_INFO[type] });
  return {
    iv: keys.subarray(0, 16),
    cipherKey: keys.subarray(16, 48),
    macKey: keys.subarray(48, 80),
  };
};

export const mediaMac = (
  macKey: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
) =>
  new CryptoHasher("sha256", macKey)
    .update(iv)
    .update(ciphertext)
    .digest()
    .subarray(0, MAC_LENGTH);

const decryptChunks = async function* (
  encrypted: AsyncIterable<Uint8Array>,
  mediaKey: Uint8Array,
  { fileSha256, fileEncSha256 }: EncryptedMedia,
  type: MediaType,
) {
  const { iv, cipherKey, macKey } = deriveKeys(mediaKey, type);
  const decipher = createDecipheriv("aes-256-cbc", cipherKey, iv);
  const plainHash = new CryptoHasher("sha256");
  const encHash = new CryptoHasher("sha256");
  const mac = new CryptoHasher("sha256", macKey).update(iv);
  let tail: Buffer = Buffer.alloc(0);

  for await (const chunk of encrypted) {
    encHash.update(chunk);
    const data = Buffer.concat([tail, chunk]);
    const end = Math.max(data.length - MAC_LENGTH, 0);
    tail = data.subarray(end);
    if (!end) {
      continue;
    }
    const ciphertext = data.subarray(0, end);
    mac.update(ciphertext);
    const plaintext = decipher.update(ciphertext);
    if (!plaintext.length) {
      continue;
    }
    plainHash.update(plaintext);
    yield plaintext;
  }

  if (fileEncSha256?.length && !isSame(encHash.digest(), fileEncSha256)) {
    throw new Error("Encrypted media hash mismatch");
  }
  if (!isSame(mac.digest().subarray(0, MAC_LENGTH), tail)) {
    throw new Error("Media MAC mismatch");
  }
  const last = decipher.final();
  if (
    fileSha256?.length &&
    !isSame(plainHash.update(last).digest(), fileSha256)
  ) {
    throw new Error("Media hash mismatch");
  }
  if (last.length) {
    yield last;
  }
};

export interface DownloadOptions {
  signal?: AbortSignal;
  proxy?: string;
}

export const downloadMediaStream = async (
  media: EncryptedMedia,
  type: MediaType,
  { signal, proxy }: DownloadOptions = {},
): Promise<ReadableStream<Uint8Array>> => {
  const { mediaKey } = media;
  if (mediaKey?.length !== 32) {
    throw new Error("Invalid media key");
  }

  const abort = new AbortController();
  const orStalled = async <T>(answer: Promise<T>) => {
    const timer = setTimeout(
      () => abort.abort(new Error("Media download stalled")),
      MEDIA_STALL_MS,
    );
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
    }
  };

  const response = await orStalled(
    fetchMedia(
      media,
      signal ? AbortSignal.any([signal, abort.signal]) : abort.signal,
      proxy,
    ),
  );
  const chunks = decryptChunks(
    response.body ?? new Blob().stream(),
    mediaKey,
    media,
    type,
  );
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await orStalled(chunks.next());
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      },
      cancel() {
        abort.abort();
      },
    },
    { highWaterMark: 0 },
  );
};

export const randomMediaKey = () => randomBytes(32);

export interface EncryptedFile {
  fileSha256: Buffer;
  fileEncSha256: Buffer;
  fileLength: number;
  encLength: number;
}

export const encryptMediaToFile = async (
  media: MediaStream,
  path: string,
  mediaKey: Uint8Array,
  type: MediaType,
): Promise<EncryptedFile> => {
  const { iv, cipherKey, macKey } = deriveKeys(mediaKey, type);
  const cipher = createCipheriv("aes-256-cbc", cipherKey, iv);
  const plainHash = new CryptoHasher("sha256");
  const encHash = new CryptoHasher("sha256");
  const mac = new CryptoHasher("sha256", macKey).update(iv);
  let fileLength = 0;
  let encLength = 0;

  const encrypt = async function* (chunks: AsyncIterable<unknown>) {
    for await (const chunk of chunks) {
      if (!(chunk instanceof Uint8Array)) {
        throw new TypeError("Media has to be a stream of bytes");
      }
      fileLength += chunk.length;
      plainHash.update(chunk);
      const encrypted = cipher.update(chunk);
      if (!encrypted.length) {
        continue;
      }
      mac.update(encrypted);
      encHash.update(encrypted);
      encLength += encrypted.length;
      yield encrypted;
    }
    if (!fileLength) {
      throw new Error("Cannot send empty media");
    }
    const last = cipher.final();
    const tag = mac.update(last).digest().subarray(0, MAC_LENGTH);
    const end = Buffer.concat([last, tag]);
    encHash.update(end);
    encLength += end.length;
    yield end;
  };

  await pipeline(
    toChunks(media),
    encrypt,
    createWriteStream(path, { flags: "wx", mode: 0o600 }),
  );
  return {
    fileSha256: plainHash.digest(),
    fileEncSha256: encHash.digest(),
    fileLength,
    encLength,
  };
};
const toUint8Array = async (media: MediaStream) => {
  if (media instanceof Uint8Array) {
    return media;
  }
  if (media instanceof Blob) {
    return new Uint8Array(await media.arrayBuffer());
  }
  const chunks: Uint8Array[] = [];
  for await (const chunk of media) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

export const profilePicture = async (media: MediaStream) => {
  const final = await toUint8Array(media);
  const { Transformer } = await import("@napi-rs/image");
  const image = new Transformer(final);
  return image.resize(640, 640).jpeg(50);
};
