import { Curve, signedKeyPair, type KeyPair } from "../../crypto";
import crypto from "crypto";

export type State = "idle" | "connecting" | "handshake" | "open" | "closed";

export interface AuthCreds {
  noiseKey: KeyPair;
  signedIdentityKey: KeyPair;
  signedPreKey: { keyPair: KeyPair; signature: Buffer; keyId: number };
  registrationId: number;
  advSecretKey: string;
  me?: { id: string; name?: string; lid?: string };
}

export type SignalKeyData = Record<string, Record<string, unknown | null>>;

export interface SignalKeyStore {
  get<T = unknown>(type: string, ids: string[]): Promise<Record<string, T>>;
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
