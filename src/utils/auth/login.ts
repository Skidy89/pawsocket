import type { proto } from "../../../WAProto";
import { Curve, signedKeyPair, type KeyPair } from "../../crypto";
import crypto from "crypto";

export type State = "idle" | "connecting" | "handshake" | "open" | "closed";
export type ProtocolAddress = {
  name: string; // jid
  deviceId: number;
};
export type SignalIdentity = {
  identifier: ProtocolAddress;
  identifierKey: Uint8Array;
};
export interface AuthCreds {
  noiseKey: KeyPair;
  signedIdentityKey: KeyPair;
  signedPreKey: { keyPair: KeyPair; signature: Buffer; keyId: number };
  registrationId: number;
  advSecretKey: string;
  registered?: boolean;
  platform?: string;
  signalIdentities?: SignalIdentity[];
  account?: proto.ADVSignedDeviceIdentity.$Properties;
  me?: { id: string; name?: string; lid?: string };
  routingInfo?: Buffer;
  dnsDomain?: string;
  lastAccountSyncTimestamp?: number;
  nextPreKeyId?: number;
  firstUnuploadedPreKeyId?: number;
}

export interface SignalKeyTypes {
  "pre-key": KeyPair;
  session: Uint8Array;
  "sender-key": Uint8Array;
  "lid-mapping": string;
}

export type SignalKeyType = keyof SignalKeyTypes;

export type SignalKeyData = {
  [T in SignalKeyType]?: Record<string, SignalKeyTypes[T] | null>;
};

export interface SignalKeyStore {
  get<T extends SignalKeyType>(
    type: T,
    ids: string[],
  ): Promise<Record<string, SignalKeyTypes[T]>>;
  set(data: SignalKeyData): Promise<void>;
}

export interface AuthState {
  creds: AuthCreds;
  keys: SignalKeyStore;
  saveCreds(): Promise<void>;
  close?(): Promise<void>;
}

const generateRegistrationId = () =>
  crypto.randomBytes(2).readUInt16BE() & 16383;

export const initAuthCreds = (): AuthCreds => {
  const [noiseKey, identityKey] = Curve.generateKeyPairs(2);
  if (!noiseKey || !identityKey) {
    throw new Error("Failed to generate key pairs for authentication state.");
  }
  return {
    noiseKey,
    signedIdentityKey: identityKey,
    signedPreKey: signedKeyPair(identityKey, 1),
    registrationId: generateRegistrationId(),
    advSecretKey: crypto.randomBytes(32).toString("base64"),
  };
};
