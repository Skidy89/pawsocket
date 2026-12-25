import { CryptoHasher } from "bun";
import { timingSafeEqual } from "node:crypto";
import { appStateExpandKeys, appStateLthash } from "@skidy89/signal-protocol";
import { aesDecrypt, aesEncrypt, hmacSign } from "../../crypto";
import * as proto from "../../../WAProto";
import { AppStateError } from "./errors";

const MAC_LENGTH = 32;
const IV_LENGTH = 16;
export const EMPTY_HASH = Buffer.alloc(128);

export type Operation =
  | proto.SyncdMutation_SyncdOperation.SET
  | proto.SyncdMutation_SyncdOperation.REMOVE;

/** what one app state key is expanded to */
export interface AppStateKey {
  /** as hex */
  id: string;
  index: Buffer;
  valueEncryption: Buffer;
  valueMac: Buffer;
  snapshotMac: Buffer;
  patchMac: Buffer;
}

export interface Mutation {
  operation: Operation;
  /** the action's name and what it is about, e.g. `["mute", "1@lid"]` */
  index: readonly string[];
  value: proto.SyncActionValue;
  actionVersion: number;
}

export interface EncryptedMutation extends Mutation {
  keyId: string;
  /** base64 */
  indexMac: string;
  valueMac: Buffer;
  blob: Buffer;
}

export const expandKey = (id: string, keyData: Buffer): AppStateKey => {
  const { index, valueEncryption, valueMac, snapshotMac, patchMac } =
    appStateExpandKeys(keyData);
  return { id, index, valueEncryption, valueMac, snapshotMac, patchMac };
};

export const isSameMac = (a: Uint8Array | undefined, b: Uint8Array) =>
  a?.length === b.length && timingSafeEqual(a, b);

const encodeVersion = (version: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(version));
  return bytes;
};

export const snapshotMacOf = (
  key: AppStateKey,
  hash: Buffer,
  version: number,
  collection: string,
) =>
  Buffer.from(
    hmacSign(
      Buffer.concat([hash, encodeVersion(version), Buffer.from(collection)]),
      key.snapshotMac,
    ),
  );

export const patchMacOf = (
  key: AppStateKey,
  snapshotMac: Uint8Array,
  valueMacs: readonly Uint8Array[],
  version: number,
  collection: string,
) =>
  Buffer.from(
    hmacSign(
      Buffer.concat([
        snapshotMac,
        ...valueMacs,
        encodeVersion(version),
        Buffer.from(collection),
      ]),
      key.patchMac,
    ),
  );

export const updateHash = (
  hash: Buffer,
  removed: Buffer[],
  added: Buffer[],
): Buffer => appStateLthash(hash, removed, added);

// two MACs per mutation: HMAC in JS beats a napi call for inputs this small
const appStateIndexMac = (index: Uint8Array, key: Buffer) =>
  new CryptoHasher("sha256", key).update(index).digest();

const appStateContentMac = (
  operation: Operation,
  data: Uint8Array,
  keyId: Uint8Array,
  key: Buffer,
) => {
  const keyIdLength = Buffer.alloc(8);
  keyIdLength.writeUInt8((keyId.length + 1) & 0xff, 7);
  return new CryptoHasher("sha512", key)
    .update(Buffer.of(operation + 1))
    .update(keyId)
    .update(data)
    .update(keyIdLength)
    .digest()
    .subarray(0, MAC_LENGTH);
};

export const indexMacOf = (key: AppStateKey, index: readonly string[]) =>
  appStateIndexMac(Buffer.from(JSON.stringify(index)), key.index).toString(
    "base64",
  );

export const encryptMutation = (
  key: AppStateKey,
  { operation, index, value, actionVersion }: Mutation,
): EncryptedMutation => {
  const data = proto.SyncActionData.encode({
    index: Buffer.from(JSON.stringify(index)),
    value,
    padding: Buffer.alloc(0),
    version: actionVersion,
  }).finish();
  const content = Buffer.from(
    aesEncrypt(Buffer.from(data), key.valueEncryption),
  );
  const valueMac = appStateContentMac(
    operation,
    content,
    Buffer.from(key.id, "hex"),
    key.valueMac,
  );
  return {
    operation,
    index,
    value,
    actionVersion,
    keyId: key.id,
    indexMac: indexMacOf(key, index),
    valueMac,
    blob: Buffer.concat([content, valueMac]),
  };
};

/** an index we can't read still counts for the hash, so it doesn't fail */
const parseIndex = (index: Buffer): string[] => {
  try {
    const parsed: unknown = JSON.parse(index.toString("utf-8"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

/** checks both MACs, so the result is what one of our devices wrote */
export const decryptMutation = (
  key: AppStateKey,
  operation: Operation,
  record: proto.SyncdRecord | undefined,
): EncryptedMutation => {
  const blob = record?.value?.blob;
  const indexMac = record?.index?.blob;
  if (!blob || blob.length <= IV_LENGTH + MAC_LENGTH || !indexMac) {
    throw new AppStateError("App state record is incomplete");
  }
  const content = blob.subarray(0, -MAC_LENGTH);
  const valueMac = blob.subarray(-MAC_LENGTH);
  const expected = appStateContentMac(
    operation,
    content,
    Buffer.from(key.id, "hex"),
    key.valueMac,
  );
  if (!isSameMac(valueMac, expected)) {
    throw new AppStateError("App state value MAC mismatch");
  }
  const { index, value, version } = proto.SyncActionData.decode(
    aesDecrypt(content, key.valueEncryption),
  );
  if (!index || !isSameMac(indexMac, appStateIndexMac(index, key.index))) {
    throw new AppStateError("App state index MAC mismatch");
  }
  return {
    operation,
    index: parseIndex(index),
    value: value ?? {},
    actionVersion: version ?? 0,
    keyId: key.id,
    indexMac: indexMac.toString("base64"),
    valueMac,
    blob,
  };
};
