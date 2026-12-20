import { Transformer } from "@napi-rs/image";
import { describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { proto } from "../../src/defaults";
import type {
  AnyMessageContent,
  StickerPackContent,
} from "../../src/Socket/messages";
import { kindOf } from "../../src/Socket/messages/kind";
import { Socket } from "../../src/Socket/socket";
import {
  readMedia,
  readStickerMetadata,
  webpInfo,
  withStickerMetadata,
} from "../../src/utils";

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest();

const image = (shade: number) =>
  Transformer.fromRgbaPixels(new Uint8Array(64 * 32 * 4).fill(shade), 64, 32);
const PNG = await image(200).png();
const LOSSY = await Transformer.fromRgbaPixels(
  new Uint8Array(64 * 32 * 4).fill(255),
  64,
  32,
).webp(60);
const LOSSLESS = await image(90).webpLossless();

const box = (type: string, body: Buffer) => {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(type, 4);
  return Buffer.concat([header, body]);
};
const m4a = (seconds: number, edits = "free") => {
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(seconds * 1000, 16);
  return Buffer.concat([
    box("ftyp", Buffer.from("M4A ")),
    box(
      "moov",
      Buffer.concat([
        box("mvhd", mvhd),
        box("trak", box(edits, Buffer.alloc(28))),
      ]),
    ),
  ]);
};
const SOUND = m4a(2.5);
const SOUND_HASH = sha256(SOUND).toString("base64");
const blob = (data: Uint8Array) => new Blob([data]);

const send = async (content: AnyMessageContent) => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:1@s.whatsapp.net", lid: "900:1@lid" };
  const uploads = new Map<string, Buffer>();
  spyOn(sock.mediaConn, "upload").mockImplementation(
    async (media, type, mediaKey = Buffer.alloc(32, 1)) => {
      const data = await readMedia(media, 1e9);
      uploads.set(type, data);
      return {
        url: `https://mmg/${type}`,
        directPath: `/${type}`,
        mediaKey,
        mediaKeyTimestamp: 1,
        fileSha256: sha256(data),
        fileEncSha256: Buffer.alloc(32),
        fileLength: data.length,
      };
    },
  );
  let sent: proto.Message = {};
  spyOn(sock.sending, "send").mockImplementation(async (_, message) => {
    sent = proto.Message.decode(proto.Message.encode(message).finish());
    return { message };
  });
  await sock.sendMessage("200@s.whatsapp.net", content);
  return { message: sent, uploads };
};

/** the files of a ZIP that only stores them */
const unzip = (zip: Buffer) => {
  const files = new Map<string, Buffer>();
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const size = zip.readUInt32LE(at + 18);
    const start = at + 30 + zip.readUInt16LE(at + 26);
    files.set(
      zip.toString("latin1", at + 30, start),
      zip.subarray(start, start + size),
    );
    at = start + size;
  }
  return files;
};

describe("the metadata of a WebP", () => {
  test.each([
    ["lossy", LOSSY],
    ["lossless", LOSSLESS],
  ])("is added to a %s file that still opens", async (_, webp) => {
    const metadata = { emojis: ["🐾"], "sticker-pack-name": "Paws" };
    const sticker = withStickerMetadata(webp, metadata);
    expect(readStickerMetadata(webp)).toEqual({});
    expect(readStickerMetadata(sticker)).toEqual(metadata);
    expect(webpInfo(sticker)).toEqual({
      width: 64,
      height: 32,
      isAnimated: false,
    });
    expect(await new Transformer(sticker).rawPixels()).toEqual(
      await new Transformer(webp).rawPixels(),
    );
  });

  test("keeps what was there, in a single EXIF", () => {
    const first = withStickerMetadata(LOSSY, {
      emojis: ["🐾"],
      "sound-sha256": "old",
    });
    const second = withStickerMetadata(first, {
      "is-ai-sticker": 1,
      "sound-sha256": undefined,
    });
    expect(readStickerMetadata(second)).toEqual({
      emojis: ["🐾"],
      "is-ai-sticker": 1,
    });
    expect(second.toString("latin1").split("EXIF")).toHaveLength(2);
  });
});

describe("a sticker", () => {
  test("is described by its file", async () => {
    const sticker = withStickerMetadata(LOSSY, {
      emojis: ["🐾", "🐶"],
      "accessibility-text": "a paw",
    });
    const { message, uploads } = await send({ sticker: blob(sticker) });
    expect(uploads.get("sticker")).toEqual(sticker);
    expect(message.stickerMessage).toMatchObject({
      mimetype: "image/webp",
      width: 64,
      height: 32,
      isAnimated: false,
      emojis: "🐾 🐶",
      accessibilityLabel: "a paw",
    });
    expect(kindOf(message)).toMatchObject({
      type: "media",
      mediaType: "sticker",
    });
  });

  test("another image is converted", async () => {
    const { uploads } = await send({ sticker: blob(PNG) });
    expect(webpInfo(uploads.get("sticker")!)).toMatchObject({
      width: 512,
      height: 512,
    });
  });

  test("with a sound names its hash in the file", async () => {
    const { message, uploads } = await send({
      sticker: blob(LOSSY),
      sound: blob(SOUND),
    });
    const sticker = message.audioStickerMessage?.message?.stickerMessage;
    expect(sticker?.audioMessage).toMatchObject({
      directPath: "/audio",
      mimetype: "audio/mp4",
      seconds: 3,
      fileSha256: sha256(SOUND),
    });
    expect(uploads.get("audio")).toEqual(SOUND);
    expect(readStickerMetadata(uploads.get("sticker")!)).toEqual({
      "sound-sha256": SOUND_HASH,
    });
    expect(kindOf(message).mediaType).toBe("sticker");
  });

  test("the edit lists of its sound, which WhatsApp refuses, go away", async () => {
    const { uploads } = await send({
      sticker: blob(LOSSY),
      sound: blob(m4a(2.5, "edts")),
    });
    expect(uploads.get("audio")).toEqual(SOUND);
  });

  test("without a sound forgets the one it had", async () => {
    const old = withStickerMetadata(LOSSY, { "sound-sha256": SOUND_HASH });
    const { uploads } = await send({ sticker: blob(old) });
    expect(readStickerMetadata(uploads.get("sticker")!)).toEqual({});
  });

  test("a Lottie goes as it is", async () => {
    const { message, uploads } = await send({
      sticker: blob(Buffer.from("was")),
      isLottie: true,
    });
    expect(uploads.get("sticker")?.toString()).toBe("was");
    expect(message.lottieStickerMessage?.message?.stickerMessage).toMatchObject(
      { isLottie: true, mimetype: "application/was" },
    );
  });

  test.each([
    ["too long", m4a(30), "29.9 seconds"],
    ["of no known duration", m4a(0), "its duration"],
    ["in another format", Buffer.from("ID3 mp3 file"), "M4A or OGG"],
    ["too big", Buffer.alloc(1_000_001), "exceeds"],
  ])("a sound that is %s is refused", async (_, sound, error) => {
    await expect(
      send({ sticker: blob(LOSSY), sound: blob(sound) }),
    ).rejects.toThrow(error);
  });
});

describe("a sticker pack", () => {
  const pack = (
    stickers: StickerPackContent["stickerPack"]["stickers"],
  ): StickerPackContent => ({
    stickerPack: {
      name: "Paws",
      publisher: "me",
      packId: "paws-1",
      description: "all paws",
      cover: blob(PNG),
      stickers,
    },
  });

  test("describes the files of its ZIP", async () => {
    const { message, uploads } = await send(
      pack([
        { data: blob(LOSSY), emojis: ["🐾"], sound: blob(SOUND) },
        { data: blob(PNG), accessibilityLabel: "a square" },
        { data: blob(LOSSY), emojis: ["🐾"], sound: blob(SOUND) },
      ]),
    );
    const sent = message.audioStickerPackMessage?.message?.stickerPackMessage;
    const zip = uploads.get("sticker-pack")!;
    const files = unzip(zip);
    expect(sent).toMatchObject({
      stickerPackId: "paws-1",
      name: "Paws",
      publisher: "me",
      packDescription: "all paws",
      trayIconFileName: "paws-1.webp",
      thumbnailDirectPath: "/thumbnail-sticker-pack",
      thumbnailWidth: 252,
    });
    expect(sent?.stickerPackSize?.toNumber()).toBe(zip.length);
    expect(kindOf(message)).toMatchObject({
      type: "media",
      mediaType: "sticker_pack",
    });

    const [first, second, ...others] = sent!.stickers!;
    expect(others).toEqual([]);
    expect([...files.keys()].sort()).toEqual(
      [
        first!.fileName!,
        first!.audio!.fileName!,
        second!.fileName!,
        "paws-1.webp",
      ].sort(),
    );
    expect(first).toMatchObject({ emojis: ["🐾"], isAnimated: false });
    expect(first?.audio?.fileSha256).toEqual(sha256(SOUND));
    expect(files.get(first!.audio!.fileName!)).toEqual(SOUND);
    expect(readStickerMetadata(files.get(first!.fileName!)!)).toEqual({
      "sticker-pack-id": "paws-1",
      "sticker-pack-name": "Paws",
      "sticker-pack-publisher": "me",
      emojis: ["🐾"],
      "sound-sha256": SOUND_HASH,
    });
    expect(second?.accessibilityLabel).toBe("a square");
    expect(second?.audio).toBeUndefined();
  });

  test("without sounds is not wrapped", async () => {
    const { message } = await send(pack([{ data: blob(LOSSY) }]));
    expect(message.stickerPackMessage?.stickers).toHaveLength(1);
  });

  test("is refused if empty or too long, and names the bad sticker", async () => {
    const sticker = { data: blob(LOSSY) };
    await expect(send(pack([]))).rejects.toThrow("from 1 to 60");
    await expect(
      send(pack(Array.from({ length: 61 }, () => sticker))),
    ).rejects.toThrow("from 1 to 60");
    await expect(
      send(pack([sticker, { data: blob(Buffer.from("nothing")) }])),
    ).rejects.toThrow("Sticker 2");
  });
});
