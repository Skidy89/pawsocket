import { authproto } from "../../../AuthProto";
import type { KeyPair } from "../../crypto";
import type { AuthCreds, SignalKeyType, SignalKeyTypes } from "./login";

const toKeyPair = ({
  pubKey,
  privKey,
}: authproto.KeyPair.$Properties): KeyPair => ({
  pubKey: Buffer.from(pubKey),
  privKey: Buffer.from(privKey),
});

const optional = <T extends object, K extends keyof T>(
  message: T,
  key: K,
): NonNullable<T[K]> | undefined =>
  Object.hasOwn(message, key) ? (message[key] ?? undefined) : undefined;

const optionalBytes = <K extends string>(
  message: { [P in K]?: Uint8Array | null },
  key: K,
) => {
  const bytes = optional(message, key);
  return bytes ? Buffer.from(bytes) : undefined;
};

export const encodeCreds = (creds: AuthCreds): Uint8Array =>
  authproto.Creds.encode({
    ...creds,
    signalIdentities: creds.signalIdentities?.map(
      ({ identifier, identifierKey }) => ({ ...identifier, identifierKey }),
    ),
  }).finish();

export const decodeCreds = (bytes: Uint8Array): AuthCreds => {
  const saved = authproto.Creds.decode(bytes);
  const { account, me } = saved;
  const syncedAt = optional(saved, "lastAccountSyncTimestamp");
  return {
    noiseKey: toKeyPair(saved.noiseKey),
    signedIdentityKey: toKeyPair(saved.signedIdentityKey),
    signedPreKey: {
      keyPair: toKeyPair(saved.signedPreKey.keyPair),
      signature: Buffer.from(saved.signedPreKey.signature),
      keyId: saved.signedPreKey.keyId,
    },
    registrationId: saved.registrationId,
    advSecretKey: saved.advSecretKey,
    registered: optional(saved, "registered"),
    platform: optional(saved, "platform"),
    signalIdentities: saved.signalIdentities.map(
      ({ name, deviceId, identifierKey }) => ({
        identifier: { name, deviceId },
        identifierKey: Buffer.from(identifierKey),
      }),
    ),
    account: account
      ? {
          details: optionalBytes(account, "details"),
          accountSignatureKey: optionalBytes(account, "accountSignatureKey"),
          accountSignature: optionalBytes(account, "accountSignature"),
          deviceSignature: optionalBytes(account, "deviceSignature"),
        }
      : undefined,
    me: me
      ? { id: me.id, name: optional(me, "name"), lid: optional(me, "lid") }
      : undefined,
    routingInfo: optionalBytes(saved, "routingInfo"),
    dnsDomain: optional(saved, "dnsDomain"),
    lastAccountSyncTimestamp:
      syncedAt === undefined ? undefined : Number(syncedAt),
    nextPreKeyId: optional(saved, "nextPreKeyId"),
    firstUnuploadedPreKeyId: optional(saved, "firstUnuploadedPreKeyId"),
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
    decode: (bytes) => toKeyPair(authproto.KeyPair.decode(bytes)),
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
};

export const isSignalKeyType = (type: string): type is SignalKeyType =>
  Object.hasOwn(keyCodecs, type);
