import type * as proto from "../../../WAProto";
import type { GroupInfo } from "../../Socket/notifications/types";
import { Curve, signedKeyPair, type KeyPair } from "../../crypto";
import { randomBytes } from "node:crypto";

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
  account?: proto.ADVSignedDeviceIdentity;
  me?: { id: string; name?: string; lid?: string };
  routingInfo?: Buffer;
  dnsDomain?: string;
  lastAccountSyncTimestamp?: number;
  nextPreKeyId?: number;
  firstUnuploadedPreKeyId?: number;
  /** makes the `<cstoken>` for contacts who gave us no trusted contact token */
  nctSalt?: Buffer;
  pairing: PairingState;
}

export interface PairingState {
  pairingEphemeralKeyPair?: KeyPair;
  pairingCode?: string;
  pairRef?: Buffer;
  pairAttempts?: number;
  /** the account that is to enter the code */
  phone?: string;
  requestedAt?: number;
}

export interface DeviceList {
  devices: string[];
  ts?: number;
  expectedTs?: number;
  checkedAt: number;
}

export interface SavedRecord<V> {
  epoch: string;
  value?: V;
}

/** how far an app state collection was synced */
export interface AppStateVersion {
  version: number;
  /** base64 */
  hash: string;
  /** changes when the collection starts over, so that older entries don't count */
  generation: string;
  /** a patch left us with another hash than its sender has; then only patches are checked */
  isMismatched: boolean;
}

/** what an index of a collection is set to */
export interface AppStateEntry {
  generation: string;
  /** base64 */
  valueMac: string;
  /** hex */
  keyId: string;
  /** base64 of a `SyncActionValue` */
  value: string;
  actionVersion: number;
}

export interface SavedSenderKeyState {
  v: 2;
  keyId: number | null;
  ts: number;
  rotate?: string;
  holders: Record<string, string | false>;
}

export interface SignalKeyTypes {
  "pre-key": KeyPair;
  session: Uint8Array;
  "sender-key": Uint8Array;
  "lid-mapping": string;
  "sender-key-holders": Record<string, boolean> | SavedSenderKeyState;
  "device-list": SavedRecord<DeviceList>;
  "group-info": SavedRecord<GroupInfo>;
  tctoken: {
    token: Buffer;
    /** when the contact issued us this token */
    timestamp?: string;
    /** when we last issued them ours */
    senderTimestamp?: number;
  };
  /** an encoded `Message_AppStateSyncKeyData` */
  "app-state-key": Uint8Array;
  /** by account, the ids of the keys above, as hex */
  "app-state-key-ids": string[];
  "app-state-version": AppStateVersion;
  "app-state-entry": AppStateEntry;
}

export type SignalKeyType = keyof SignalKeyTypes;

export const isKeyValue = <T extends SignalKeyType>(
  type: T,
  value: unknown,
): value is SignalKeyTypes[T] =>
  type === "lid-mapping"
    ? typeof value === "string"
    : typeof value === "object" && value !== null;

export type SignalKeyData = {
  [T in SignalKeyType]?: Record<string, SignalKeyTypes[T] | null>;
};

export interface SignalKeyStore {
  get<T extends SignalKeyType>(
    type: T,
    ids: string[],
  ): Promise<Map<string, SignalKeyTypes[T]>>;
  set(data: SignalKeyData): Promise<void>;
}

export interface AuthState {
  creds: AuthCreds;
  keys: SignalKeyStore;
  saveCreds(): Promise<void>;
  /** frees what is only in memory to be faster */
  clearCache?(): void;
  close?(): Promise<void>;
  /** closes the store and deletes the session in it, once it is of no use */
  remove?(): Promise<void>;
}

const CREDS_KEYS = {
  noiseKey: true,
  signedIdentityKey: true,
  signedPreKey: true,
  registrationId: true,
  advSecretKey: true,
  registered: true,
  platform: true,
  signalIdentities: true,
  account: true,
  me: true,
  routingInfo: true,
  dnsDomain: true,
  lastAccountSyncTimestamp: true,
  nextPreKeyId: true,
  firstUnuploadedPreKeyId: true,
  nctSalt: true,
  pairing: true,
} as const satisfies Record<keyof AuthCreds, true>;

const isCredsKey = (key: string): key is keyof AuthCreds =>
  Object.hasOwn(CREDS_KEYS, key);

export const applyCreds = (creds: AuthCreds, update: Partial<AuthCreds>) => {
  for (const key of Object.keys(update).filter(isCredsKey)) {
    switch (key) {
      case "noiseKey":
        creds.noiseKey = update.noiseKey ?? creds.noiseKey;
        break;
      case "signedIdentityKey":
        creds.signedIdentityKey =
          update.signedIdentityKey ?? creds.signedIdentityKey;
        break;
      case "signedPreKey":
        creds.signedPreKey = update.signedPreKey ?? creds.signedPreKey;
        break;
      case "registrationId":
        creds.registrationId = update.registrationId ?? creds.registrationId;
        break;
      case "advSecretKey":
        creds.advSecretKey = update.advSecretKey ?? creds.advSecretKey;
        break;
      case "registered":
        creds.registered = update.registered;
        break;
      case "platform":
        creds.platform = update.platform;
        break;
      case "signalIdentities":
        creds.signalIdentities = update.signalIdentities;
        break;
      case "account":
        creds.account = update.account;
        break;
      case "me":
        creds.me = update.me;
        break;
      case "routingInfo":
        creds.routingInfo = update.routingInfo;
        break;
      case "dnsDomain":
        creds.dnsDomain = update.dnsDomain;
        break;
      case "lastAccountSyncTimestamp":
        creds.lastAccountSyncTimestamp = update.lastAccountSyncTimestamp;
        break;
      case "nextPreKeyId":
        creds.nextPreKeyId = update.nextPreKeyId;
        break;
      case "firstUnuploadedPreKeyId":
        creds.firstUnuploadedPreKeyId = update.firstUnuploadedPreKeyId;
        break;
      case "nctSalt":
        creds.nctSalt = update.nctSalt;
        break;
      case "pairing":
        creds.pairing = update.pairing ?? creds.pairing;
        break;
      default:
        key satisfies never;
    }
  }
};

const generateRegistrationId = () => randomBytes(2).readUInt16BE() & 16383;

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
    advSecretKey: randomBytes(32).toString("base64"),
    registered: undefined,
    platform: undefined,
    signalIdentities: undefined,
    account: undefined,
    me: undefined,
    routingInfo: undefined,
    dnsDomain: undefined,
    lastAccountSyncTimestamp: undefined,
    nextPreKeyId: undefined,
    firstUnuploadedPreKeyId: undefined,
    pairing: {},
  };
};
