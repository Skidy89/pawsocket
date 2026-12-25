import { aesDecryptGCM, aesEncryptGCM, hkdf } from "../../crypto";
import { proto, WA_ORIGIN, type WAMessage } from "../../defaults";
import {
  downloadMediaStream,
  encryptMediaToFile,
  getChild,
  getChildren,
  isBroadcastJid,
  isGroupJid,
  isPnJid,
  jidDecode,
  jidNormalizedUser,
  MediaDownloadError,
  NEWSLETTER_SERVER,
  randomMediaKey,
  S_WHATSAPP_NET,
  toError,
  unixTimestampSeconds,
  type MediaStream,
  type MediaType,
} from "../../utils";
import { parseMediaRetryResult } from "../notifications/parse";
import type { Socket } from "../socket";
import { assertMediaContent } from "./content";
import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const UPLOAD_RETRIES = 3;
const UPLOAD_RETRY_MS = 1000;
/** bigger documents are uploaded in parts of this size */
const DOCUMENT_PART_BYTES = 50 * 1024 * 1024;
const DEFAULT_MEDIA_HOST = "mmg.whatsapp.net";
const MEDIA_RETRY_STATUS_MAP: Readonly<Record<number, number>> = {
  [proto.MediaRetryNotification_ResultType.SUCCESS]: 200,
  [proto.MediaRetryNotification_ResultType.DECRYPTION_ERROR]: 412,
  [proto.MediaRetryNotification_ResultType.NOT_FOUND]: 404,
  [proto.MediaRetryNotification_ResultType.GENERAL_ERROR]: 418,
};

export class MediaRetryError extends Error {
  constructor(readonly status: number) {
    super(`Media re-upload failed: ${status}`);
    this.name = "MediaRetryError";
  }
}

/** the server didn't take an upload; `status` is 413 if it is too large */
export class MediaUploadError extends Error {
  constructor(readonly status: number) {
    super(`Media upload failed: ${status}`);
    this.name = "MediaUploadError";
  }
}

export type UploadType = Extract<
  MediaType,
  | "image"
  | "video"
  | "gif"
  | "audio"
  | "ptt"
  | "document"
  | "sticker"
  | "sticker-pack"
  | "thumbnail-image"
  | "thumbnail-video"
  | "thumbnail-document"
  | "thumbnail-sticker-pack"
>;

export interface UploadedMedia {
  url: string;
  directPath: string;
  mediaKey: Buffer;
  /** unix seconds */
  mediaKeyTimestamp: number;
  fileSha256: Buffer;
  fileEncSha256: Buffer;
  fileLength: number;
}

interface UploadRequest {
  type: UploadType;
  /** the hash of the encrypted file, in URL-safe base64 */
  hash: string;
  query: Record<string, string>;
  body?: Blob;
  /** the server failing is final */
  isLast?: boolean;
}

export type MediaConnInfo = {
  auth: string;
  ttl: number;
  hosts: {
    hostname: string;
    maxContentLengthBytes: number;
    /** another name to try if this host fails */
    fallbackHostname: string | undefined;
    isFallback: boolean;
    /** the media types it takes; `undefined` if it takes all */
    uploads: ReadonlySet<string> | undefined;
  }[];
  fetchDate: Date;
};

const isFresh = ({ fetchDate, ttl }: MediaConnInfo) =>
  Date.now() - fetchDate.getTime() <= ttl * 1000;

/** the same host twice, and then the others */
const uploadHost = (
  { hosts }: MediaConnInfo,
  type: UploadType,
  attempt: number,
) => {
  const fallback = hosts.find(({ isFallback }) => isFallback);
  const host =
    hosts.find(({ uploads }) => !uploads || uploads.has(type)) ?? fallback;
  if (!host) {
    throw new Error(`No host to upload ${type} to`);
  }
  if (attempt <= 1) {
    return host.hostname;
  }
  if (attempt < UPLOAD_RETRIES && host.fallbackHostname) {
    return host.fallbackHostname;
  }
  return fallback?.hostname ?? host.hostname;
};

const canRetry = (status: number, isLast: boolean | undefined) =>
  status === 401 || (status >= 500 && status !== 507 && !isLast);

const toUrlSafe = (bytes: Buffer) =>
  bytes.toString("base64").replaceAll("+", "-").replaceAll("/", "_");

const getMediaRetryKey = (mediaKey: Buffer | Uint8Array) => {
  return hkdf(mediaKey, 32, { info: "WhatsApp Media Retry Notification" });
};
export class MediaConn {
  private current: MediaConnInfo | undefined;
  private refreshing: Promise<MediaConnInfo> | undefined;
  private host = DEFAULT_MEDIA_HOST;
  /** by message id */
  private readonly reuploads = new Map<string, Promise<string>>();

  constructor(private readonly sock: Socket) {}

  get mediaHost() {
    return this.host;
  }

  async refreshMediaConn(forceGet = false): Promise<MediaConnInfo> {
    if (this.refreshing) {
      return this.refreshing;
    }
    if (!forceGet && this.current && isFresh(this.current)) {
      return this.current;
    }

    this.current = undefined;
    const request = this.fetch();
    this.refreshing = request;
    try {
      const info = await request;
      if (this.refreshing === request) {
        this.current = info;
        this.host = info.hosts[0]?.hostname ?? this.host;
      }
      return info;
    } finally {
      if (this.refreshing === request) {
        this.refreshing = undefined;
      }
    }
  }

  reset() {
    this.current = undefined;
    this.refreshing = undefined;
  }

  private async fetch(): Promise<MediaConnInfo> {
    const result = await this.sock.query({
      tag: "iq",
      attrs: { type: "set", xmlns: "w:m", to: S_WHATSAPP_NET },
      content: [{ tag: "media_conn", attrs: {} }],
    });
    const node = getChild(result, "media_conn");
    const auth = node?.attrs["auth"];
    const ttl = Number(node?.attrs["ttl"]);
    if (!auth || !Number.isFinite(ttl)) {
      throw new Error("Invalid media_conn in the server's reply");
    }

    const hosts: MediaConnInfo["hosts"] = [];
    for (const host of getChildren(node, "host")) {
      const { attrs } = host;
      const hostname = attrs["hostname"];
      if (!hostname) {
        continue;
      }
      const uploads = getChild(host, "upload");
      hosts.push({
        hostname,
        maxContentLengthBytes: Number(attrs["maxContentLengthBytes"]),
        fallbackHostname: attrs["fallback_hostname"],
        isFallback: attrs["type"] === "fallback",
        uploads: uploads && new Set(getChildren(uploads).map(({ tag }) => tag)),
      });
    }
    this.sock.logger?.debugLog("[MEDIA] fetched media conn");
    return { auth, ttl, hosts, fetchDate: new Date() };
  }

  /**
   * Encrypts and uploads media. It goes through a temporary file, encrypted, so
   * its size doesn't matter for memory and a failed upload can be repeated.
   */
  async upload(
    media: MediaStream,
    type: UploadType,
    mediaKey: Buffer = randomMediaKey(),
  ): Promise<UploadedMedia> {
    const mediaKeyTimestamp = unixTimestampSeconds();
    const folder = await mkdtemp(path.join(tmpdir(), "pawsocket-"));
    try {
      const file = path.join(folder, "media");
      const { fileSha256, fileEncSha256, fileLength, encLength } =
        await encryptMediaToFile(media, file, mediaKey, type);
      const { url, directPath } = await this.uploadFile(
        Bun.file(file),
        encLength,
        type,
        toUrlSafe(fileEncSha256),
      );
      return {
        url,
        directPath,
        mediaKey,
        mediaKeyTimestamp,
        fileSha256,
        fileEncSha256,
        fileLength,
      };
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(
        (error: unknown) =>
          this.sock.logger?.warn("[MEDIA] temporary file left", String(error)),
      );
    }
  }

  private async uploadFile(
    file: Blob,
    size: number,
    type: UploadType,
    hash: string,
  ) {
    let response: Response;
    if (type === "document" && size > DOCUMENT_PART_BYTES) {
      for (let start = 0; start < size; start += DOCUMENT_PART_BYTES) {
        const end = Math.min(start + DOCUMENT_PART_BYTES, size);
        const part = await this.post({
          type,
          hash,
          query: {
            stream: "1",
            bytestart: String(start),
            byteend: String(end),
          },
          body: file.slice(start, end),
        });
        await part.body?.cancel();
      }
      response = await this.post({
        type,
        hash,
        query: { stream: "1", final_hash: hash },
        isLast: true,
      });
    } else {
      response = await this.post({ type, hash, query: {}, body: file });
    }

    const result: unknown = await response.json();
    if (typeof result !== "object" || result === null) {
      throw new Error("Invalid reply to a media upload");
    }
    const url = "url" in result ? result.url : undefined;
    const directPath = "direct_path" in result ? result.direct_path : undefined;
    if (
      typeof url !== "string" ||
      typeof directPath !== "string" ||
      !url ||
      !directPath.startsWith("/")
    ) {
      throw new Error("Invalid reply to a media upload");
    }
    return { url, directPath };
  }

  private async post(
    request: UploadRequest,
    attempt = 0,
    isRefused = false,
  ): Promise<Response> {
    const { type, hash, query, body, isLast } = request;
    const info = await this.refreshMediaConn(isRefused);
    const host = uploadHost(info, type, attempt);
    const params = new URLSearchParams(query);
    params.set("auth", info.auth);
    params.set("token", hash);

    let failure: Error;
    let status = 0;
    try {
      const response = await fetch(
        `https://${host}/mms/${type}/${hash}?${params.toString()}`,
        {
          method: "POST",
          headers: {
            Origin: WA_ORIGIN,
            "Content-Type": "application/octet-stream",
            "Content-Length": String(body?.size ?? 0),
          },
          // as a stream: given the file itself, Bun reads all of it into memory
          body: body?.stream(),
          proxy: this.sock.config.proxy,
        },
      );
      if (response.ok) {
        return response;
      }
      await response.body?.cancel();
      status = response.status;
      failure = new MediaUploadError(status);
    } catch (error) {
      failure = toError(error);
    }
    if (
      attempt >= UPLOAD_RETRIES ||
      (status !== 0 && !canRetry(status, isLast))
    ) {
      throw failure;
    }
    const delay = UPLOAD_RETRY_MS * 2 ** attempt;
    this.sock.logger?.warn("[MEDIA] upload again in", delay, failure.message);
    await Bun.sleep(delay);
    return this.post(request, attempt + 1, status === 401);
  }

  /**
   * The media of a message, decrypted as it is read. If the server no longer
   * has it, the phone is asked to upload it again. See `downloadMediaStream`.
   */
  async download(
    message: WAMessage,
    signal?: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>> {
    const { media, type } = assertMediaContent(message.message);
    const options = { signal, proxy: this.sock.config.proxy };
    try {
      return await downloadMediaStream(media, type, options);
    } catch (error) {
      if (!(error instanceof MediaDownloadError && error.isGone)) {
        throw error;
      }
    }
    this.sock.logger?.debugLog("[MEDIA] gone, asking for it again");
    await this.updateMediaMessage(message);
    signal?.throwIfAborted();
    return downloadMediaStream(media, type, options);
  }

  async updateMediaMessage(
    message: WAMessage,
    timeoutMs = this.sock.config.queryTimeoutMs,
  ): Promise<WAMessage> {
    const { media, type } = assertMediaContent(message.message);
    const id = message.key?.id;
    if (!id) {
      throw new Error("Cannot request media without the message's key");
    }
    if (!media.mediaKey?.length) {
      throw new Error("Cannot request media without its key");
    }

    let reupload = this.reuploads.get(id);
    if (!reupload) {
      reupload = this.requestReupload(
        message.key,
        id,
        media.mediaKey,
        timeoutMs,
      ).finally(() => {
        this.reuploads.delete(id);
      });
      this.reuploads.set(id, reupload);
    }
    const directPath = await reupload;
    media.directPath = directPath;
    if (type !== "sticker-pack") {
      media.url = `https://${this.host}${directPath}`;
    }
    return message;
  }

  private async requestReupload(
    key: WAMessage["key"],
    id: string,
    mediaKey: Uint8Array,
    timeoutMs: number,
  ) {
    await this.encryptMediaRetryRequest(key, mediaKey);
    const node = await this.sock.waitForNode(
      { tag: "notification", attrs: { type: "mediaretry", id } },
      timeoutMs,
    );

    const answer = parseMediaRetryResult(node);
    if ("errorCode" in answer) {
      throw new MediaRetryError(
        MEDIA_RETRY_STATUS_MAP[answer.errorCode] ?? answer.errorCode,
      );
    }
    const { stanzaId, directPath, result } =
      proto.MediaRetryNotification.decode(
        aesDecryptGCM(
          answer.ciphertext,
          getMediaRetryKey(mediaKey),
          answer.iv,
          Buffer.from(id),
        ),
      );
    if (stanzaId !== id) {
      throw new Error("Media retry answer is for another message");
    }
    if (result !== proto.MediaRetryNotification_ResultType.SUCCESS) {
      throw new MediaRetryError(MEDIA_RETRY_STATUS_MAP[result ?? 0] ?? 418);
    }
    if (!directPath?.startsWith("/")) {
      throw new Error("Invalid media path");
    }
    return directPath;
  }

  async encryptMediaRetryRequest(
    key: WAMessage["key"],
    mediaKey: Buffer | Uint8Array,
  ) {
    if (!key?.id || !key.remoteJid) {
      throw new Error("Cannot request media without the message's key");
    }
    if (!mediaKey.length) {
      throw new Error("Cannot request media without its key");
    }
    const { id, remoteJid, fromMe } = key;
    if (jidDecode(remoteJid)?.server === NEWSLETTER_SERVER) {
      throw new Error("Cannot request media of newsletters");
    }
    const ownLid = this.sock.auth.creds.me?.lid;
    if (!ownLid) {
      throw new Error("Cannot request media without our LID");
    }
    const me = jidNormalizedUser(ownLid);

    const iv = crypto.randomBytes(12);
    const ciphertext = aesEncryptGCM(
      proto.ServerErrorReceipt.encode({ stanzaId: id }).finish(),
      getMediaRetryKey(mediaKey),
      iv,
      Buffer.from(id),
    );

    const chat = jidNormalizedUser(remoteJid);
    const chatLid = isPnJid(chat)
      ? await this.sock.lidMapping.getLid(chat)
      : undefined;
    const rmr: Record<string, string> = {
      jid: chatLid ?? chat,
      from_me: String(!!fromMe),
    };
    if (isGroupJid(chat) || isBroadcastJid(chat)) {
      const author = key.participant || (fromMe ? me : undefined);
      if (author) {
        rmr["participant"] = jidNormalizedUser(author);
      }
    }

    this.sock.sendNode({
      tag: "receipt",
      attrs: { id, to: me, type: "server-error" },
      content: [
        {
          tag: "encrypt",
          attrs: {},
          content: [
            { tag: "enc_p", attrs: {}, content: ciphertext },
            { tag: "enc_iv", attrs: {}, content: iv },
          ],
        },
        { tag: "rmr", attrs: rmr },
      ],
    });
  }
}
