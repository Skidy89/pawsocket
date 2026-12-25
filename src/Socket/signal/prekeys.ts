import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  Curve,
  KEY_BUNDLE_TYPE,
  signedKeyPair,
  type KeyPair,
} from "../../crypto";
import {
  encodeBigEndian,
  getChild,
  KeyedMutex,
  S_WHATSAPP_NET,
} from "../../utils";
import { QueryError } from "../queries";
import type { Socket } from "../socket";

export const MIN_PREKEY_COUNT = 5;
export const INITIAL_PREKEY_COUNT = 812;
const MAX_PREKEY_ID = 0xffffff;
const UPLOAD_TIMEOUT_MS = 30_000;
const MAX_UPLOAD_RETRIES = 3;
/** up to this many, generating on the thread costs less than an async napi task */
const SYNC_KEY_PAIRS = 30;

const wrapPreKeyId = (id: number) => ((id - 1) % MAX_PREKEY_ID) + 1;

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
  private uploading: Promise<void> | undefined;
  private isToppingUp = false;
  /** a key was used since the server was last asked how many it has */
  private usedSinceCheck = false;
  /** only one task at a time may hand out keys the server doesn't have */
  private readonly locks = new KeyedMutex();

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
    if (count <= MIN_PREKEY_COUNT || !(await this.hasCurrent())) {
      await this.upload();
    }
  }

  private async hasCurrent() {
    const { nextPreKeyId } = this.sock.auth.creds;
    if (nextPreKeyId === undefined) {
      return true;
    }
    const currentId = nextPreKeyId === 1 ? MAX_PREKEY_ID : nextPreKeyId - 1;
    return (await this.get(currentId)) !== undefined;
  }

  async verifyDigest() {
    try {
      const result = await this.sock.query({
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "encrypt" },
        content: [{ tag: "digest", attrs: {} }],
      });
      if (getChild(result, "digest")) {
        return;
      }
    } catch (error) {
      if (!(error instanceof QueryError) || error.code !== 404) {
        throw error;
      }
    }
    await this.upload();
  }

  async rotateSignedPreKey() {
    const { signedIdentityKey, signedPreKey } = this.sock.auth.creds;
    const next = signedKeyPair(
      signedIdentityKey,
      wrapPreKeyId(signedPreKey.keyId + 1),
    );
    await this.sock.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "encrypt" },
      content: [
        { tag: "rotate", attrs: {}, content: [xmppSignedPreKey(next)] },
      ],
    });
    await this.sock.updateCreds({ signedPreKey: next });
  }

  async upload(count = INITIAL_PREKEY_COUNT): Promise<void> {
    this.uploading ??= this.locks
      .run("unuploaded", async () => this.uploadBatch(count))
      .finally(() => {
        this.uploading = undefined;
      });
    return this.uploading;
  }

  /** a key to give to one contact directly, so it must never be uploaded */
  async takeOne(): Promise<[id: number, keyPair: KeyPair]> {
    return this.locks.run("unuploaded", async () => {
      // one spare: `hasCurrent` takes a used up latest key for a lost store
      const { preKeys, nextId } = await this.takeUnuploaded(1, 1);
      const [preKey] = preKeys;
      if (!preKey) {
        throw new Error("No pre-key available");
      }
      await this.sock.updateCreds({ firstUnuploadedPreKeyId: nextId });
      return preKey;
    });
  }

  private async uploadBatch(count: number) {
    const { creds } = this.sock.auth;
    const { preKeys, nextId } = await this.takeUnuploaded(count);
    await this.send(
      {
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "encrypt" },
        content: [
          {
            tag: "registration",
            attrs: {},
            content: encodeBigEndian(creds.registrationId),
          },
          { tag: "type", attrs: {}, content: KEY_BUNDLE_TYPE },
          {
            tag: "identity",
            attrs: {},
            content: creds.signedIdentityKey.pubKey,
          },
          {
            tag: "list",
            attrs: {},
            content: preKeys.map(([id, keyPair]) => xmppPreKey(id, keyPair)),
          },
          xmppSignedPreKey(creds.signedPreKey),
        ],
      },
      Date.now() + UPLOAD_TIMEOUT_MS,
      0,
    );
    await this.sock.updateCreds({ firstUnuploadedPreKeyId: nextId });
    this.sock.logger?.log("[PREKEYS] uploaded", preKeys.length);
  }

  private isOpen() {
    return this.sock.state === "open";
  }

  private async send(
    stanza: BinaryNode,
    deadline: number,
    retries: number,
  ): Promise<void> {
    try {
      await this.sock.query(stanza, Math.max(deadline - Date.now(), 1));
    } catch (error) {
      const delay = 1000 * 2 ** retries;
      const canRetry =
        retries < MAX_UPLOAD_RETRIES && Date.now() + delay < deadline;
      if (!canRetry || !this.isOpen()) {
        throw error;
      }
      this.sock.logger?.warn("[PREKEYS] retrying in", delay, String(error));
      await Bun.sleep(delay);
      if (!this.isOpen()) {
        throw error;
      }
      await this.send(stanza, deadline, retries + 1);
    }
  }

  private async takeUnuploaded(count: number, spare = 0) {
    const { creds } = this.sock.auth;
    const nextId = creds.nextPreKeyId ?? 1;
    const firstId = wrapPreKeyId(creds.firstUnuploadedPreKeyId ?? 1);
    const pending = (nextId - firstId + MAX_PREKEY_ID) % MAX_PREKEY_ID;
    if (pending < count + spare) {
      await this.generate(count + spare - pending);
    }

    const ids = Array.from({ length: count }, (_, index) =>
      wrapPreKeyId(firstId + index),
    );
    const stored = await this.sock.auth.keys.get("pre-key", ids.map(String));
    const preKeys: [id: number, keyPair: KeyPair][] = [];
    for (const id of ids) {
      const keyPair = stored.get(String(id));
      if (keyPair) {
        preKeys.push([id, keyPair]);
      }
    }
    return { preKeys, nextId: wrapPreKeyId(firstId + count) };
  }

  private async generate(count: number) {
    const start = this.sock.auth.creds.nextPreKeyId ?? 1;
    const preKeys = new Map<string, KeyPair>();
    let index = 0;
    const keyPairs =
      count <= SYNC_KEY_PAIRS
        ? Curve.generateKeyPairs(count)
        : await Curve.generateKeyPairsAsync(count);
    for (const keyPair of keyPairs) {
      preKeys.set(String(wrapPreKeyId(start + index)), keyPair);
      index++;
    }
    await this.sock.auth.keys.set({ "pre-key": Object.fromEntries(preKeys) });
    await this.sock.updateCreds({ nextPreKeyId: wrapPreKeyId(start + count) });
  }

  async get(id: number): Promise<KeyPair | undefined> {
    const found = await this.sock.auth.keys.get("pre-key", [String(id)]);
    return found.get(String(id));
  }

  async consume(id: number) {
    await this.sock.auth.keys.set({ "pre-key": { [String(id)]: null } });
    this.usedSinceCheck = true;
    if (!this.isToppingUp) {
      this.topUp().catch((error: unknown) =>
        this.sock.logger?.warn("[PREKEYS] top-up failed", String(error)),
      );
    }
  }

  /** when many keys are used at once, the server isn't asked again for each */
  private async topUp() {
    this.isToppingUp = true;
    try {
      while (this.usedSinceCheck) {
        this.usedSinceCheck = false;
        await this.uploadIfRequired();
      }
    } finally {
      this.isToppingUp = false;
    }
  }
}
