import {
  parsePrekeyMessage,
  sessionDecryptPrekeyAsync,
  sessionDecryptWhisperBatchAsync,
  type KeyPairIn,
} from "@skidy89/signal-protocol";
import { generateSignalPubKey, type KeyPair } from "../../crypto";
import { isLidJid, jidDecode, KeyedMutex } from "../../utils";
import type { Socket } from "../socket";

/** `msg` continues a session; `pkmsg` starts one and carries the pre-key it used */
export type SignalMessageType = "msg" | "pkmsg" | "skmsg" | "";

/** the address a device's session is stored under: `user.device`, `user_1.device` for a LID */
export const signalAddress = (jid: string) => {
  const decoded = jidDecode(jid);
  if (!decoded) throw new Error(`Invalid JID "${jid}"`);
  return `${decoded.user}${isLidJid(jid) ? "_1" : ""}.${decoded.device}`;
};

/** our key pair with the 0x05-prefixed public key the native Signal code expects */
const toSignalKeyPair = ({ pubKey, privKey }: KeyPair): KeyPairIn => ({
  pubKey: Buffer.from(generateSignalPubKey(pubKey)),
  privKey: Buffer.from(privKey),
});

/**
 * One-to-one Signal sessions, one per device. Records live in the key store
 * under `session`; every change to a device's record goes through a lock for
 * that device, so concurrent messages can't overwrite each other's ratchet.
 */
export class SignalSessions {
  private readonly locks = new KeyedMutex();

  constructor(private readonly sock: Socket) {}

  private get ourIdentity() {
    return toSignalKeyPair(this.sock.auth.creds.signedIdentityKey);
  }

  private async loadRecord(address: string) {
    const record = (await this.sock.auth.keys.get("session", [address]))[
      address
    ];
    return record ? Buffer.from(record) : null;
  }

  private saveRecord(address: string, record: Uint8Array) {
    return this.sock.auth.keys.set({ session: { [address]: record } });
  }

  async delete(jids: readonly string[]) {
    const addresses = [...new Set(jids.map(signalAddress))];
    await Promise.all(
      addresses.map((address) =>
        this.locks.run(address, () =>
          this.sock.auth.keys.set({ session: { [address]: null } }),
        ),
      ),
    );
  }

  /** decrypts one message from a device; a `pkmsg` also consumes the pre-key it names */
  async decrypt(jid: string, type: SignalMessageType, ciphertext: Uint8Array) {
    const address = signalAddress(jid);
    const message = Buffer.from(ciphertext);
    return this.locks.run(address, async () => {
      const record = await this.loadRecord(address);

      if (type === "msg") {
        if (!record) throw new Error(`No Signal session with ${jid}`);
        const [batch] = await sessionDecryptWhisperBatchAsync(
          [{ record, msgs: [message] }],
          this.ourIdentity.pubKey,
        );
        const result = batch?.results[0];
        if (!result?.plaintext || !batch?.newRecord) {
          throw new Error(
            `Decrypting msg from ${jid} failed: ${result?.error}`,
          );
        }
        await this.saveRecord(address, batch.newRecord);
        return result.plaintext;
      }

      const { creds } = this.sock.auth;
      const { preKeyId, signedPreKeyId } = parsePrekeyMessage(message);
      if (signedPreKeyId !== creds.signedPreKey.keyId) {
        throw new Error(
          `pkmsg from ${jid} names unknown signed pre-key ${signedPreKeyId}`,
        );
      }
      const preKey =
        preKeyId === undefined
          ? undefined
          : await this.sock.prekeys.get(preKeyId);

      if (preKeyId !== undefined && !preKey && !record) {
        throw new Error(`pkmsg from ${jid} names missing pre-key ${preKeyId}`);
      }
      const result = await sessionDecryptPrekeyAsync(
        record,
        this.ourIdentity,
        toSignalKeyPair(creds.signedPreKey.keyPair),
        preKey ? toSignalKeyPair(preKey) : null,
        message,
      );
      await this.saveRecord(address, result.newRecord);
      if (result.usedPreKeyId !== undefined) {
        await this.sock.prekeys.consume(result.usedPreKeyId);
      }
      return result.plaintext;
    });
  }
}
