import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, spyOn, test } from "bun:test";
import { proto } from "../../src/defaults";
import {
  type AnyMessageContent,
  type InteractiveButton,
  type MessageOpts,
  type SendMessageOpts,
} from "../../src/Socket/messages";
import { Socket } from "../../src/Socket/socket";
import { getChild } from "../../src/utils";

const CHAT = "200@s.whatsapp.net";
const GROUP = "123-456@g.us";
const REPLY: InteractiveButton = {
  name: "quick_reply",
  params: { display_text: "Yes", id: "yes" },
};

const setup = () => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:1@s.whatsapp.net", lid: "900:1@lid" };
  return sock;
};

const send = async (
  jid: string,
  content: AnyMessageContent,
  options?: SendMessageOpts,
) => {
  const sock = setup();
  const sent: { message: proto.Message; opts?: MessageOpts }[] = [];
  spyOn(sock.sending, "send").mockImplementation(async (_, message, opts) => {
    sent.push({
      message: proto.Message.decode(proto.Message.encode(message).finish()),
      opts,
    });
    return { message };
  });
  await sock.sendMessage(jid, content, options);
  const [first] = sent;
  if (!first) {
    throw new Error("Nothing was sent");
  }
  return first;
};

describe("interactive", () => {
  test("params go as JSON, with a version and the biz node", async () => {
    const { message, opts } = await send(CHAT, {
      text: "Sure?",
      interactive: {
        nativeFlowMessage: {
          buttons: [REPLY],
          messageParams: { limited_time_offer: { text: "today" } },
        },
      },
    });
    const { interactiveMessage } = message;
    expect(interactiveMessage?.body?.text).toBe("Sure?");
    expect(interactiveMessage?.nativeFlowMessage).toEqual({
      buttons: [
        {
          name: "quick_reply",
          buttonParamsJson: '{"display_text":"Yes","id":"yes"}',
        },
      ],
      messageParamsJson: '{"limited_time_offer":{"text":"today"}}',
      messageVersion: 1,
    });
    expect(opts?.shouldIncludeBizNodes).toBe(true);
  });

  test("a carousel marks its media headers", async () => {
    const { message } = await send(CHAT, {
      interactive: {
        carouselMessage: {
          cards: [
            {
              header: { imageMessage: { url: "x" } },
              nativeFlowMessage: { buttons: [REPLY] },
            },
          ],
        },
      },
    });
    const carousel = message.interactiveMessage?.carouselMessage;
    expect(carousel?.messageVersion).toBe(1);
    expect(carousel?.cards?.[0]?.header?.hasMediaAttachment).toBe(true);
  });

  test("refuses buttons that WhatsApp would hide", async () => {
    const copy: InteractiveButton = {
      name: "cta_copy",
      params: { display_text: "Copy", copy_code: "1" },
    };
    await expect(
      send(CHAT, {
        interactive: { nativeFlowMessage: { buttons: [REPLY, copy] } },
      }),
    ).rejects.toThrow("Invalid buttons");
  });

  test("the caller can leave the biz node out", async () => {
    const { opts } = await send(
      CHAT,
      { interactive: { nativeFlowMessage: { buttons: [REPLY] } } },
      { shouldIncludeBizNodes: false, messageId: "M" },
    );
    expect(opts?.shouldIncludeBizNodes).toBe(false);
    expect(opts?.messageId).toBe("M");
  });

  test("the biz node reaches the stanza", async () => {
    const sock = setup();
    const nodes: BinaryNode[] = [];
    sock.devices.get = async (jids) =>
      new Map([...jids].map((jid) => [jid, [jid]]));
    sock.sessions.ensure = async () => new Map();
    sock.sessions.encryptMany = async (items) =>
      items.map(() => ({ type: "msg", ciphertext: new Uint8Array([1]) }));
    sock.tcTokens.nodesFor = async () => [];
    sock.tcTokens.issueIfNeeded = async () => {};
    sock.sendMessageNode = async (node) => {
      nodes.push(node);
      return { tag: "ack", attrs: {} };
    };
    await sock.sendMessage(
      CHAT,
      { interactive: { nativeFlowMessage: { buttons: [REPLY] } } },
      { waitForAck: true },
    );
    await sock.sendMessage(CHAT, { text: "hi" }, { waitForAck: true });
    const [first, second] = nodes;
    const biz = first && getChild(first, "biz");
    const interactive = biz && getChild(biz, "interactive");
    const flow = interactive && getChild(interactive, "native_flow");
    expect(flow?.attrs["name"]).toBe("quick_reply");
    expect(second && getChild(second, "biz")).toBeUndefined();
  });
});

test("native buttons go as an interactive message", async () => {
  const { message, opts } = await send(CHAT, {
    text: "Sure?",
    footer: "foot",
    nativeButtons: [REPLY],
  });
  const { interactiveMessage } = message;
  expect(interactiveMessage?.body?.text).toBe("Sure?");
  expect(interactiveMessage?.footer?.text).toBe("foot");
  expect(interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name).toBe(
    "quick_reply",
  );
  expect(message.buttonsMessage).toBeUndefined();
  expect(opts?.shouldIncludeBizNodes).toBe(true);
});

test("buttons message", async () => {
  const { HeaderType, ButtonType } = {
    HeaderType: proto.Message_ButtonsMessage_HeaderType,
    ButtonType: proto.Message_ButtonsMessage_Button_Type,
  };
  const { message, opts } = await send(CHAT, {
    buttons: {
      contentText: "Pick",
      headerType: HeaderType.EMPTY,
      buttons: [{ buttonId: "1", buttonText: { displayText: "One" } }],
    },
  });
  expect(message.buttonsMessage).toEqual({
    contentText: "Pick",
    headerType: HeaderType.EMPTY,
    buttons: [
      {
        buttonId: "1",
        buttonText: { displayText: "One" },
        type: ButtonType.RESPONSE,
      },
    ],
  });
  expect(opts?.shouldIncludeBizNodes).toBe(true);
});

describe("regular", () => {
  test("text with mentions and a quoted group message", async () => {
    const quoted = {
      key: { id: "Q", remoteJid: GROUP, participant: "300:4@s.whatsapp.net" },
      message: {
        extendedTextMessage: {
          text: "before",
          contextInfo: { stanzaId: "older" },
        },
      },
    };
    const { message } = await send(
      GROUP,
      { text: "hi", mentions: ["300@s.whatsapp.net"] },
      { quoted },
    );
    expect(message.extendedTextMessage).toEqual({
      text: "hi",
      contextInfo: {
        stanzaId: "Q",
        participant: "300@s.whatsapp.net",
        mentionedJid: ["300@s.whatsapp.net"],
        quotedMessage: { extendedTextMessage: { text: "before" } },
      },
    });
    expect(quoted.message.extendedTextMessage.contextInfo).toBeDefined();
  });

  test("our own quoted message names the address used in the chat", async () => {
    const { message } = await send(
      "200@lid",
      { text: "hi" },
      {
        quoted: {
          key: { id: "Q", fromMe: true },
          message: { conversation: "a" },
        },
      },
    );
    expect(message.extendedTextMessage?.contextInfo?.participant).toBe(
      "900@lid",
    );
  });

  test("a reaction names the author in a group", async () => {
    const { message } = await send(GROUP, {
      react: { key: { id: "A", participant: "300:4@lid" }, text: "x" },
    });
    expect(message.reactionMessage?.key).toEqual({
      id: "A",
      remoteJid: GROUP,
      fromMe: false,
      participant: "300@lid",
    });
  });

  test("a poll has its secret and its meta node", async () => {
    const { message, opts } = await send(CHAT, {
      poll: { name: "?", values: ["a", "b"], selectableCount: 1 },
    });
    expect(message.pollCreationMessageV3?.options).toHaveLength(2);
    expect(message.messageContextInfo?.messageSecret).toHaveLength(32);
    expect(opts?.additionalNodes?.[0]?.attrs["polltype"]).toBe("creation");
  });

  test("location and contacts", async () => {
    const place = { degreesLatitude: 1, degreesLongitude: 2, name: "here" };
    const location = await send(CHAT, { location: place });
    expect(location.message.locationMessage).toEqual(place);
    const contact = { displayName: "A", vcard: "BEGIN" };
    const one = await send(CHAT, { contacts: { contacts: [contact] } });
    expect(one.message.contactMessage).toEqual(contact);
    const two = await send(CHAT, {
      contacts: { displayName: "two", contacts: [contact, contact] },
    });
    expect(two.message.contactsArrayMessage?.contacts).toHaveLength(2);
  });

  test("edits and deletes keep the caller's options", async () => {
    const key = { id: "A", remoteJid: CHAT, fromMe: true };
    const edit = await send(
      CHAT,
      { edit: key, text: "new" },
      { messageId: "M" },
    );
    const protocol = edit.message.editedMessage?.message?.protocolMessage;
    expect(protocol?.editedMessage?.extendedTextMessage?.text).toBe("new");
    expect(edit.opts?.additionalAttributes).toEqual({ edit: "1" });
    expect(edit.opts?.messageId).toBe("M");
    const deleted = await send(CHAT, { delete: key }, { waitForAck: true });
    expect(deleted.opts?.additionalAttributes).toEqual({ edit: "7" });
    expect(deleted.opts?.waitForAck).toBe(true);
  });
});
