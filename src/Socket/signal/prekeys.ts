import type { BinaryNode } from "@skidy89/signal-protocol";
import { Curve, KEY_BUNDLE_TYPE, type KeyPair } from "../../crypto";
import { encodeBigEndian, getChild, S_WHATSAPP_NET } from "../../utils";
import { QueryError, type Socket } from "../socket";

/** upload more one-time pre-keys once the server holds this many or fewer */
export const MIN_PREKEY_COUNT = 5;
/** how many one-time pre-keys one upload sends */
export const PREKEY_UPLOAD_COUNT = 30;
/** pre-key ids are 3 bytes on the wire */
const MAX_PREKEY_ID = 0xffffff;

export const xmppPreKey = (id: number, keyPair: KeyPair): BinaryNode => ({
  tag: "key",
  attrs: {},
  content: [
    { tag: "id", attrs: {}, content: encodeBigEndian(id, 3) },
    { tag: "value", attrs: {}, content: keyPair.pubKey },
  ],
});

export const xmppSignedPreKey = (
  signedPreKey: { keyPair: KeyPair; signature: Uint8Array; keyId: number },
  tag = "skey",
): BinaryNode => ({
  tag,
  attrs: {},
  content: [
    { tag: "id", attrs: {}, content: encodeBigEndian(signedPreKey.keyId, 3) },
    { tag: "value", attrs: {}, content: signedPreKey.keyPair.pubKey },
    { tag: "signature", attrs: {}, content: signedPreKey.signature },
  ],
});

/**
 * Our one-time pre-keys: the server hands one out to each contact that starts
 * a Signal session with us, so it has to be kept stocked. Each key is used
 * once; {@link PreKeys.consume} deletes it after a `pkmsg` used it.
 */
export class PreKeys {
  constructor(private readonly sock: Socket) {}

  async getServerCount(): Promise<number> {
    const result = await this.sock.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "encrypt" },
      content: [{ tag: "count", attrs: {} }],
    });
    return Number(getChild(result, "count")?.attrs["value"] ?? 0);
  }

  async uploadIfRequired() {
    const count = await this.getServerCount();
    this.sock.logger?.log("[PREKEYS] server holds", count);
    if (count <= MIN_PREKEY_COUNT) await this.upload(PREKEY_UPLOAD_COUNT);
  }

  async verifyDigest() {
    try {
      await this.sock.query({
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "encrypt" },
        content: [{ tag: "digest", attrs: {} }],
      });
    } catch (error) {
      if (!(error instanceof QueryError) || error.code !== 404) throw error;
      await this.upload();
    }
  }

  async upload(count = PREKEY_UPLOAD_COUNT) {
    const { creds } = this.sock.auth;
    const preKeys = await this.generate(count);

    await this.sock.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "encrypt" },
      content: [
        {
          tag: "registration",
          attrs: {},
          content: encodeBigEndian(creds.registrationId),
        },
        { tag: "type", attrs: {}, content: KEY_BUNDLE_TYPE },
        { tag: "identity", attrs: {}, content: creds.signedIdentityKey.pubKey },
        {
          tag: "list",
          attrs: {},
          content: preKeys.map(([id, keyPair]) => xmppPreKey(id, keyPair)),
        },
        xmppSignedPreKey(creds.signedPreKey),
      ],
    });

    const lastId = preKeys.at(-1)?.[0];
    if (lastId !== undefined) {
      await this.sock.updateCreds({ firstUnuploadedPreKeyId: lastId + 1 });
    }
    this.sock.logger?.log("[PREKEYS] uploaded", preKeys.length);
  }

  async generate(count: number): Promise<[id: number, keyPair: KeyPair][]> {
    const start = this.sock.auth.creds.nextPreKeyId ?? 1;
    const preKeys = Curve.generateKeyPairs(count).map(
      (keyPair, index): [number, KeyPair] => [
        ((start + index - 1) % MAX_PREKEY_ID) + 1,
        keyPair,
      ],
    );
    await this.sock.auth.keys.set({
      "pre-key": Object.fromEntries(
        preKeys.map(([id, keyPair]) => [String(id), keyPair]),
      ),
    });
    await this.sock.updateCreds({
      nextPreKeyId: ((start + count - 1) % MAX_PREKEY_ID) + 1,
    });
    return preKeys;
  }

  async get(id: number): Promise<KeyPair | undefined> {
    const found = await this.sock.auth.keys.get("pre-key", [String(id)]);
    return found[String(id)];
  }

  async consume(id: number) {
    await this.sock.auth.keys.set({ "pre-key": { [String(id)]: null } });
    this.uploadIfRequired().catch((error) =>
      this.sock.logger?.warn("[PREKEYS] top-up failed", String(error)),
    );
  }
}
