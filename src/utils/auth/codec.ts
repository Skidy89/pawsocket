import * as authproto from "../../../AuthProto";
import type { KeyPair } from "../../crypto";
import type { AuthCreds, SignalKeyType, SignalKeyTypes } from "./login";

const required = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) throw new Error(`Saved session is missing ${name}`);
  return value;
};

const toKeyPair = (
  keyPair: authproto.KeyPair | undefined,
  name: string,
): KeyPair => ({
  pubKey: required(keyPair?.pubKey, `${name}.pubKey`),
  privKey: required(keyPair?.privKey, `${name}.privKey`),
});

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
    decode: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf-8")),
  },
  "device-list": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf-8")),
  },
  "group-info": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf-8")),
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
      const record = JSON.parse(Buffer.from(bytes).toString("utf-8"));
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
    decode: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf-8")),
  },
  "app-state-version": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf-8")),
  },
  "app-state-entry": {
    encode: (record) => Buffer.from(JSON.stringify(record)),
    decode: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf-8")),
  },
};

export const isSignalKeyType = (type: string): type is SignalKeyType =>
  Object.hasOwn(keyCodecs, type);
