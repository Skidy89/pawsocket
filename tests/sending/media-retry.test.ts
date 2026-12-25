import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, test } from "bun:test";
import { aesDecryptGCM, aesEncryptGCM, hkdf } from "../../src/crypto";
import { proto, type WAMessage } from "../../src/defaults";
import { Socket } from "../../src/Socket/socket";
import { getBinaryContent, getChild } from "../../src/utils";

const MEDIA_KEY = Buffer.alloc(32, 7);
const IV = Buffer.alloc(12, 1);
const RETRY_KEY = hkdf(MEDIA_KEY, 32, {
  info: "WhatsApp Media Retry Notification",
});
const { SUCCESS, NOT_FOUND } = proto.MediaRetryNotification_ResultType;

const encrypted = (id: string, answer: proto.MediaRetryNotification) => ({
  tag: "encrypt",
  attrs: {},
  content: [
    {
      tag: "enc_p",
      attrs: {},
      content: aesEncryptGCM(
        proto.MediaRetryNotification.encode(answer).finish(),
        RETRY_KEY,
        IV,
        Buffer.from(id),
      ),
    },
    { tag: "enc_iv", attrs: {}, content: IV },
  ],
});

const setup = (answer?: (id: string) => BinaryNode) => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:1@s.whatsapp.net", lid: "900:1@lid" };
  const nodes: BinaryNode[] = [];
  sock.sendNode = (node) => {
    if (node.tag !== "receipt") {
      return;
    }
    nodes.push(node);
    const id = node.attrs["id"]!;
    if (!answer) {
      return;
    }
    setTimeout(() =>
      sock.nodes.dispatch({
        tag: "notification",
        attrs: { id, type: "mediaretry", from: "900@lid" },
        content: [answer(id)],
      }),
    );
  };
  return { media: sock.mediaConn, nodes };
};

const image = (): WAMessage => ({
  key: { id: "A", remoteJid: "300@lid", fromMe: false },
  message: { imageMessage: { mediaKey: MEDIA_KEY, directPath: "/old" } },
});

const success = (id: string) =>
  encrypted(id, { stanzaId: id, directPath: "/new", result: SUCCESS });

describe("updateMediaMessage", () => {
  test("points the message to the new upload", async () => {
    const { media, nodes } = setup(success);
    const message = image();
    expect(await media.updateMediaMessage(message)).toBe(message);
    expect(message.message?.imageMessage?.directPath).toBe("/new");
    expect(message.message?.imageMessage?.url).toBe(
      "https://mmg.whatsapp.net/new",
    );

    const request = getChild(nodes[0], "encrypt");
    const plaintext = aesDecryptGCM(
      getBinaryContent(getChild(request, "enc_p"))!,
      RETRY_KEY,
      getBinaryContent(getChild(request, "enc_iv"))!,
      Buffer.from("A"),
    );
    expect(proto.ServerErrorReceipt.decode(plaintext).stanzaId).toBe("A");
  });

  test("finds media inside a wrapper", async () => {
    const { media } = setup(success);
    const message = image();
    const inner = message.message;
    message.message = { ephemeralMessage: { message: inner } };
    await media.updateMediaMessage(message);
    expect(inner?.imageMessage?.directPath).toBe("/new");
  });

  test("asks once for calls at the same time", async () => {
    const { media, nodes } = setup(success);
    const messages = [image(), image()];
    await Promise.all(
      messages.map(async (one) => media.updateMediaMessage(one)),
    );
    expect(nodes).toHaveLength(1);
    for (const { message } of messages) {
      expect(message?.imageMessage?.directPath).toBe("/new");
    }
  });

  test.each([
    ["an error node", () => ({ tag: "error", attrs: { code: "2" } }), 404],
    [
      "an encrypted failure",
      (id: string) => encrypted(id, { stanzaId: id, result: NOT_FOUND }),
      404,
    ],
  ])(
    "rejects on %s and leaves the message alone",
    async (_, answer, status) => {
      const { media } = setup(answer);
      const message = image();
      await expect(media.updateMediaMessage(message)).rejects.toMatchObject({
        name: "MediaRetryError",
        status,
      });
      expect(message.message?.imageMessage?.directPath).toBe("/old");
    },
  );

  test("rejects an answer for another message", async () => {
    const { media } = setup((id) =>
      encrypted(id, { stanzaId: "B", directPath: "/new", result: SUCCESS }),
    );
    await expect(media.updateMediaMessage(image())).rejects.toThrow("another");
  });

  test("gives up after the timeout, and can be asked again", async () => {
    const { media, nodes } = setup();
    await expect(media.updateMediaMessage(image(), 10)).rejects.toThrow(
      "Timed out",
    );
    await expect(media.updateMediaMessage(image(), 10)).rejects.toThrow(
      "Timed out",
    );
    expect(nodes).toHaveLength(2);
  });

  test("rejects a message without media", async () => {
    const { media } = setup();
    await expect(
      media.updateMediaMessage({ ...image(), message: { conversation: "x" } }),
    ).rejects.toThrow("not a media message");
  });
});
