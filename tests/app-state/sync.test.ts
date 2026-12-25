import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, test } from "bun:test";
import Long from "long";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { proto } from "../../src/defaults";
import type { SocketConfig } from "../../src/config";
import type { AppStateUpdate } from "../../src/Socket/app-state";
import type { IncomingMessage } from "../../src/Socket/messages";
import { Socket } from "../../src/Socket/socket";
import { newKey, Phone, type Key } from "./phone";

const CHAT = "200@lid";
const { APP_STATE_SYNC_KEY_REQUEST, APP_STATE_SYNC_KEY_SHARE } =
  proto.Message_ProtocolMessage_Type;

const mute = (jid: string, until = -1) => ({
  index: ["mute", jid],
  value: {
    muteAction: { muted: true, muteEndTimestamp: Long.fromNumber(until) },
  },
});

const until = async (isDone: () => boolean) => {
  for (let i = 0; i < 200 && !isDone(); i++) {
    await Bun.sleep(5);
  }
  expect(isDone()).toBe(true);
};

const fromPhone = (protocolMessage: proto.Message_ProtocolMessage) =>
  ({
    key: {
      id: "K",
      remoteJid: "100@s.whatsapp.net",
      fromMe: true,
      senderJid: "100@s.whatsapp.net",
    },
    message: { protocolMessage },
    timestamp: 1,
    stanza: { tag: "message", attrs: {} },
  }) as IncomingMessage;

const setup = async ({
  collection = "regular_high",
  key = newKey(1),
  hasKeys = true,
  config = {},
}: {
  collection?: string;
  key?: Key;
  hasKeys?: boolean;
  config?: SocketConfig;
} = {}) => {
  const sock = new Socket(config);
  sock.auth.creds.me = { id: "100:7@s.whatsapp.net", lid: "900:7@lid" };
  const phone = new Phone(collection, key);
  const peers: { devices: readonly string[]; message: proto.Message }[] = [];
  const updates: AppStateUpdate[] = [];
  const errors: Error[] = [];
  Object.defineProperty(sock, "state", { value: "open" });
  sock.query = async (node) => phone.answer(node);
  Object.defineProperty(sock.appState.syncer, "download", {
    value: async ({ directPath }: proto.ExternalBlobReference) =>
      phone.files.get(directPath!),
  });
  sock.sending.ownDevices = async () => ["900@lid"];
  sock.sending.sendPeer = async (devices, message) => {
    peers.push({ devices, message });
  };
  sock.on("app-state", (update) => updates.push(update));
  sock.on("error", (error) => errors.push(error));
  const share = async () =>
    sock.appState.syncer.receive(
      fromPhone({
        type: APP_STATE_SYNC_KEY_SHARE,
        appStateSyncKeyShare: phone.share,
      }),
    );
  if (hasKeys) {
    await sock.appState.syncer.store.addKeys(phone.share.keys!);
  }
  return { sock, phone, peers, updates, errors, share };
};

const actionsOf = (updates: readonly AppStateUpdate[]) =>
  updates.flatMap(({ changes }) => changes.map(({ action }) => action));

describe("receiving", () => {
  test("a snapshot, then only what changed since", async () => {
    const { sock, phone, updates, errors } = await setup();
    phone.change([mute(CHAT), mute("201@lid", 5000)]);
    await sock.appState.sync();
    expect(updates).toHaveLength(1);
    expect(updates[0]?.isSnapshot).toBe(true);
    expect(actionsOf(updates)).toEqual([
      { type: "mute", jid: CHAT, muted: true, until: undefined },
      { type: "mute", jid: "201@lid", muted: true, until: 5000 },
    ]);

    updates.length = 0;
    phone.change([{ index: ["mute", CHAT], remove: true }]);
    phone.change([mute("202@lid")], { external: true });
    await sock.appState.sync(["regular_high"]);
    expect(updates.map(({ isSnapshot }) => isSnapshot)).toEqual([false, false]);
    expect(actionsOf(updates)).toEqual([
      { type: "mute", jid: CHAT, muted: false, until: undefined },
      { type: "mute", jid: "202@lid", muted: true, until: undefined },
    ]);
    expect(phone.requests.map(({ attrs }) => attrs["version"])).toEqual([
      "0",
      "1",
    ]);
    const version = await sock.appState.syncer.store.version("regular_high");
    expect(version?.hash).toBe(phone.hash.toString("base64"));
    expect(version?.isMismatched).toBe(false);
    expect(errors).toEqual([]);
  });

  test("patches over several answers", async () => {
    const { sock, phone, updates } = await setup();
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    phone.pageSize = 2;
    for (let i = 0; i < 5; i++) {
      phone.change([mute(CHAT, 1000 + i)]);
    }
    await sock.appState.sync();
    expect(updates).toHaveLength(6);
    expect(phone.requests).toHaveLength(4);
  });

  test("a tampered patch isn't handed out; it starts over", async () => {
    const { sock, phone, updates } = await setup();
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    updates.length = 0;
    phone.change([mute("201@lid")], {
      tamper: (patch) => {
        patch.patchMac = Buffer.alloc(32);
      },
    });
    await sock.appState.sync();
    expect(updates.map(({ isSnapshot }) => isSnapshot)).toEqual([true]);
    expect(actionsOf(updates)).toHaveLength(2);
  });

  test("entries of before it started over don't count", async () => {
    const { sock, phone } = await setup();
    phone.change([mute(CHAT)]);
    phone.change([mute("201@lid")]);
    await sock.appState.sync();
    phone.change([{ index: ["mute", CHAT], remove: true }]);
    await sock.appState.syncer.store.forget("regular_high");
    await sock.appState.sync();
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    const version = await sock.appState.syncer.store.version("regular_high");
    expect(version?.hash).toBe(phone.hash.toString("base64"));
    expect(version?.isMismatched).toBe(false);
  });

  test("a re-keyed entry isn't shown as removed", async () => {
    const { sock, phone, updates } = await setup();
    const old = phone.key;
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    updates.length = 0;
    phone.use(newKey(2));
    await sock.appState.syncer.store.addKeys(phone.share.keys!);
    phone.change([
      { index: ["mute", CHAT], remove: true, key: old },
      mute(CHAT, 9000),
    ]);
    await sock.appState.sync();
    expect(actionsOf(updates)).toEqual([
      { type: "mute", jid: CHAT, muted: true, until: 9000 },
    ]);
  });

  test("contacts teach us LIDs, and our name is kept", async () => {
    const contacts = await setup({ collection: "critical_unblock_low" });
    contacts.phone.change([
      {
        index: ["contact", "300@s.whatsapp.net"],
        value: { contactAction: { fullName: "Ana B", lidJid: "301@lid" } },
      },
    ]);
    await contacts.sock.appState.sync();
    expect(await contacts.sock.lidMapping.getLid("300@s.whatsapp.net")).toBe(
      "301@lid",
    );
    const name = await setup({ collection: "critical_block" });
    name.phone.change([
      {
        index: ["setting_pushName"],
        value: { pushNameSetting: { name: "Z" } },
      },
    ]);
    await name.sock.appState.sync();
    expect(name.sock.auth.creds.me?.name).toBe("Z");
  });

  test("announced versions we have aren't asked for", async () => {
    const { sock, phone } = await setup();
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    const { syncer } = sock.appState;
    await syncer.announced([
      { name: "regular_high", version: 1 },
      { name: "something_new", version: 9 },
    ]);
    await until(() => syncer.isIdle);
    expect(phone.requests).toHaveLength(1);
    phone.change([mute(CHAT, 7)]);
    await syncer.announced([{ name: "regular_high", version: 2 }]);
    await until(() => syncer.isIdle && phone.requests.length === 2);
  });

  test("a key we lack is asked for, and syncs once it's shared", async () => {
    const { sock, phone, peers, updates, share } = await setup();
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    updates.length = 0;
    phone.use(newKey(2));
    phone.change([mute("201@lid")]);
    await expect(sock.appState.sync()).rejects.toThrow("Missing app state key");
    await until(() => peers.length === 1);
    expect(peers[0]?.devices).toEqual(["900@lid"]);
    const request = peers[0]?.message.protocolMessage;
    expect(request?.type).toBe(APP_STATE_SYNC_KEY_REQUEST);
    expect(request?.appStateSyncKeyRequest?.keyIds).toEqual([
      { keyId: phone.key.id },
    ]);
    await share();
    await until(() => updates.length === 1);
    expect(actionsOf(updates)).toEqual([
      { type: "mute", jid: "201@lid", muted: true, until: undefined },
    ]);
  });

  test("the first keys start the first sync", async () => {
    const { phone, updates, share } = await setup({ hasKeys: false });
    phone.change([mute(CHAT)]);
    await share();
    await until(() => updates.length === 1);
  });

  test("keys from someone else are refused", async () => {
    const { sock, phone } = await setup({ hasKeys: false });
    const message = fromPhone({
      type: APP_STATE_SYNC_KEY_SHARE,
      appStateSyncKeyShare: phone.share,
    });
    message.key.fromMe = false;
    await sock.appState.syncer.receive(message);
    expect(await sock.appState.syncer.store.keyIds()).toEqual([]);
  });

  test("our other devices get the keys they ask for", async () => {
    const { sock, phone, peers } = await setup();
    const unknown = newKey(9).id;
    await sock.appState.syncer.receive(
      fromPhone({
        type: APP_STATE_SYNC_KEY_REQUEST,
        appStateSyncKeyRequest: {
          keyIds: [{ keyId: phone.key.id }, { keyId: unknown }],
        },
      }),
    );
    await until(() => peers.length === 1);
    expect(peers[0]?.devices).toEqual(["100@s.whatsapp.net"]);
    const keys =
      peers[0]?.message.protocolMessage?.appStateSyncKeyShare?.keys ?? [];
    expect(keys[0]?.keyData?.keyData).toEqual(phone.key.data);
    expect(keys[1]?.keyId?.keyId).toEqual(unknown);
    expect(keys[1]?.keyData).toBeUndefined();
  });
});

describe("sending", () => {
  test("to an empty collection, then over it", async () => {
    const { sock, phone, updates } = await setup();
    await sock.appState.mute(CHAT, true);
    await sock.appState.mute(CHAT, 5000);
    await sock.appState.star({ id: "M", remoteJid: CHAT, fromMe: true }, true);
    expect(phone.version).toBe(3);
    const entries = phone.read();
    expect(entries.map(({ index }) => index)).toEqual([
      ["mute", CHAT],
      ["star", CHAT, "M", "1", "0"],
    ]);
    expect(entries[0]?.value.muteAction?.muteEndTimestamp?.toNumber()).toBe(
      5000,
    );
    expect(entries[0]?.value.timestamp?.toNumber()).toBeGreaterThan(1e12);
    expect(updates).toEqual([]);
  });

  test("unmuting", async () => {
    const { sock, phone } = await setup();
    await sock.appState.mute(CHAT, false);
    expect(phone.read()[0]?.value.muteAction?.muted).toBe(false);
  });

  test("another device was first: both changes stay", async () => {
    const { sock, phone, updates } = await setup();
    phone.change([mute("201@lid")]);
    await sock.appState.sync();
    updates.length = 0;
    phone.beforeUpload = () => phone.change([mute("202@lid")]);
    await sock.appState.mute(CHAT, true);
    expect(phone.read().map(({ index }) => index[1])).toEqual([
      "201@lid",
      "202@lid",
      CHAT,
    ]);
    expect(actionsOf(updates)).toHaveLength(1);
  });

  test("with a newer key the old entry goes", async () => {
    const { sock, phone } = await setup();
    phone.change([mute(CHAT), mute("201@lid")]);
    await sock.appState.sync();
    phone.use(newKey(2, 5));
    await sock.appState.syncer.store.addKeys(phone.share.keys!);
    await sock.appState.mute(CHAT, 77);
    const entries = phone.read();
    expect(entries).toHaveLength(2);
    expect(
      entries
        .find(({ index }) => index[1] === CHAT)
        ?.value.muteAction?.muteEndTimestamp?.toNumber(),
    ).toBe(77);
  });

  test("removing a contact, also one that isn't there", async () => {
    const { sock, phone } = await setup({ collection: "critical_unblock_low" });
    const jid = "300@s.whatsapp.net";
    await sock.appState.setContact(jid, { name: "Ana Bo" });
    expect(phone.read()[0]?.value.contactAction?.firstName).toBe("Ana");
    await sock.appState.removeContact(jid);
    expect(phone.entries.size).toBe(0);
    expect(phone.version).toBe(2);
    await sock.appState.removeContact(jid);
    expect(phone.version).toBe(2);
  });

  test("pinning takes a chat out of the archive, and the other way", async () => {
    const { sock, phone } = await setup({ collection: "regular_low" });
    const last = { key: { id: "M", fromMe: true }, timestamp: 50 };
    const state = () =>
      Object.fromEntries(
        phone
          .read()
          .map(({ index, value }) => [
            index[0],
            value.archiveChatAction?.archived ?? value.pinAction?.pinned,
          ]),
      );
    await sock.appState.archive(CHAT, true, last);
    expect(state()).toEqual({ archive: true });
    await sock.appState.pin(CHAT, true);
    expect(state()).toEqual({ archive: false, pin_v1: true });
    await sock.appState.archive(CHAT, true, last);
    expect(state()).toEqual({ archive: true, pin_v1: false });
    const range = phone.read()[0]?.value.archiveChatAction?.messageRange;
    expect(range?.lastMessageTimestamp?.toNumber()).toBe(50);
    expect(range?.messages?.[0]?.key).toEqual({
      remoteJid: CHAT,
      fromMe: true,
      id: "M",
    });
  });

  test("people are named by LID; group messages need who sent them", async () => {
    const { sock, phone } = await setup();
    await sock.lidMapping.learn("201@lid", "200@s.whatsapp.net", "usync");
    await sock.appState.mute("200:3@s.whatsapp.net", true);
    const group = "1-2@g.us";
    const key = { id: "M", remoteJid: group, senderJid: "300:2@lid" };
    await sock.appState.star(key, true);
    expect(phone.read().map(({ index }) => index)).toEqual([
      ["mute", "201@lid"],
      ["star", group, "M", "0", "300@lid"],
    ]);
    await expect(
      sock.appState.star({ id: "M", remoteJid: group }, true),
    ).rejects.toThrow("participant");
  });

  test("a refusal rejects, without storing the change", async () => {
    const { sock, phone } = await setup();
    phone.change([mute(CHAT)]);
    await sock.appState.sync();
    sock.query = async (): Promise<BinaryNode> => ({
      tag: "iq",
      attrs: {},
      content: [
        {
          tag: "sync",
          attrs: {},
          content: [
            {
              tag: "collection",
              attrs: { name: "regular_high", type: "error" },
              content: [{ tag: "error", attrs: { code: "400", text: "bad" } }],
            },
          ],
        },
      ],
    });
    await expect(sock.appState.mute(CHAT, 5)).rejects.toThrow("400 bad");
    const version = await sock.appState.syncer.store.version("regular_high");
    expect(version?.version).toBe(1);
  });

  test("without keys it says so", async () => {
    const { sock } = await setup({ hasKeys: false });
    await expect(sock.appState.mute(CHAT, true)).rejects.toThrow(
      "hasn't shared",
    );
  });
});

test("it goes on from a SQLite file", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "pawsocket-"));
  const config: SocketConfig = {
    authType: "sqlite",
    authPath: path.join(folder, "auth.db"),
    features: ["BatchedWrites", "CachedKeys"],
  };
  try {
    const first = await setup({ config });
    await first.sock.appState.mute(CHAT, true);
    await first.sock.auth.close?.();

    const second = await setup({ config, hasKeys: false });
    second.sock.query = async (node) => first.phone.answer(node);
    await second.sock.appState.mute(CHAT, 5);
    expect(first.phone.version).toBe(2);
    expect(first.phone.entries.size).toBe(1);
    await second.sock.auth.close?.();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("messages to our own devices aren't wrapped", async () => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:7@s.whatsapp.net", lid: "900:7@lid" };
  const sent: BinaryNode[] = [];
  let plaintext: Uint8Array = new Uint8Array();
  sock.devices.get = async () =>
    new Map([["900@lid", ["900@lid", "900:7@lid"]]]);
  sock.sessions.ensure = async () => new Map();
  sock.sessions.encrypt = async (_, bytes) => {
    plaintext = bytes;
    return { type: "msg", ciphertext: new Uint8Array([1]) };
  };
  sock.sendMessageNode = async (node) => {
    sent.push(node);
    return { tag: "ack", attrs: {} };
  };
  const devices = await sock.sending.ownDevices();
  expect(devices).toEqual(["900@lid"]);
  await sock.sending.sendPeer(devices, {
    protocolMessage: { type: APP_STATE_SYNC_KEY_REQUEST },
  });
  const [node] = sent;
  expect(node?.attrs).toMatchObject({
    to: "900@lid",
    type: "text",
    category: "peer",
    push_priority: "high",
  });
  expect(node?.content).toEqual([
    {
      tag: "enc",
      attrs: { v: "2", type: "msg" },
      content: new Uint8Array([1]),
    },
    { tag: "meta", attrs: { appdata: "default" } },
  ]);
  const padding = plaintext.at(-1)!;
  expect(
    proto.Message.decode(plaintext.subarray(0, -padding)).protocolMessage?.type,
  ).toBe(APP_STATE_SYNC_KEY_REQUEST);
});
