import { WireSocket, type BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import {
  CertChain,
  CertChain_NoiseCertificate_Details,
  HandshakeMessage,
} from "../../WAProto";
import {
  aesDecryptGCM,
  aesEncryptGCM,
  Curve,
  hkdf,
  sha256,
} from "../../src/crypto";
import {
  NOISE_WA_HEADER,
  NoiseHandshake,
  NoiseSocket,
} from "../../src/utils/noise";
import {
  decodeBinaryNode,
  encodeBinaryNode,
} from "../../src/utils/WABinary/codec";
import {
  DOUBLE_BYTE_TOKENS,
  SINGLE_BYTE_TOKENS,
} from "../../src/utils/WABinary/tokens";

// skid-signal's WireSocket is the reference: same keys and counters must give
// the same bytes, so any difference in the encoded node shows up

let seed = 7;
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const pick = <T>(items: readonly T[]): T =>
  items[Math.floor(random() * items.length)]!;
const digits = (length: number) =>
  Array.from({ length }, () => Math.floor(random() * 10)).join("");

const STRINGS = [
  () => pick(SINGLE_BYTE_TOKENS.slice(1)),
  () => pick(pick(DOUBLE_BYTE_TOKENS)),
  () => digits(1 + Math.floor(random() * 30)),
  () => `${digits(3)}-${digits(2)}.${digits(1)}`,
  () =>
    randomBytes(1 + Math.floor(random() * 20))
      .toString("hex")
      .toUpperCase(),
  () => randomBytes(1 + Math.floor(random() * 20)).toString("base64"),
  () => "",
  () => "ñandú ☃ 💬",
  () => "x".repeat(100 + Math.floor(random() * 60)),
  () => `${digits(12)}@s.whatsapp.net`,
  () => `${digits(12)}:${Math.floor(random() * 99)}@s.whatsapp.net`,
  () => `${digits(15)}:${Math.floor(random() * 99)}@lid`,
  () => `${digits(15)}@lid`,
  () => `${digits(12)}.0:3@s.whatsapp.net`,
  () => `${digits(12)}_1:2@hosted`,
  () => `${digits(12)}:7@hosted.lid`,
  () => `${digits(12)}-${digits(10)}@g.us`,
  () => `${digits(12)}:4@g.us`,
  () => `${digits(12)}@c.us`,
  () => "s.whatsapp.net",
  () => "@s.whatsapp.net",
  () => `${digits(10)}@newsletter`,
  () => `${digits(6)}@bot`,
  () => "status@broadcast",
  () => `${digits(8)}:300@lid`,
  () => `${digits(8)}:+5@lid`,
  () => `${digits(8)}:007@s.whatsapp.net`,
  () => `abc@unknown.server`,
  () => `user@${"a".repeat(50)}`,
];
const randomString = () => pick(STRINGS)();

const randomNode = (depth = 0): BinaryNode => {
  const attrs: Record<string, string> = {};
  const count = Math.floor(random() * 7);
  for (let i = 0; i < count; i++) attrs[randomString() || "k"] = randomString();
  const kind = random();
  if (kind < 0.25 || depth > 3) return { tag: randomString() || "t", attrs };
  if (kind < 0.45) {
    return { tag: randomString() || "t", attrs, content: randomString() };
  }
  if (kind < 0.65) {
    const size = pick([0, 1, 32, 255, 256, 4000]);
    return { tag: randomString() || "t", attrs, content: randomBytes(size) };
  }
  const children = pick([0, 1, 3, 8]);
  return {
    tag: randomString() || "t",
    attrs,
    content: Array.from({ length: children }, () => randomNode(depth + 1)),
  };
};

const pair = () => {
  const write = randomBytes(32);
  const read = randomBytes(32);
  return {
    js: new NoiseSocket(write, read),
    native: WireSocket.fromKeys(write, read),
    // the other end: it reads what we write
    jsPeer: new NoiseSocket(read, write),
    nativePeer: WireSocket.fromKeys(read, write),
  };
};

describe("NoiseSocket against skid-signal's WireSocket", () => {
  test("sends the same bytes for the same nodes", () => {
    const { js, native } = pair();
    for (let i = 0; i < 3000; i++) {
      const node = randomNode();
      expect(js.send(node).toString("hex")).toBe(
        native.send(node).toString("hex"),
      );
    }
  });

  test("decodes what WireSocket sends exactly as WireSocket does", () => {
    const outcome = (receive: () => BinaryNode[]) => {
      try {
        return receive();
      } catch {
        return "refused";
      }
    };
    let refused = 0;
    for (let i = 0; i < 3000; i++) {
      const { native, jsPeer, nativePeer } = pair();
      const frame = native.send(randomNode());
      const expected = outcome(() => nativePeer.receive(frame));
      if (expected === "refused") refused++;
      expect(outcome(() => jsPeer.receive(frame))).toEqual(expected);
    }
    // JID_PAIRs with an unknown server encode but don't decode, in both
    expect(refused).toBeGreaterThan(0);
  });

  test("lists of more than 255 nodes, and large bodies", () => {
    const { js, native } = pair();
    const node: BinaryNode = {
      tag: "iq",
      attrs: { id: "1", type: "result" },
      content: [
        ...Array.from({ length: 300 }, (_, i) => ({
          tag: "user",
          attrs: { jid: `${i}@s.whatsapp.net` },
        })),
        { tag: "big", attrs: {}, content: randomBytes(1 << 20) },
      ],
    };
    expect(js.send(node).equals(native.send(node))).toBe(true);
  });

  test("several frames in one chunk, and a frame split across chunks", () => {
    const { native, jsPeer, nativePeer } = pair();
    const node: BinaryNode = {
      tag: "message",
      attrs: { from: "123@s.whatsapp.net", id: "ABCDEF" },
      content: [{ tag: "enc", attrs: { v: "2" }, content: randomBytes(90) }],
    };
    const bytes = Buffer.concat([
      native.send(node),
      native.send(node),
      native.send(node),
    ]);
    expect(jsPeer.receive(bytes.subarray(0, 5))).toEqual([]);
    expect(jsPeer.receive(bytes.subarray(5))).toEqual(
      nativePeer.receive(bytes),
    );
    expect(jsPeer.buffered).toBe(0);
  });

  test("inflates a compressed frame", () => {
    const node = randomNode();
    const plain = encodeBinaryNode(node);
    const compressed = Buffer.concat([
      Buffer.from([2]),
      deflateSync(plain.subarray(1)),
    ]);
    expect(decodeBinaryNode(compressed)).toEqual(decodeBinaryNode(plain));
  });

  test("stays broken after a frame fails to decrypt", () => {
    const { js, jsPeer } = pair();
    const frame = js.send({ tag: "iq", attrs: {} });
    frame[frame.length - 1]! ^= 1;
    expect(() => jsPeer.receive(frame)).toThrow();
    expect(() => jsPeer.receive(js.send({ tag: "iq", attrs: {} }))).toThrow(
      "broken",
    );
  });
});

const WA_ROOT = Buffer.from(
  "142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b",
  "hex",
);

/** the server side of Noise XX, with a certificate chain from a test root */
class TestServer {
  private hash = Buffer.from("Noise_XX_25519_AESGCM_SHA256\0\0\0\0");
  private salt = this.hash;
  private key = this.hash;
  private counter = 0;
  readonly ephemeral = Curve.generateKeyPair();
  readonly static = Curve.generateKeyPair();
  readonly root = Curve.generateKeyPair();
  clientStatic?: Buffer;
  clientPayload?: Buffer;

  constructor() {
    this.mixHash(NOISE_WA_HEADER);
  }

  hello(clientHello: Buffer, leafKey = this.static.pubKey) {
    const ephemeral =
      HandshakeMessage.decode(clientHello).clientHello!.ephemeral!;
    this.clientEphemeral = ephemeral;
    this.mixHash(ephemeral);
    this.mixHash(this.ephemeral.pubKey);
    this.mixKey(Curve.sharedKey(this.ephemeral.privKey, ephemeral));
    const encryptedStatic = this.encrypt(this.static.pubKey);
    this.mixKey(Curve.sharedKey(this.static.privKey, ephemeral));
    const intermediate = Curve.generateKeyPair();
    const issuer = CertChain_NoiseCertificate_Details.encode({
      serial: 5,
      issuerSerial: 0,
      key: intermediate.pubKey,
    }).finish();
    const leaf = CertChain_NoiseCertificate_Details.encode({
      serial: 9,
      issuerSerial: 5,
      key: leafKey,
    }).finish();
    const cert = CertChain.encode({
      intermediate: {
        details: Buffer.from(issuer),
        signature: Curve.sign(this.root.privKey, issuer),
      },
      leaf: {
        details: Buffer.from(leaf),
        signature: Curve.sign(intermediate.privKey, leaf),
      },
    }).finish();
    return Buffer.from(
      HandshakeMessage.encode({
        serverHello: {
          ephemeral: this.ephemeral.pubKey,
          static: encryptedStatic,
          payload: this.encrypt(cert),
        },
      }).finish(),
    );
  }

  finish(clientFinish: Buffer) {
    const { static: encryptedStatic, payload } =
      HandshakeMessage.decode(clientFinish).clientFinish!;
    this.clientStatic = this.decrypt(encryptedStatic!);
    this.mixKey(Curve.sharedKey(this.ephemeral.privKey, this.clientStatic));
    this.clientPayload = this.decrypt(payload!);
    const keys = hkdf(Buffer.alloc(0), 64, { salt: this.salt });
    // the server writes with the client's read key
    return WireSocket.fromKeys(keys.subarray(32), keys.subarray(0, 32));
  }

  private clientEphemeral?: Buffer;

  private mixHash(data: Uint8Array) {
    this.hash = sha256(Buffer.concat([this.hash, data]));
  }

  private mixKey(material: Uint8Array) {
    const keys = hkdf(material, 64, { salt: this.salt });
    this.salt = keys.subarray(0, 32);
    this.key = keys.subarray(32);
    this.counter = 0;
  }

  private iv() {
    const iv = Buffer.alloc(12);
    iv.writeUInt32BE(this.counter++, 8);
    return iv;
  }

  private encrypt(plaintext: Uint8Array) {
    const out = aesEncryptGCM(plaintext, this.key, this.iv(), this.hash);
    this.mixHash(out);
    return out;
  }

  private decrypt(ciphertext: Uint8Array) {
    const out = aesDecryptGCM(ciphertext, this.key, this.iv(), this.hash);
    this.mixHash(ciphertext);
    return out;
  }
}

const trustTestRoot = (server: TestServer) => {
  const verify = Curve.verify;
  return spyOn(Curve, "verify").mockImplementation((pubKey, message, sig) =>
    verify(
      Buffer.from(pubKey).equals(WA_ROOT) ? server.root.pubKey : pubKey,
      message,
      sig,
    ),
  );
};

describe("NoiseHandshake", () => {
  test("agrees on keys with the server and carries the payload", () => {
    const server = new TestServer();
    const spy = trustTestRoot(server);
    try {
      const staticKey = Curve.generateKeyPair();
      const payload = randomBytes(100);
      const client = new NoiseHandshake(staticKey, payload);
      const finish = client.readServerHelloAndBuildClientFinish(
        server.hello(client.buildClientHello()),
      );
      const serverWire = server.finish(finish);
      expect(server.clientStatic?.equals(staticKey.pubKey)).toBe(true);
      expect(server.clientPayload?.equals(payload)).toBe(true);

      const wire = client.finishSocket();
      const node: BinaryNode = { tag: "iq", attrs: { id: "1", type: "get" } };
      expect(serverWire.receive(wire.send(node))).toEqual([node]);
      expect(wire.receive(serverWire.send(node))).toEqual([node]);
    } finally {
      spy.mockRestore();
    }
  });

  test("refuses a chain that is not WhatsApp's", () => {
    const server = new TestServer();
    const client = new NoiseHandshake(Curve.generateKeyPair(), randomBytes(8));
    expect(() =>
      client.readServerHelloAndBuildClientFinish(
        server.hello(client.buildClientHello()),
      ),
    ).toThrow("Intermediate certificate signature is invalid");
  });

  test("refuses a leaf for another key", () => {
    const server = new TestServer();
    const spy = trustTestRoot(server);
    try {
      const client = new NoiseHandshake(
        Curve.generateKeyPair(),
        randomBytes(8),
      );
      const hello = server.hello(
        client.buildClientHello(),
        Curve.generateKeyPair().pubKey,
      );
      expect(() => client.readServerHelloAndBuildClientFinish(hello)).toThrow(
        "does not match",
      );
    } finally {
      spy.mockRestore();
    }
  });
});
