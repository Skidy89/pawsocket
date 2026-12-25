import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, test } from "bun:test";
import type { SocketConfig } from "../../src/config";
import type { PresenceUpdate } from "../../src/Socket/presence";
import { Socket } from "../../src/Socket/socket";
import { unixTimestampSeconds } from "../../src/utils";

const USER = "200@s.whatsapp.net";
const GROUP = "1-2@g.us";

const setup = (config: SocketConfig = {}) => {
  const sock = new Socket(config);
  sock.auth.creds.me = { id: "100:7@s.whatsapp.net", name: "Me" };
  const sent: BinaryNode[] = [];
  const updates: PresenceUpdate[] = [];
  sock.sendNode = (node) => void sent.push(node);
  sock.on("presence", (update) => updates.push(update));
  return { sock, sent, updates };
};

describe("receiving", () => {
  const receive = (node: BinaryNode, config?: SocketConfig) => {
    const { sock, updates } = setup(config);
    expect(sock.nodes.dispatch(node)).toBe(1);
    return updates[0];
  };
  const presence = (attrs: Record<string, string>) =>
    receive({ tag: "presence", attrs });
  const chatState = (attrs: Record<string, string>, child: BinaryNode) =>
    receive({ tag: "chatstate", attrs, content: [child] });

  test("online and offline", () => {
    const online = { type: "availability", jid: USER, isOnline: true } as const;
    expect(presence({ from: USER })).toEqual(online);
    expect(presence({ from: USER, type: "available" })).toEqual(online);
    const offline = (last: string) =>
      presence({ from: USER, type: "unavailable", last });
    expect(offline("1700000000")).toEqual({
      type: "availability",
      jid: USER,
      isOnline: false,
      lastSeen: 1700000000,
    });
    expect(offline("deny")).toEqual({
      type: "availability",
      jid: USER,
      isOnline: false,
    });
    const now = presence({ from: USER, type: "unavailable" });
    if (now?.type !== "availability") {
      throw new Error("Not an availability");
    }
    expect(now.lastSeen).toBeGreaterThan(unixTimestampSeconds() - 5);
  });

  test("how many are online in a group", () => {
    expect(presence({ from: GROUP, count: "12" })).toEqual({
      type: "group-online",
      jid: GROUP,
      count: 12,
    });
    expect(presence({ from: GROUP, type: "unavailable" })).toEqual({
      type: "group-online",
      jid: GROUP,
      count: 0,
    });
    expect(presence({ from: GROUP })).toBeUndefined();
  });

  test("typing, recording and stopping", () => {
    expect(chatState({ from: USER }, { tag: "composing", attrs: {} })).toEqual({
      type: "chat-state",
      jid: USER,
      participant: USER,
      state: "composing",
    });
    expect(
      chatState(
        { from: GROUP, participant: "300:2@lid" },
        { tag: "composing", attrs: { media: "audio" } },
      ),
    ).toEqual({
      type: "chat-state",
      jid: GROUP,
      participant: "300@lid",
      state: "recording",
    });
    expect(
      chatState({ from: USER }, { tag: "paused", attrs: {} }),
    ).toMatchObject({ state: "paused" });
  });

  test("not from who is ignored", () => {
    const node = { tag: "presence", attrs: { from: USER } };
    expect(
      receive(node, { shouldIgnoreJid: (jid) => jid === USER }),
    ).toBeUndefined();
  });
});

describe("sending", () => {
  test("availability carries our name", async () => {
    const { sock, sent } = setup();
    await sock.presence.setOnline(true);
    await sock.presence.setOnline(false);
    expect(sent).toEqual([
      { tag: "presence", attrs: { type: "available", name: "Me" } },
      { tag: "presence", attrs: { type: "unavailable", name: "Me" } },
    ]);
  });

  test("chat states", async () => {
    const { sock, sent } = setup();
    await sock.presence.setChatState(USER, "composing");
    await sock.presence.setChatState(GROUP, "recording");
    await sock.presence.setChatState(USER, "paused");
    expect(sent).toEqual([
      {
        tag: "chatstate",
        attrs: { to: USER },
        content: [{ tag: "composing", attrs: {} }],
      },
      {
        tag: "chatstate",
        attrs: { to: GROUP },
        content: [{ tag: "composing", attrs: { media: "audio" } }],
      },
      {
        tag: "chatstate",
        attrs: { to: USER },
        content: [{ tag: "paused", attrs: {} }],
      },
    ]);
  });

  test("subscribing names the LID and has the contact's token", async () => {
    const { sock, sent } = setup();
    const token = Buffer.from("token");
    await sock.lidMapping.learn("201@lid", USER, "usync");
    await sock.auth.keys.set({
      tctoken: {
        "201@lid": { token, timestamp: String(unixTimestampSeconds()) },
      },
    });
    await sock.presence.subscribe(USER);
    await sock.presence.subscribe(GROUP);
    expect(sent).toEqual([
      {
        tag: "presence",
        attrs: { type: "subscribe", to: "201@lid" },
        content: [{ tag: "tctoken", attrs: {}, content: token }],
      },
      {
        tag: "presence",
        attrs: { type: "subscribe", to: GROUP },
        content: undefined,
      },
    ]);
    await expect(sock.presence.subscribe("x@newsletter")).rejects.toThrow(
      "Cannot subscribe",
    );
  });

  test("after reconnecting it says the same again, and nothing by itself", async () => {
    const { sock, sent } = setup();
    await sock.presence.restore();
    expect(sent).toEqual([]);
    await sock.presence.setOnline(true);
    await sock.presence.subscribe(USER);
    await sock.presence.subscribe(GROUP);
    sock.presence.unsubscribe(GROUP);
    sent.length = 0;
    await sock.presence.restore();
    expect(sent.map(({ attrs }) => attrs["to"] ?? attrs["type"])).toEqual([
      "available",
      USER,
    ]);
  });
});
