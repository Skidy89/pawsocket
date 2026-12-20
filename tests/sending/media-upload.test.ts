import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { proto } from "../../src/defaults";
import type { AnyMessageContent } from "../../src/Socket/messages";
import { kindOf } from "../../src/Socket/messages/kind";
import { Socket } from "../../src/Socket/socket";
import { decryptMedia, type MediaType } from "../../src/utils";

const CHAT = "200@s.whatsapp.net";
const PART = 50 * 1024 * 1024;

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest();

const TEMP_VARIABLES = ["TEMP", "TMP", "TMPDIR"];
const oldTemp = TEMP_VARIABLES.map((name) => process.env[name]);
let temp = "";
beforeAll(async () => {
  temp = await mkdtemp(path.join(import.meta.dir, "temp-"));
  for (const name of TEMP_VARIABLES) process.env[name] = temp;
});
afterAll(async () => {
  for (const [index, name] of TEMP_VARIABLES.entries()) {
    const value = oldTemp[index];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(temp, { recursive: true, force: true });
});

const host = (attrs: Record<string, string>, uploads?: string[]) => ({
  tag: "host",
  attrs,
  content: uploads && [
    {
      tag: "upload",
      attrs: {},
      content: uploads.map((tag) => ({ tag, attrs: {} })),
    },
  ],
});
const HOSTS: BinaryNode[] = [
  host({ hostname: "no-images" }, ["document"]),
  host({ hostname: "main", fallback_hostname: "main-2" }),
  host({ hostname: "last", type: "fallback" }),
];

interface Upload {
  url: URL;
  body: Buffer;
}

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

const setup = (statuses: (number | "offline")[] = []) => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:1@s.whatsapp.net", lid: "900:1@lid" };
  let connections = 0;
  sock.query = async () => ({
    tag: "iq",
    attrs: {},
    content: [
      {
        tag: "media_conn",
        attrs: { auth: `auth${++connections}`, ttl: "300" },
        content: HOSTS,
      },
    ],
  });

  const uploads: Upload[] = [];
  const fake = async (
    input: unknown,
    init?: { body?: ReadableStream; headers?: Record<string, string> },
  ) => {
    const body = Buffer.from(await new Response(init?.body).arrayBuffer());
    expect(init?.headers?.["Content-Length"]).toBe(String(body.length));
    const url = new URL(String(input));
    uploads.push({ url, body });
    const status = statuses.shift() ?? 200;
    if (status === "offline") throw new Error("offline");
    const directPath = `/v/${url.pathname.split("/")[2]}`;
    return Response.json(
      { url: `https://mmg${directPath}`, direct_path: directPath },
      { status },
    );
  };
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    fake as unknown as typeof fetch,
  );
  const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
    run: () => void,
  ) => {
    queueMicrotask(run);
    return 0;
  }) as unknown as typeof setTimeout);
  restores.push(
    () => fetchSpy.mockRestore(),
    () => timers.mockRestore(),
  );

  const sent: proto.Message[] = [];
  spyOn(sock.sending, "send").mockImplementation(async (_, message) => {
    sent.push(proto.Message.decode(proto.Message.encode(message).finish()));
    return { message };
  });
  const send = async (content: AnyMessageContent) => {
    await sock.sendMessage(CHAT, content);
    return sent[0]!;
  };
  return { sock, uploads, send, connections: () => connections };
};

const file = (text: string) => new Blob([text]);
const chunks = async function* (...parts: Uint8Array[]) {
  yield* parts;
};

describe("sending media", () => {
  test("an image: what is uploaded is what the message describes", async () => {
    const { uploads, send } = setup();
    const data = Buffer.alloc(200_001, "paw");
    const { imageMessage } = await send({
      image: chunks(
        data.subarray(0, 7),
        data.subarray(7, 99_999),
        data.subarray(99_999),
      ),
      caption: "hi",
    });
    const [upload] = uploads;
    expect(uploads).toHaveLength(1);
    expect(imageMessage).toMatchObject({
      url: "https://mmg/v/image",
      directPath: "/v/image",
      mimetype: "image/jpeg",
      caption: "hi",
      fileSha256: sha256(data),
      fileEncSha256: sha256(upload!.body),
    });
    expect(imageMessage?.fileLength?.toNumber()).toBe(data.length);
    expect(decryptMedia(upload!.body, imageMessage!, "image")).toEqual(data);

    const hash = sha256(upload!.body)
      .toString("base64")
      .replaceAll("+", "-")
      .replaceAll("/", "_");
    expect(upload!.url.hostname).toBe("main");
    expect(upload!.url.pathname).toBe(`/mms/image/${hash}`);
    expect(Object.fromEntries(upload!.url.searchParams)).toEqual({
      auth: "auth1",
      token: hash,
    });
  });

  const audio = { audio: file("a"), mimetype: "audio/mp4" };
  const cases: [string, AnyMessageContent, string, string, MediaType][] = [
    ["video", { video: file("a") }, "videoMessage", "video", "video"],
    [
      "gif",
      { video: file("a"), gifPlayback: true },
      "videoMessage",
      "gif",
      "gif",
    ],
    ["ptv", { video: file("a"), ptv: true }, "ptvMessage", "video", "ptv"],
    ["audio", audio, "audioMessage", "audio", "audio"],
    ["ptt", { ...audio, ptt: true }, "audioMessage", "ptt", "ptt"],
    [
      "document",
      { document: file("a"), mimetype: "text/plain", fileName: "a.txt" },
      "documentMessage",
      "document",
      "document",
    ],
  ];
  test.each(cases)("%s", async (name, content, field, path, type) => {
    const { uploads, send } = setup();
    const message = await send(content);
    const media = new Map(Object.entries(message)).get(field);
    expect(uploads[0]!.url.pathname).toStartWith(`/mms/${path}/`);
    expect(decryptMedia(uploads[0]!.body, media, type).toString()).toBe("a");
    expect(kindOf(message)).toMatchObject({ type: "media", mediaType: name });
  });

  test("a document with a caption is wrapped", async () => {
    const { send } = setup();
    const message = await send({
      document: file("a"),
      mimetype: "text/plain",
      caption: "read",
    });
    expect(
      message.documentWithCaptionMessage?.message?.documentMessage?.caption,
    ).toBe("read");
  });

  test("a thumbnail is uploaded under the same key", async () => {
    const { uploads, send } = setup();
    const { documentMessage: message } = await send({
      document: file("pdf"),
      mimetype: "application/pdf",
      thumbnail: { media: file("jpeg"), width: 100, height: 50 },
    });
    const upload = uploads.find(({ url }) =>
      url.pathname.startsWith("/mms/thumbnail-document/"),
    )!;
    const thumbnail = decryptMedia(
      upload.body,
      {
        mediaKey: message?.mediaKey,
        fileSha256: message?.thumbnailSha256,
        fileEncSha256: message?.thumbnailEncSha256,
      },
      "thumbnail-document",
    );
    expect(thumbnail.toString()).toBe("jpeg");
    expect(message).toMatchObject({
      thumbnailDirectPath: "/v/thumbnail-document",
      thumbnailWidth: 100,
    });
  });

  test("a big document goes in parts", async () => {
    const { uploads, send } = setup();
    const data = Buffer.alloc(PART + 1000, 1);
    const { documentMessage } = await send({
      document: new Blob([data]),
      mimetype: "application/zip",
    });
    const queries = uploads.map(({ url }) => [
      url.searchParams.get("stream"),
      url.searchParams.get("bytestart"),
      url.searchParams.get("byteend"),
      url.searchParams.get("final_hash"),
    ]);
    const whole = Buffer.concat(uploads.map(({ body }) => body));
    const hash = uploads[0]!.url.pathname.split("/")[3]!;
    expect(queries).toEqual([
      ["1", "0", String(PART), null],
      ["1", String(PART), String(whole.length), null],
      ["1", null, null, hash],
    ]);
    expect(sha256(whole)).toEqual(documentMessage!.fileEncSha256!);
  });
});

describe("when an upload fails", () => {
  test("tries other hosts, with the whole file again", async () => {
    const { uploads, send } = setup([500, "offline", 503]);
    await send({ image: file("a") });
    expect(uploads.map(({ url }) => url.hostname)).toEqual([
      "main",
      "main",
      "main-2",
      "last",
    ]);
    for (const { body } of uploads) expect(body).toEqual(uploads[0]!.body);
  });

  test("asks for another token if it was refused", async () => {
    const { uploads, send, connections } = setup([401]);
    await send({ image: file("a") });
    expect(uploads.map(({ url }) => url.searchParams.get("auth"))).toEqual([
      "auth1",
      "auth2",
    ]);
    expect(connections()).toBe(2);
  });

  test.each([413, 415, 507])("gives up at once on %d", async (status) => {
    const { uploads, send } = setup([status]);
    await expect(send({ image: file("a") })).rejects.toMatchObject({
      name: "MediaUploadError",
      status,
    });
    expect(uploads).toHaveLength(1);
  });

  test("leaves no file behind, also when the stream breaks", async () => {
    const { uploads, send } = setup([413]);
    const broken = async function* () {
      yield new Uint8Array(10);
      throw new Error("broken");
    };
    await expect(send({ image: broken() })).rejects.toThrow("broken");
    await expect(send({ image: file("") })).rejects.toThrow("empty");
    expect(uploads).toHaveLength(0);
    await expect(send({ image: file("a") })).rejects.toThrow("413");
    expect(uploads).toHaveLength(1);
    expect(await readdir(temp)).toEqual([]);
  });
});
