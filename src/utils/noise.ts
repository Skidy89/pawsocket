import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  type KeyObject,
} from "node:crypto";
import type { BinaryNode } from "@skidy89/signal-protocol";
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
  type KeyPair,
} from "../crypto";
import { decodeBinaryNode, encodeBinaryNodeInto } from "./WABinary/codec";

export const NOISE_WA_HEADER = Buffer.from([87, 65, 6, 3]);

const MAX_FRAME_LENGTH = 0xffffff;

export const buildIntroHeader = (routingInfo?: Uint8Array) => {
  if (!routingInfo?.length) {
    return NOISE_WA_HEADER;
  }
  if (routingInfo.length > MAX_FRAME_LENGTH) {
    throw new Error(`Routing info too large: ${routingInfo.length} bytes`);
  }
  const header = Buffer.alloc(7 + routingInfo.length + NOISE_WA_HEADER.length);
  header.write("ED", 0, "latin1");
  header.writeUInt16BE(1, 2);
  header.writeUIntBE(routingInfo.length, 4, 3);
  header.set(routingInfo, 7);
  header.set(NOISE_WA_HEADER, 7 + routingInfo.length);
  return header;
};

export const encodeFrame = (
  data: Uint8Array,
  header: Uint8Array = Buffer.alloc(0),
) => {
  if (data.length > MAX_FRAME_LENGTH) {
    throw new Error(`Frame too large: ${data.length} bytes`);
  }
  const frame = Buffer.alloc(header.length + 3 + data.length);
  frame.set(header, 0);
  frame.writeUIntBE(data.length, header.length, 3);
  frame.set(data, header.length + 3);
  return frame;
};

export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Uint8Array) {
    this.buffer = this.buffer.length
      ? Buffer.concat([this.buffer, chunk])
      : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }

  next(): Buffer | undefined {
    if (this.buffer.length < 3) {
      return undefined;
    }
    const length = this.buffer.readUIntBE(0, 3);
    if (this.buffer.length < 3 + length) {
      return undefined;
    }
    const frame = this.buffer.subarray(3, 3 + length);
    this.buffer = this.buffer.subarray(3 + length);
    return frame;
  }

  rest() {
    return this.buffer;
  }
}

const NOISE_XX = Buffer.from("Noise_XX_25519_AESGCM_SHA256\0\0\0\0");
const WA_CERT_PUB_KEY = Buffer.from(
  "142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b",
  "hex",
);
const WA_CERT_ISSUER_SERIAL = 0;
const TAG_LENGTH = 16;

const counterIv = (counter: number) => {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(counter, 8);
  return iv;
};

/**
 * The transport after the handshake: frames, AES-256-GCM with a counter
 * nonce, and the binary node codec, all in JS. Crossing napi for every
 * stanza cost more than the work itself, so this replaced skid-signal's
 * `WireSocket`; it keeps the same `send`/`receive` shape.
 */
export class NoiseSocket {
  private readonly frames = new FrameReader();
  private readonly writeKey: KeyObject;
  private readonly readKey: KeyObject;
  private writeCounter = 0;
  private readCounter = 0;
  private broken = false;

  constructor(writeKey: Uint8Array, readKey: Uint8Array) {
    this.writeKey = createSecretKey(writeKey);
    this.readKey = createSecretKey(readKey);
  }

  send(node: BinaryNode): Buffer {
    this.check();
    const plaintext = encodeBinaryNodeInto(node);
    const length = plaintext.length + TAG_LENGTH;
    if (length > MAX_FRAME_LENGTH) {
      throw new Error(`Frame too large: ${length} bytes`);
    }
    const cipher = createCipheriv(
      "aes-256-gcm",
      this.writeKey,
      counterIv(this.writeCounter++),
    );
    const frame = Buffer.allocUnsafe(3 + length);
    frame.writeUIntBE(length, 0, 3);
    let pos = 3 + cipher.update(plaintext).copy(frame, 3);
    pos += cipher.final().copy(frame, pos);
    cipher.getAuthTag().copy(frame, pos);
    return frame;
  }

  /**
   * every node that `chunk` completes; an incomplete frame waits for the rest.
   * After a frame fails to decrypt or decode the counters no longer match the
   * server's, so it keeps failing until a new connection.
   */
  receive(chunk: Uint8Array): BinaryNode[] {
    this.check();
    this.frames.push(chunk);
    const nodes: BinaryNode[] = [];
    try {
      for (let frame = this.frames.next(); frame; frame = this.frames.next()) {
        nodes.push(decodeBinaryNode(this.open(frame)));
      }
    } catch (error) {
      this.broken = true;
      throw error;
    }
    return nodes;
  }

  get buffered() {
    return this.frames.rest().length;
  }

  private open(frame: Buffer) {
    if (frame.length < TAG_LENGTH) {
      throw new Error("Frame shorter than its tag");
    }
    const end = frame.length - TAG_LENGTH;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.readKey,
      counterIv(this.readCounter++),
    );
    decipher.setAuthTag(frame.subarray(end));
    const plaintext = decipher.update(frame.subarray(0, end));
    const last = decipher.final();
    return last.length ? Buffer.concat([plaintext, last]) : plaintext;
  }

  private check() {
    if (this.broken) {
      throw new Error(
        "Noise socket is broken after an earlier error; reconnect",
      );
    }
  }
}

/** the Noise XX handshake WhatsApp Web runs, with the server's certificate chain checked */
export class NoiseHandshake {
  private hash: Buffer = NOISE_XX;
  private salt: Buffer = NOISE_XX;
  private key: Buffer = NOISE_XX;
  private counter = 0;
  private readonly ephemeral = Curve.generateKeyPair();
  private finished = false;

  constructor(
    private readonly staticKey: KeyPair,
    private readonly payload: Uint8Array,
    prologue: Uint8Array = NOISE_WA_HEADER,
  ) {
    this.authenticate(prologue);
    this.authenticate(this.ephemeral.pubKey);
  }

  buildClientHello(): Buffer {
    return Buffer.from(
      HandshakeMessage.encode({
        clientHello: { ephemeral: this.ephemeral.pubKey },
      }).finish(),
    );
  }

  readServerHelloAndBuildClientFinish(serverHello: Uint8Array): Buffer {
    const hello = HandshakeMessage.decode(serverHello).serverHello;
    const { ephemeral, static: encryptedStatic, payload } = hello ?? {};
    if (!ephemeral || !encryptedStatic || !payload) {
      throw new Error("Server hello is missing required parts");
    }
    if (ephemeral.length !== 32) {
      throw new Error("Invalid server ephemeral key");
    }
    this.authenticate(ephemeral);
    this.mixKey(Curve.sharedKey(this.ephemeral.privKey, ephemeral));
    const serverStatic = this.decrypt(encryptedStatic);
    if (serverStatic.length !== 32) {
      throw new Error("Invalid server static key");
    }
    this.mixKey(Curve.sharedKey(this.ephemeral.privKey, serverStatic));
    verifyCertChain(this.decrypt(payload), serverStatic);

    const ourStatic = this.encrypt(this.staticKey.pubKey);
    this.mixKey(Curve.sharedKey(this.staticKey.privKey, ephemeral));
    const clientFinish = {
      static: ourStatic,
      payload: this.encrypt(this.payload),
    };
    this.finished = true;
    return Buffer.from(HandshakeMessage.encode({ clientFinish }).finish());
  }

  finishSocket(): NoiseSocket {
    if (!this.finished) {
      throw new Error("Handshake is not finished");
    }
    const keys = hkdf(Buffer.alloc(0), 64, { salt: this.salt });
    return new NoiseSocket(keys.subarray(0, 32), keys.subarray(32));
  }

  private authenticate(data: Uint8Array) {
    this.hash = sha256(Buffer.concat([this.hash, data]));
  }

  private mixKey(material: Uint8Array) {
    const keys = hkdf(material, 64, { salt: this.salt });
    this.salt = keys.subarray(0, 32);
    this.key = keys.subarray(32);
    this.counter = 0;
  }

  private encrypt(plaintext: Uint8Array) {
    const out = aesEncryptGCM(
      plaintext,
      this.key,
      counterIv(this.counter++),
      this.hash,
    );
    this.authenticate(out);
    return out;
  }

  private decrypt(ciphertext: Uint8Array) {
    const out = aesDecryptGCM(
      ciphertext,
      this.key,
      counterIv(this.counter++),
      this.hash,
    );
    this.authenticate(ciphertext);
    return out;
  }
}

const verifyCertChain = (cert: Uint8Array, serverStatic: Uint8Array) => {
  const { intermediate, leaf } = CertChain.decode(cert);
  if (!intermediate?.details || !leaf?.details) {
    throw new Error("Server certificate chain is incomplete");
  }
  const issuer = CertChain_NoiseCertificate_Details.decode(
    intermediate.details,
  );
  if ((issuer.issuerSerial ?? 0) !== WA_CERT_ISSUER_SERIAL) {
    throw new Error(
      `Unexpected certificate issuer serial ${issuer.issuerSerial}`,
    );
  }
  if (issuer.key?.length !== 32) {
    throw new Error("Invalid intermediate certificate key");
  }
  if (
    !Curve.verify(
      WA_CERT_PUB_KEY,
      intermediate.details,
      intermediate.signature ?? Buffer.alloc(0),
    )
  ) {
    throw new Error("Intermediate certificate signature is invalid");
  }
  const details = CertChain_NoiseCertificate_Details.decode(leaf.details);
  if (details.issuerSerial !== issuer.serial) {
    throw new Error("Leaf certificate was not issued by the intermediate");
  }
  if (!details.key || !Buffer.from(details.key).equals(serverStatic)) {
    throw new Error("Certificate key does not match the server's static key");
  }
  if (
    !Curve.verify(issuer.key, leaf.details, leaf.signature ?? Buffer.alloc(0))
  ) {
    throw new Error("Leaf certificate signature is invalid");
  }
};
