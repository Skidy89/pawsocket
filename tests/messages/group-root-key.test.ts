import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, spyOn, test } from "bun:test";
import Long from "long";
import * as proto from "../../WAProto";
import {
  fitsGroupRootKeyPart,
  isGroupRootKeyMessage,
  kindOf,
  parseGroupRootKeyMessage,
  type GroupRootKeyUpdate,
  type IncomingMessage,
} from "../../src/Socket/messages";
import { Socket } from "../../src/Socket/socket";
import { encodeWAMessage } from "../../src/utils";

const Type = proto.Message_ProtocolMessage_Type;
const GROUP = "123-456@g.us";
const SENDER = "500:2@lid";
const key = (byte: number) => Buffer.alloc(32, byte);

const share = (keys: proto.GroupRootKeyShareEntry[]): proto.Message => ({
  protocolMessage: {
    type: Type.GROUP_ROOT_KEY_SHARE,
    groupRootKeyShare: { keys },
  },
});

const request = (keyId?: string): proto.Message => ({
  protocolMessage: {
    type: Type.GROUP_ROOT_KEY_REQUEST,
    groupRootKeyRequest: keyId === undefined ? undefined : { keyId },
  },
});

const senderKey = (groupId = GROUP): proto.Message => ({
  senderKeyDistributionMessage: {
    groupId,
    axolotlSenderKeyDistributionMessage: Buffer.from([1, 2, 3]),
  },
});

/** what the other side would put on the wire and we would decode */
const roundTrip = (message: proto.Message) =>
  proto.Message.decode(proto.Message.encode(message).finish());

describe("recognizing root key messages", () => {
  test.each([
    ["share", share([{ keyId: "7", groupRootKey: key(1) }])],
    ["request", request("7")],
    ["request for the current key", request()],
    [
      "fingerprint verification",
      {
        protocolMessage: {
          type: Type.MEMBERSHIP_FORM_KEY_FINGERPRINT_VERIFICATION,
          membershipFormKeyFingerprintVerification: { requestId: "r" },
        },
      },
    ],
    ["legacy share", { groupRootKeyShare: { keys: [] } }],
  ])("%s", (_, message) => {
    expect(isGroupRootKeyMessage(roundTrip(message))).toBe(true);
  });

  test("anything else next to it is a normal message", () => {
    const message = { ...request("7"), conversation: "hi" };
    expect(isGroupRootKeyMessage(roundTrip(message))).toBe(false);
    expect(
      isGroupRootKeyMessage(
        roundTrip({ protocolMessage: { type: Type.REVOKE } }),
      ),
    ).toBe(false);
  });

  test("the sender can't decrypt-fail them visibly", () => {
    expect(kindOf(request("7")).isHidden).toBe(true);
  });
});

describe("checking a stanza tagged group_root_key_share", () => {
  const direct = { group: GROUP, isDirect: true };
  const viaSenderKey = { group: GROUP, isDirect: false };

  test("the part before the skmsg may only hand out this group's sender key", () => {
    expect(fitsGroupRootKeyPart(senderKey(), "sender-key", direct)).toBe(true);
    expect(
      fitsGroupRootKeyPart(senderKey("other@g.us"), "sender-key", direct),
    ).toBe(false);
    expect(
      fitsGroupRootKeyPart(
        { ...senderKey(), conversation: "hi" },
        "sender-key",
        direct,
      ),
    ).toBe(false);
  });

  test("the content has to be the root key protocol message", () => {
    expect(fitsGroupRootKeyPart(request("1"), "content", viaSenderKey)).toBe(
      true,
    );
    expect(
      fitsGroupRootKeyPart({ conversation: "hi" }, "content", viaSenderKey),
    ).toBe(false);
    expect(
      fitsGroupRootKeyPart(
        { protocolMessage: { type: Type.GROUP_ROOT_KEY_SHARE } },
        "content",
        viaSenderKey,
      ),
    ).toBe(false);
    expect(
      fitsGroupRootKeyPart(
        {
          protocolMessage: {
            type: Type.GROUP_ROOT_KEY_REQUEST,
            groupRootKeyRequest: { keyId: "1" },
            groupRootKeyShare: { keys: [] },
          },
        },
        "content",
        viaSenderKey,
      ),
    ).toBe(false);
  });

  test("a sender key alone is only fine when it came one-to-one", () => {
    expect(fitsGroupRootKeyPart(senderKey(), "content", direct)).toBe(true);
    expect(fitsGroupRootKeyPart(senderKey(), "content", viaSenderKey)).toBe(
      false,
    );
  });

  test("our own devices may wrap it in a deviceSentMessage", () => {
    const wrapped = {
      deviceSentMessage: { destinationJid: GROUP, message: request("1") },
    };
    expect(fitsGroupRootKeyPart(wrapped, "content", direct)).toBe(true);
    expect(
      fitsGroupRootKeyPart(
        { deviceSentMessage: { message: { conversation: "hi" } } },
        "content",
        direct,
      ),
    ).toBe(false);
  });
});

describe("parsing", () => {
  test("a share keeps valid, unique keys with the first as current", () => {
    const content = parseGroupRootKeyMessage(
      share([
        {
          keyId: "9",
          groupRootKey: key(9),
          createdTimestampMs: Long.fromNumber(5),
        },
        { keyId: "9", groupRootKey: key(1) },
        { keyId: "8", groupRootKey: Buffer.alloc(31) },
        { keyId: "-1", groupRootKey: key(2) },
        { keyId: "99999999999", groupRootKey: key(3) },
        { keyId: "4294967296", groupRootKey: key(3) },
        { keyId: "4", groupRootKey: key(4) },
      ]),
    );
    expect(content).toEqual({
      type: "share",
      isLegacyField: false,
      entries: [
        { keyId: 9, rootKey: new Uint8Array(key(9)), createdTimestampMs: 5 },
        {
          keyId: 4,
          rootKey: new Uint8Array(key(4)),
          createdTimestampMs: undefined,
        },
      ],
    });
  });

  test("past keys are capped, dropping the oldest", () => {
    const keys = Array.from({ length: 400 }, (_, index) => ({
      keyId: String(index),
      groupRootKey: key(1),
    }));
    const content = parseGroupRootKeyMessage(share(keys));
    if (content?.type !== "share") throw new Error("not a share");
    expect(content.entries).toHaveLength(366);
    expect(content.entries[0]?.keyId).toBe(0);
    expect(content.entries[1]?.keyId).toBe(35);
  });

  test("a request with a bad key id asks for the current key", () => {
    expect(parseGroupRootKeyMessage(request("7"))).toEqual({
      type: "request",
      keyId: 7,
    });
    expect(parseGroupRootKeyMessage(request("abc"))).toEqual({
      type: "request",
      keyId: undefined,
    });
  });
});

const enc = (type: string, content: Uint8Array): BinaryNode => ({
  tag: "enc",
  attrs: { v: "2", type },
  content,
});

const stanza = (encs: BinaryNode[], appdata?: string): BinaryNode => ({
  tag: "message",
  attrs: {
    id: "3EB0AA",
    from: GROUP,
    participant: SENDER,
    type: "text",
    t: "1700000000",
  },
  content: [...(appdata ? [{ tag: "meta", attrs: { appdata } }] : []), ...encs],
});

/** decrypting is faked: each ciphertext is the padded plaintext */
const setup = () => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:1@s.whatsapp.net", lid: "900:1@lid" };
  const sent: BinaryNode[] = [];
  const messages: IncomingMessage[] = [];
  const rootKeys: GroupRootKeyUpdate[] = [];
  const storedKeys: string[] = [];
  spyOn(sock, "sendNode").mockImplementation((node: BinaryNode) => {
    sent.push(node);
  });
  spyOn(sock.sessions, "decrypt").mockImplementation(
    async (_jid, _type, ciphertext) => ciphertext,
  );
  spyOn(sock.senderKeys, "decrypt").mockImplementation(
    async (_group, _sender, ciphertext) => ciphertext,
  );
  spyOn(sock.senderKeys, "store").mockImplementation(async (group) => {
    storedKeys.push(group);
  });
  sock.on("message", (message) => messages.push(message));
  sock.on("group-root-key", (update) => rootKeys.push(update));
  const receive = async (node: BinaryNode) => {
    sock.nodes.dispatch(node);
    while (!sock.messages.isIdle || !sent.length) {
      // eslint-disable-next-line no-await-in-loop
      await Bun.sleep(1);
    }
  };
  return { receive, sent, messages, rootKeys, storedKeys };
};

describe("receiving", () => {
  test("a tagged share is handed out on its own event, not as a message", async () => {
    const { receive, sent, messages, rootKeys, storedKeys } = setup();
    await receive(
      stanza(
        [
          enc("pkmsg", encodeWAMessage(senderKey())),
          enc(
            "skmsg",
            encodeWAMessage(share([{ keyId: "3", groupRootKey: key(3) }])),
          ),
        ],
        "group_root_key_share",
      ),
    );
    expect(messages).toEqual([]);
    expect(storedKeys).toEqual([GROUP]);
    expect(rootKeys).toHaveLength(1);
    expect(rootKeys[0]).toMatchObject({
      id: "3EB0AA",
      group: GROUP,
      sender: SENDER,
      fromMe: false,
      timestamp: 1700000000,
      content: { type: "share", entries: [{ keyId: 3 }] },
    });
    expect(sent.map(({ tag }) => tag)).toEqual(["receipt"]);
  });

  test("an untagged request is not shown either", async () => {
    const { receive, messages, rootKeys } = setup();
    await receive(stanza([enc("skmsg", encodeWAMessage(request("5")))]));
    expect(messages).toEqual([]);
    expect(rootKeys.map(({ content }) => content)).toEqual([
      { type: "request", keyId: 5 },
    ]);
  });

  test("a tag that doesn't match the payload drops it with a plain ack", async () => {
    const { receive, sent, messages, rootKeys, storedKeys } = setup();
    await receive(
      stanza(
        [
          enc("pkmsg", encodeWAMessage(senderKey())),
          enc("skmsg", encodeWAMessage({ conversation: "hi" })),
        ],
        "group_root_key_share",
      ),
    );
    expect(messages).toEqual([]);
    expect(rootKeys).toEqual([]);
    expect(storedKeys).toEqual([GROUP]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.tag).toBe("ack");
    expect(sent[0]?.attrs["error"]).toBeUndefined();
  });

  test("a sender key for another group is not stored", async () => {
    const { receive, sent, storedKeys } = setup();
    await receive(
      stanza(
        [
          enc("pkmsg", encodeWAMessage(senderKey("other@g.us"))),
          enc("skmsg", encodeWAMessage(request("1"))),
        ],
        "group_root_key_share",
      ),
    );
    expect(storedKeys).toEqual([]);
    expect(sent[0]?.tag).toBe("ack");
  });

  test("a tagged stanza with another layout is not decrypted", async () => {
    const { receive, sent, rootKeys } = setup();
    await receive(
      stanza(
        [
          enc("skmsg", encodeWAMessage(request("1"))),
          enc("skmsg", encodeWAMessage(request("1"))),
        ],
        "group_root_key_share",
      ),
    );
    expect(rootKeys).toEqual([]);
    expect(sent.map(({ tag }) => tag)).toEqual(["ack"]);
  });

  test("normal group messages still arrive", async () => {
    const { receive, messages, rootKeys } = setup();
    await receive(
      stanza([enc("skmsg", encodeWAMessage({ conversation: "hi" }))]),
    );
    expect(rootKeys).toEqual([]);
    expect(messages.map(({ message }) => message.conversation)).toEqual(["hi"]);
  });
});
