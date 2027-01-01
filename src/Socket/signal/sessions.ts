import {
  sessionDecryptPrekey,
  sessionProcessPrekeyBundle,
  sessionProcessPrekeyBundleAsync,
  type DecryptBatchIn,
  type EncryptItemIn,
  type KeyPairIn,
  type PreKeyBundleIn,
} from "@skidy89/signal-protocol";
import { PreKeySignalMessage } from "../../../WAProto";
import { generateSignalPubKey, type KeyPair } from "../../crypto";
import { asBuffer, jidDecode, jidEncode, toError } from "../../utils";
import {
  identityFingerprint,
  UNKNOWN_IDENTITY,
} from "../messages/sender-key-rotation";
import { QueryError } from "../queries";
import type { Socket } from "../socket";
import {
  resolveAddress,
  resolveAddresses,
  signalAddress,
  type DeviceAddress,
} from "./address";
import { decryptBatch, decryptSingle, type BatchResult } from "./batch";
import { fetchKeyBundles } from "./bundles";
import {
  DecryptError,
  DeletedDeviceError,
  RetryReason,
  toDecryptError,
} from "./errors";
import { decryptWhisper, encryptSessions } from "./native";
import {
  hasOpenSession,
  readSessionInfo,
  SignalRecords,
  type RecordUpdate,
  type SessionInfo,
} from "./records";

/** `msg` continues a session; `pkmsg` starts one and carries the pre-key it used */
export type SignalMessageType = "msg" | "pkmsg" | "plaintext";

export interface EncryptedMessage {
  type: SignalMessageType;
  ciphertext: Buffer;
}

export interface Plaintext {
  jid: string;
  /** already padded */
  plaintext: Uint8Array;
}

export interface BatchMessage {
  jid: string;
  ciphertext: Uint8Array;
}

const PREKEY_MESSAGE_TYPE = 3;
const SIGNAL_VERSION = 3;
const NOT_ACCEPTABLE = 406;
/** the store can't list a user's sessions, so these device ids are looked up */
const MAX_DEVICES = 100;

const UNCHANGED: RecordUpdate<undefined> = {
  record: undefined,
  result: undefined,
};

interface Decrypted {
  plaintext: Buffer;
  usedPreKeyId: number | undefined;
  identityKey: Uint8Array | undefined;
}

/**
 * The pre-key ids of a pkmsg, read here instead of with `parsePrekeyMessage`:
 * the decrypt call parses the message again anyway, so this saves a napi call
 * for what a protobuf read gives. Same checks and errors as skid-signal.
 */
export const readPreKeyIds = (message: Buffer) => {
  const version = message[0];
  if (version === undefined) {
    throw new Error("Message too short");
  }
  if ((version & 0x0f) > SIGNAL_VERSION || version >> 4 < SIGNAL_VERSION) {
    throw new Error("Incompatible version number on WhisperMessage");
  }
  const { preKeyId, signedPreKeyId, baseKey, identityKey } =
    PreKeySignalMessage.decode(message.subarray(1));
  if (signedPreKeyId === undefined) {
    throw missingField("signedPreKeyId");
  }
  if (!baseKey) {
    throw missingField("baseKey");
  }
  if (!identityKey) {
    throw missingField("identityKey");
  }
  return { preKeyId, signedPreKeyId, identityKey };
};

const missingField = (what: string) =>
  new Error(`Malformed PreKeyWhisperMessage: missing ${what}`);

const signalKeyPairs = new WeakMap<KeyPair, KeyPairIn>();

/** our key pair with the 0x05-prefixed public key the native Signal code expects */
const toSignalKeyPair = (keyPair: KeyPair): KeyPairIn => {
  const known = signalKeyPairs.get(keyPair);
  if (known) {
    return known;
  }
  const converted: KeyPairIn = {
    pubKey: Buffer.from(generateSignalPubKey(keyPair.pubKey)),
    privKey: Buffer.from(keyPair.privKey),
  };
  signalKeyPairs.set(keyPair, converted);
  return converted;
};

/** splits items into groups in which no two have the same record, keeping their order */
const toRounds = <T extends { address: DeviceAddress }>(
  items: readonly T[],
) => {
  const rounds: T[][] = [];
  let left = items;
  while (left.length) {
    const seen = new Set<string>();
    const round: T[] = [];
    const repeated: T[] = [];
    for (const item of left) {
      const { current } = item.address;
      (seen.has(current) ? repeated : round).push(item);
      seen.add(current);
    }
    rounds.push(round);
    left = repeated;
  }
  return rounds;
};

/**
 * The server refuses the whole query without saying for which device, so as in
 * WhatsApp Web it only means they are gone if no primary device was asked for.
 */
const areDeleted = (error: unknown, jids: readonly string[]) =>
  error instanceof QueryError &&
  error.code === NOT_ACCEPTABLE &&
  jids.every((jid) => !!jidDecode(jid)?.device);

export class SignalSessions {
  private readonly records: SignalRecords;

  constructor(private readonly sock: Socket) {
    this.records = new SignalRecords(sock.auth.keys, "session");
  }

  async info(jid: string): Promise<SessionInfo | undefined> {
    const record = await this.records.get(
      await resolveAddress(jid, this.sock.lidMapping),
    );

    return record && hasOpenSession(record)
      ? readSessionInfo(record)
      : undefined;
  }

  async delete(jids: readonly string[]) {
    await Promise.all(
      jids.map(async (jid) =>
        this.records.delete(await resolveAddress(jid, this.sock.lidMapping)),
      ),
    );
  }

  /** deletes the sessions with every device of a user, under their number and their LID */
  async deleteUser(jid: string) {
    const alternate = await this.sock.lidMapping.getAlternate(jid);
    const byAddress = new Map<string, string>();
    for (const address of alternate ? [jid, alternate] : [jid]) {
      const { user, server } = jidDecode(address) ?? {};
      if (!user || !server) {
        continue;
      }
      for (let device = 0; device < MAX_DEVICES; device++) {
        const deviceJid = jidEncode(user, server, device);
        byAddress.set(signalAddress(deviceJid), deviceJid);
      }
    }
    const stored = await this.sock.auth.keys.get("session", [
      ...byAddress.keys(),
    ]);
    const found: string[] = [];
    for (const address of stored.keys()) {
      const deviceJid = byAddress.get(address);
      if (deviceJid) {
        found.push(deviceJid);
      }
    }
    await this.delete(found);
  }

  /** starts a new session even if one is open, with the given keys or else with those the server has */
  async renew(jid: string, bundle?: PreKeyBundleIn) {
    const keys = bundle ?? (await fetchKeyBundles(this.sock, [jid])).get(jid);
    if (!keys) {
      throw new Error(`No keys for ${jid}`);
    }
    if (keys instanceof Error) {
      throw keys;
    }
    await this.replace(jid, keys);
  }

  /** starts the sessions that are missing; resolves with the devices that couldn't get one */
  async ensure(jids: readonly string[]): Promise<Map<string, Error>> {
    const failed = new Map<string, Error>();
    const missing = await this.withoutSession(jids);
    if (!missing.length) {
      return failed;
    }
    let bundles: Map<string, PreKeyBundleIn | Error>;
    try {
      bundles = await fetchKeyBundles(this.sock, missing);
    } catch (error) {
      if (!areDeleted(error, missing)) {
        throw error;
      }
      for (const jid of missing) {
        failed.set(jid, new DeletedDeviceError(jid));
      }
      return failed;
    }
    const usable: { jid: string; bundle: PreKeyBundleIn }[] = [];
    for (const [jid, bundle] of bundles) {
      if (bundle instanceof Error) {
        failed.set(jid, bundle);
      } else {
        usable.push({ jid, bundle });
      }
    }
    try {
      for (const [jid, error] of await this.startMissing(usable)) {
        failed.set(jid, error);
      }
    } catch (error) {
      for (const { jid } of usable) {
        failed.set(jid, toError(error));
      }
    }
    return failed;
  }

  async encrypt(jid: string, plaintext: Uint8Array): Promise<EncryptedMessage> {
    const [encrypted] = await this.encryptMany([{ jid, plaintext }]);
    if (!encrypted || encrypted instanceof Error) {
      throw encrypted ?? new Error(`Cannot encrypt for ${jid}: no result`);
    }
    return encrypted;
  }

  /**
   * Encrypts for many devices, with one native call and one write for all.
   * Results are in the order of `items`: an `Error` for a device that failed,
   * which doesn't stop the others. Rejects when the sessions can't be saved.
   */
  async encryptMany(
    items: readonly Plaintext[],
  ): Promise<(EncryptedMessage | Error)[]> {
    const addresses = await resolveAddresses(
      items.map(({ jid }) => jid),
      this.sock.lidMapping,
    );
    const results = new Map<number, EncryptedMessage | Error>();
    const entries: {
      address: DeviceAddress;
      item: Plaintext;
      index: number;
    }[] = [];
    for (const [index, item] of items.entries()) {
      const address = addresses[index];
      if (address) {
        entries.push({ address, item, index });
      }
    }
    for (const round of toRounds(entries)) {
      // a second message for the same session needs the record the first one left
      const encrypted = await this.records.updateMany(
        round.map(({ address }) => address),
        async (records) =>
          this.encryptNative(
            round.map(({ item }) => item),
            records,
          ),
      );
      for (const [position, { index }] of round.entries()) {
        const result = encrypted[position];
        if (result) {
          results.set(index, result);
        }
      }
    }
    return items.map(
      (_, index) => results.get(index) ?? new Error("No result"),
    );
  }

  private async encryptNative(
    items: readonly Plaintext[],
    records: readonly (Buffer | null)[],
  ): Promise<RecordUpdate<EncryptedMessage | Error>[]> {
    const { signedIdentityKey, registrationId } = this.sock.auth.creds;
    const inputs: EncryptItemIn[] = [];
    for (const [index, { plaintext }] of items.entries()) {
      const record = records[index];
      if (record) {
        inputs.push({ record, plaintext: asBuffer(plaintext) });
      }
    }
    const outputs = inputs.length
      ? await encryptSessions(
          inputs,
          toSignalKeyPair(signedIdentityKey).pubKey,
          registrationId,
        )
      : [];
    let next = 0;
    return items.map(({ jid }, index) => {
      const output = records[index] ? outputs[next++] : undefined;
      if (!output?.body || !output.newRecord) {
        const reason = records[index]
          ? (output?.error ?? "no result")
          : "no session";
        return {
          record: undefined,
          result: new Error(`Cannot encrypt for ${jid}: ${reason}`),
        };
      }
      return {
        record: output.newRecord,
        result: {
          type: output.msgType === PREKEY_MESSAGE_TYPE ? "pkmsg" : "msg",
          ciphertext: output.body,
        },
      };
    });
  }

  async decryptBatch(
    messages: readonly BatchMessage[],
  ): Promise<BatchResult[]> {
    return decryptBatch(
      this.records,
      this.decryptNative,
      messages.map(({ jid, ciphertext }) => ({
        jid,
        ciphertext,
        context: `msg from ${jid}`,
      })),
      async ({ jid }) => resolveAddress(jid, this.sock.lidMapping),
    );
  }

  async decrypt(jid: string, type: SignalMessageType, ciphertext: Uint8Array) {
    const context = `${type} from ${jid}`;
    const message = asBuffer(ciphertext);
    const { plaintext, usedPreKeyId, identityKey } = await this.records.update(
      await resolveAddress(jid, this.sock.lidMapping),
      async (record) =>
        type === "msg"
          ? this.decryptWhisper(record, message, context)
          : this.decryptPreKey(record, message, context),
    );
    if (usedPreKeyId !== undefined) {
      await this.sock.prekeys.consume(usedPreKeyId);
    }
    if (identityKey) {
      await this.noteIdentity(jid, identityKey);
    }
    return plaintext;
  }

  async identities(jids: readonly string[]): Promise<Map<string, string>> {
    const addresses = await resolveAddresses(jids, this.sock.lidMapping);
    const records = await this.records.getMany(addresses);
    const out = new Map<string, string>();
    for (const [index, jid] of jids.entries()) {
      const record = records[index];
      const identity =
        record && hasOpenSession(record)
          ? readSessionInfo(record)?.remoteIdentity
          : undefined;
      out.set(jid, identity ? identityFingerprint(identity) : UNKNOWN_IDENTITY);
    }
    return out;
  }

  private async noteIdentity(jid: string, identityKey: Uint8Array) {
    try {
      const alternate = await this.sock.lidMapping.getAlternate(jid);
      await this.sock.sending.keyHolders.seeIdentity(
        alternate ? [jid, alternate] : [jid],
        identityKey,
      );
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  private get ourIdentity() {
    return toSignalKeyPair(this.sock.auth.creds.signedIdentityKey);
  }

  private async withoutSession(jids: readonly string[]) {
    const byAddress = new Map<
      string,
      { jid: string; address: DeviceAddress }
    >();
    const addresses = await resolveAddresses(jids, this.sock.lidMapping);
    for (let index = 0; index < addresses.length; index++) {
      const address = addresses[index];
      const jid = jids[index];
      if (address && jid !== undefined && !byAddress.has(address.current)) {
        byAddress.set(address.current, { jid, address });
      }
    }
    const devices = [...byAddress.values()];
    const records = await this.records.getMany(
      devices.map(({ address }) => address),
    );
    return devices.flatMap(({ jid }, index) => {
      const record = records[index];
      return record && hasOpenSession(record) ? [] : [jid];
    });
  }

  /** starts a session with each device that has none by now; resolves with those that failed */
  private async startMissing(
    items: readonly { jid: string; bundle: PreKeyBundleIn }[],
  ): Promise<Map<string, Error>> {
    const failed = new Map<string, Error>();
    if (!items.length) {
      return failed;
    }
    const addresses = await resolveAddresses(
      items.map(({ jid }) => jid),
      this.sock.lidMapping,
    );
    // one session is cheaper to start here than to send to the thread pool
    const process =
      items.length === 1
        ? async (record: Buffer | null | undefined, bundle: PreKeyBundleIn) =>
            sessionProcessPrekeyBundle(record, this.ourIdentity, bundle)
        : async (record: Buffer | null | undefined, bundle: PreKeyBundleIn) =>
            sessionProcessPrekeyBundleAsync(record, this.ourIdentity, bundle);
    const start = async (
      record: Buffer | null | undefined,
      { jid, bundle }: { jid: string; bundle: PreKeyBundleIn },
    ): Promise<RecordUpdate<undefined>> => {
      if (record && hasOpenSession(record)) {
        return UNCHANGED;
      }
      try {
        return {
          record: await process(record, bundle),
          result: undefined,
        };
      } catch (error) {
        failed.set(jid, toError(error));
        return UNCHANGED;
      }
    };
    const entries: {
      address: DeviceAddress;
      item: { jid: string; bundle: PreKeyBundleIn };
    }[] = [];
    for (const [index, item] of items.entries()) {
      const address = addresses[index];
      if (address) {
        entries.push({ address, item });
      }
    }
    const started: { jid: string; bundle: PreKeyBundleIn }[] = [];
    for (const round of toRounds(entries)) {
      await this.records.updateMany(
        round.map(({ address }) => address),
        async (records) =>
          Promise.all(
            round.map(async ({ item }, index) => {
              const update = await start(records[index], item);
              if (update.record) {
                started.push(item);
              }
              return update;
            }),
          ),
      );
    }
    for (const { jid, bundle } of started) {
      await this.noteIdentity(jid, bundle.identityKey);
    }
    return failed;
  }

  /** starts a session in place of the one there may be */
  private async replace(jid: string, bundle: PreKeyBundleIn) {
    await this.records.update(
      await resolveAddress(jid, this.sock.lidMapping),
      async (record) => ({
        record: sessionProcessPrekeyBundle(record, this.ourIdentity, bundle),
        result: undefined,
      }),
    );
    await this.noteIdentity(jid, bundle.identityKey);
  }

  private readonly decryptNative = async (sessions: DecryptBatchIn[]) =>
    decryptWhisper(sessions, this.ourIdentity.pubKey);

  private async decryptWhisper(
    record: Buffer | null,
    ciphertext: Buffer,
    context: string,
  ): Promise<RecordUpdate<Decrypted>> {
    const { record: newRecord, result } = await decryptSingle(
      this.decryptNative,
      record,
      { context, ciphertext },
    );
    return {
      record: newRecord,
      result: {
        plaintext: result,
        usedPreKeyId: undefined,
        identityKey: undefined,
      },
    };
  }

  private async decryptPreKey(
    record: Buffer | null,
    message: Buffer,
    context: string,
  ): Promise<RecordUpdate<Decrypted>> {
    const { signedPreKey } = this.sock.auth.creds;
    const { preKeyId, signedPreKeyId, identityKey } = this.parsePreKey(
      message,
      context,
    );
    if (signedPreKeyId !== signedPreKey.keyId) {
      throw new DecryptError(
        `${context}: unknown signed pre-key ${signedPreKeyId}`,
        RetryReason.InvalidKeyId,
      );
    }
    const preKey =
      preKeyId === undefined
        ? undefined
        : await this.sock.prekeys.get(preKeyId);
    if (preKeyId !== undefined && !preKey && !record) {
      throw new DecryptError(
        `${context}: missing pre-key ${preKeyId}`,
        RetryReason.InvalidKeyId,
      );
    }
    // arrives alone and is a few hundred microseconds of work: the thread
    // pool round trip would only add to it
    let decrypted: ReturnType<typeof sessionDecryptPrekey>;
    try {
      decrypted = sessionDecryptPrekey(
        record,
        this.ourIdentity,
        toSignalKeyPair(signedPreKey.keyPair),
        preKey ? toSignalKeyPair(preKey) : null,
        message,
      );
    } catch (error) {
      throw toDecryptError(toError(error).message, context);
    }
    return {
      record: decrypted.newRecord,
      result: {
        plaintext: decrypted.plaintext,
        usedPreKeyId: decrypted.usedPreKeyId,
        identityKey,
      },
    };
  }

  private parsePreKey(message: Buffer, context: string) {
    try {
      return readPreKeyIds(message);
    } catch (error) {
      throw new DecryptError(
        `${context}: ${toError(error).message}`,
        RetryReason.InvalidMessage,
      );
    }
  }
}
