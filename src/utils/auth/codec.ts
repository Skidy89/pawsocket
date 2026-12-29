import * as authproto from "../../../AuthProto";
import type { GroupInfo } from "../../Socket/notifications/types";
import type { KeyPair } from "../../crypto";
import type {
  AppStateEntry,
  AppStateVersion,
  AuthCreds,
  DeviceList,
  SavedRecord,
  SavedSenderKeyState,
  SignalKeyType,
  SignalKeyTypes,
} from "./login";

const required = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) {
    throw new Error(`Saved session is missing ${name}`);
  }
  return value;
};

const toKeyPair = (
  keyPair: authproto.KeyPair | undefined,
  name: string,
): KeyPair => ({
  pubKey: required(keyPair?.pubKey, `${name}.pubKey`),
  privKey: required(keyPair?.privKey, `${name}.privKey`),
});

interface SavedToken {
  token: string;
  timestamp?: string;
  senderTimestamp?: number;
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

const isHolders = (
  value: unknown,
): value is Record<string, boolean> | SavedSenderKeyState =>
  isObject(value) && !Array.isArray(value);

const isSavedRecord = <V>(value: unknown): value is SavedRecord<V> =>
  isObject(value) && "epoch" in value && typeof value.epoch === "string";

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isAppStateVersion = (value: unknown): value is AppStateVersion =>
  isObject(value) && "version" in value && "hash" in value;

const isAppStateEntry = (value: unknown): value is AppStateEntry =>
  isObject(value) && "valueMac" in value && "value" in value;

const isSavedToken = (value: unknown): value is SavedToken =>
  isObject(value) && "token" in value && typeof value.token === "string";

const readJson = <T>(
  bytes: Uint8Array,
  isValid: (value: unknown) => value is T,
): T => {
  const value: unknown = JSON.parse(Buffer.from(bytes).toString("utf-8"));
  if (!isValid(value)) {
    throw new Error("Saved key has an unexpected format");
  }
  return value;
};

export const encodeCreds = (creds: AuthCreds): Uint8Array =>
  authproto.Creds.encode({
    noiseKey: creds.noiseKey,
    signedIdentityKey: creds.signedIdentityKey,
    signedPreKey: creds.signedPreKey,
    registrationId: creds.registrationId,
    advSecretKey: creds.advSecretKey,
    registered: creds.registered,
    platform: creds.platform,
    signalIdentities: creds.signalIdentities?.map(
      ({ identifier, identifierKey }) => ({
        name: identifier.name,
        deviceId: identifier.deviceId,
        identifierKey: Buffer.from(identifierKey),
      }),
    ),
    account: creds.account,
    me: creds.me,
    routingInfo: creds.routingInfo,
    dnsDomain: creds.dnsDomain,
    lastAccountSyncTimestamp: creds.lastAccountSyncTimestamp,
    nextPreKeyId: creds.nextPreKeyId,
    firstUnuploadedPreKeyId: creds.firstUnuploadedPreKeyId,
    nctSalt: creds.nctSalt,
  } satisfies Omit<Record<keyof AuthCreds, unknown>, "pairing">).finish();

export const decodeCreds = (bytes: Uint8Array): AuthCreds => {
  const saved = authproto.Creds.decode(bytes);
  const { me, signedPreKey } = saved;
  return {
    noiseKey: toKeyPair(saved.noiseKey, "noiseKey"),
    signedIdentityKey: toKeyPair(saved.signedIdentityKey, "signedIdentityKey"),
    signedPreKey: {
      keyPair: toKeyPair(signedPreKey?.keyPair, "signedPreKey"),
      signature: required(signedPreKey?.signature, "signedPreKey.signature"),
      keyId: required(signedPreKey?.keyId, "signedPreKey.keyId"),
    },
    registrationId: required(saved.registrationId, "registrationId"),
    advSecretKey: required(saved.advSecretKey, "advSecretKey"),
    registered: saved.registered,
    platform: saved.platform,
    signalIdentities: (saved.signalIdentities ?? []).map(
      ({ name, deviceId, identifierKey }) => ({
        identifier: {
          name: required(name, "signalIdentities.name"),
          deviceId: required(deviceId, "signalIdentities.deviceId"),
        },
        identifierKey: required(identifierKey, "signalIdentities.key"),
      }),
    ),
    account: saved.account,
    me: me
      ? { id: required(me.id, "me.id"), name: me.name, lid: me.lid }
      : undefined,
    routingInfo: saved.routingInfo,
    dnsDomain: saved.dnsDomain,
    lastAccountSyncTimestamp: saved.lastAccountSyncTimestamp,
    nextPreKeyId: saved.nextPreKeyId,
    firstUnuploadedPreKeyId: saved.firstUnuploadedPreKeyId,
    nctSalt: saved.nctSalt,
    pairing: {},
  };
};

export const keyCodecs: {
  [T in SignalKeyType]: {
    encode(value: SignalKeyTypes[T]): Uint8Array;
    decode(bytes: Uint8Array): SignalKeyTypes[T];
  };
} = {
  "pre-key": {
    encode: (keyPair) => authproto.KeyPair.encode(keyPair).finish(),
    decode: (bytes) => toKeyPair(authproto.KeyPair.decode(bytes), "pre-key"),
  },
  session: {
    encode: (record) => record,
    decode: (bytes) => Buffer.from(bytes),
  },
  "sender-key": {
    encode: (record) => record,
    decode: (bytes) => Buffer.from(bytes),
  },
  "lid-mapping": {
    encode: (user) => Buffer.from(user),
    decode: (bytes) => Buffer.from(bytes).toString("utf-8"),
  },
  "sender-key-holders": {
    encode: (holders) => Buffer.from(JSON.stringify(holders)),
    decode: (bytes) => readJson(bytes, isHolders),
  },
  "device-list": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => readJson(bytes, isSavedRecord<DeviceList>),
  },
  "group-info": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => readJson(bytes, isSavedRecord<GroupInfo>),
  },
  tctoken: {
    encode: (record) =>
      Buffer.from(
        JSON.stringify({
          senderTimestamp: record.senderTimestamp,
          timestamp: record.timestamp,
          token: Buffer.from(record.token).toString("base64"),
        }),
      ),
    decode: (bytes) => {
      const record = readJson(bytes, isSavedToken);
      return {
        senderTimestamp: record.senderTimestamp,
        timestamp: record.timestamp,
        token: Buffer.from(record.token, "base64"),
      };
    },
  },
  "app-state-key": {
    encode: (key) => key,
    decode: (bytes) => Buffer.from(bytes),
  },
  "app-state-key-ids": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => readJson(bytes, isStrings),
  },
  "app-state-version": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => readJson(bytes, isAppStateVersion),
  },
  "app-state-entry": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => readJson(bytes, isAppStateEntry),
  },
};

export const isSignalKeyType = (type: string): type is SignalKeyType =>
  Object.hasOwn(keyCodecs, type);
