import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createCipheriv, createHash, createHmac } from "node:crypto";
import type { WAMessage } from "../../src/defaults";
import { Socket } from "../../src/Socket/socket";
import {
  decryptMedia,
  deriveKeys,
  downloadMediaStream,
  type MediaType,
} from "../../src/utils";

const KEY = Buffer.alloc(32, 7);
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest();

const encrypt = (data: Buffer, type: MediaType) => {
  const { iv, cipherKey, macKey } = deriveKeys(KEY, type);
  const cipher = createCipheriv("aes-256-cbc", cipherKey, iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  const mac = createHmac("sha256", macKey).update(iv).update(body).digest();
  return Buffer.concat([body, mac.subarray(0, 10)]);
};

const describeMedia = (data: Buffer, encrypted: Buffer) => ({
  mediaKey: KEY,
  directPath: "/v/1",
  fileSha256: sha256(data),
  fileEncSha256: sha256(encrypted),
});

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) {
    restore();
  }
});

/** a server; gives each answer once */
const serve = (...answers: (Response | Error)[]) => {
  const urls: string[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const spy = spyOn(globalThis, "fetch").mockImplementation((async (
    url: unknown,
    init?: RequestInit,
  ) => {
    urls.push(String(url));
    signals.push(init?.signal);
    const answer = answers.shift();
    if (!answer) {
      throw new Error("No answer left");
    }
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  }) as unknown as typeof fetch);
  restores.push(() => spy.mockRestore());
  return { urls, signals };
};

const inParts = (data: Buffer, size: number) => {
  let at = 0;
  return new Response(
    new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (at >= data.length) {
            controller.close();
          } else {
            controller.enqueue(data.subarray(at, (at += size)));
          }
        },
      },
      { highWaterMark: 0 },
    ),
  );
};

const read = async (stream: ReadableStream<Uint8Array>) =>
  Buffer.from(await new Response(stream).arrayBuffer());

describe("downloading media as a stream", () => {
  // sizes around a block and around the MAC, which may come split
  for (const size of [1, 15, 16, 17, 5000]) {
    test.each([1, 7, 16, 4096, 1e6])(
      `${size} bytes, in parts of %d`,
      async (part) => {
        const data = Buffer.alloc(size, "paw");
        const encrypted = encrypt(data, "video");
        const { urls } = serve(inParts(encrypted, part));
        const media = describeMedia(data, encrypted);
        expect(await read(await downloadMediaStream(media, "video"))).toEqual(
          data,
        );
        expect(decryptMedia(encrypted, media, "video")).toEqual(data);
        expect(urls).toEqual(["https://mmg.whatsapp.net/v/1"]);
      },
    );
  }

  const data = Buffer.alloc(100_000, "paw");
  const encrypted = encrypt(data, "image");
  const changed = Buffer.from(encrypted);
  changed[50_000]! ^= 1;

  test.each([
    [
      "changed",
      changed,
      describeMedia(data, encrypted),
      "Encrypted media hash",
    ],
    [
      "changed, with no hash",
      changed,
      { ...describeMedia(data, encrypted), fileEncSha256: undefined },
      "MAC",
    ],
    [
      "cut short",
      encrypted.subarray(0, 60_000),
      describeMedia(data, encrypted),
      "Encrypted media hash",
    ],
    ["empty", Buffer.alloc(0), { mediaKey: KEY, directPath: "/v/1" }, "MAC"],
    [
      "of another message",
      encrypted,
      { ...describeMedia(data, encrypted), fileSha256: sha256(KEY) },
      "Media hash",
    ],
  ])("fails at the end if it is %s", async (_, body, media, error) => {
    serve(inParts(body, 4096));
    const stream = await downloadMediaStream(media, "image");
    await expect(read(stream)).rejects.toThrow(error);
  });

  test("is only downloaded as it is read, and stops if cancelled", async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          sent++;
          controller.enqueue(Buffer.alloc(1024));
        },
      },
      { highWaterMark: 0 },
    );
    const { signals } = serve(new Response(body));
    const stream = await downloadMediaStream(
      { mediaKey: KEY, directPath: "/v/1" },
      "image",
    );
    const reader = stream.getReader();
    await reader.read();
    await Bun.sleep(20);
    expect(sent).toBeLessThan(5);
    await reader.cancel();
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe("sock.downloadMedia", () => {
  const data = Buffer.from("a picture");
  const encrypted = encrypt(data, "image");
  const message = (): WAMessage => ({
    key: { id: "A", remoteJid: "300@lid", fromMe: false },
    message: {
      ephemeralMessage: {
        message: { imageMessage: describeMedia(data, encrypted) },
      },
    },
  });
  const setup = () => {
    const sock = new Socket();
    const update = spyOn(sock.mediaConn, "updateMediaMessage");
    update.mockImplementation(async (gone) => {
      gone.message!.ephemeralMessage!.message!.imageMessage!.directPath =
        "/v/2";
      return gone;
    });
    return { sock, update };
  };

  test.each([404, 410])("asks for it again after a %d", async (status) => {
    const { sock, update } = setup();
    const { urls } = serve(
      new Response("", { status }),
      new Response(encrypted),
    );
    expect(await read(await sock.downloadMedia(message()))).toEqual(data);
    expect(update).toHaveBeenCalledTimes(1);
    expect(urls.at(-1)).toBe("https://mmg.whatsapp.net/v/2");
  });

  test("another failure is final", async () => {
    const { sock, update } = setup();
    serve(new Response("", { status: 500 }));
    await expect(sock.downloadMedia(message())).rejects.toMatchObject({
      name: "MediaDownloadError",
      status: 500,
    });
    expect(update).not.toHaveBeenCalled();
  });

  test("a message without media is refused", async () => {
    await expect(
      new Socket().downloadMedia({ key: {}, message: { conversation: "a" } }),
    ).rejects.toThrow("not a media message");
  });
});
