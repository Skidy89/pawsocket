import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { BinaryReader } from "../src/utils/proto-reader";

let decodeDepth = 0;

export const protobufPackage = "authproto";

export const protobufFileName = "authproto.proto";

export interface KeyPair {
  pubKey?: Buffer | undefined;
  privKey?: Buffer | undefined;
}

export interface SignedPreKey {
  keyPair?: KeyPair | undefined;
  signature?: Buffer | undefined;
  keyId?: number | undefined;
}

export interface SignalIdentity {
  name?: string | undefined;
  deviceId?: number | undefined;
  identifierKey?: Buffer | undefined;
}

export interface Account {
  details?: Buffer | undefined;
  accountSignatureKey?: Buffer | undefined;
  accountSignature?: Buffer | undefined;
  deviceSignature?: Buffer | undefined;
}

export interface Me {
  id?: string | undefined;
  name?: string | undefined;
  lid?: string | undefined;
}

export interface Creds {
  noiseKey?: KeyPair | undefined;
  signedIdentityKey?: KeyPair | undefined;
  signedPreKey?: SignedPreKey | undefined;
  registrationId?: number | undefined;
  advSecretKey?: string | undefined;
  registered?: boolean | undefined;
  platform?: string | undefined;
  signalIdentities?: SignalIdentity[] | undefined;
  account?: Account | undefined;
  me?: Me | undefined;
  routingInfo?: Buffer | undefined;
  lastAccountSyncTimestamp?: number | undefined;
  nextPreKeyId?: number | undefined;
  firstUnuploadedPreKeyId?: number | undefined;
  dnsDomain?: string | undefined;
  nctSalt?: Buffer | undefined;
}

function createBaseKeyPair(): KeyPair {
  return {};
}

export const KeyPair: MessageFns<KeyPair> = {
  encode(
    message: KeyPair,
    writer: BinaryWriter = new BinaryWriter(),
  ): BinaryWriter {
    if (message.pubKey !== undefined) {
      writer.uint32(10).bytes(message.pubKey);
    }
    if (message.privKey !== undefined) {
      writer.uint32(18).bytes(message.privKey);
    }
    return writer;
  },

  decode(input: BinaryReader | Uint8Array, length?: number): KeyPair {
    const reader =
      input instanceof BinaryReader ? input : new BinaryReader(input);
    const previousRecursionDepth = decodeDepth;
    if (previousRecursionDepth >= 100) {
      throw new globalThis.Error("protobuf decode recursion limit exceeded");
    }
    decodeDepth = previousRecursionDepth + 1;
    try {
      const end = length === undefined ? reader.len : reader.pos + length;
      const message = createBaseKeyPair();
      while (reader.pos < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: {
            if (tag !== 10) {
              break;
            }

            message.pubKey = Buffer.from(reader.bytes());
            continue;
          }
          case 2: {
            if (tag !== 18) {
              break;
            }

            message.privKey = Buffer.from(reader.bytes());
            continue;
          }
        }
        if ((tag & 7) === 4 || tag === 0) {
          break;
        }
        reader.skip(tag & 7);
      }
      return message;
    } finally {
      decodeDepth = previousRecursionDepth;
    }
  },
};

function createBaseSignedPreKey(): SignedPreKey {
  return {};
}

export const SignedPreKey: MessageFns<SignedPreKey> = {
  encode(
    message: SignedPreKey,
    writer: BinaryWriter = new BinaryWriter(),
  ): BinaryWriter {
    if (message.keyPair !== undefined) {
      KeyPair.encode(message.keyPair, writer.uint32(10).fork()).join();
    }
    if (message.signature !== undefined) {
      writer.uint32(18).bytes(message.signature);
    }
    if (message.keyId !== undefined) {
      writer.uint32(24).uint32(message.keyId);
    }
    return writer;
  },

  decode(input: BinaryReader | Uint8Array, length?: number): SignedPreKey {
    const reader =
      input instanceof BinaryReader ? input : new BinaryReader(input);
    const previousRecursionDepth = decodeDepth;
    if (previousRecursionDepth >= 100) {
      throw new globalThis.Error("protobuf decode recursion limit exceeded");
    }
    decodeDepth = previousRecursionDepth + 1;
    try {
      const end = length === undefined ? reader.len : reader.pos + length;
      const message = createBaseSignedPreKey();
      while (reader.pos < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: {
            if (tag !== 10) {
              break;
            }

            message.keyPair = KeyPair.decode(reader, reader.uint32());
            continue;
          }
          case 2: {
            if (tag !== 18) {
              break;
            }

            message.signature = Buffer.from(reader.bytes());
            continue;
          }
          case 3: {
            if (tag !== 24) {
              break;
            }

            message.keyId = reader.uint32();
            continue;
          }
        }
        if ((tag & 7) === 4 || tag === 0) {
          break;
        }
        reader.skip(tag & 7);
      }
      return message;
    } finally {
      decodeDepth = previousRecursionDepth;
    }
  },
};

function createBaseSignalIdentity(): SignalIdentity {
  return {};
}

export const SignalIdentity: MessageFns<SignalIdentity> = {
  encode(
    message: SignalIdentity,
    writer: BinaryWriter = new BinaryWriter(),
  ): BinaryWriter {
    if (message.name !== undefined) {
      writer.uint32(10).string(message.name);
    }
    if (message.deviceId !== undefined) {
      writer.uint32(16).uint32(message.deviceId);
    }
    if (message.identifierKey !== undefined) {
      writer.uint32(26).bytes(message.identifierKey);
    }
    return writer;
  },

  decode(input: BinaryReader | Uint8Array, length?: number): SignalIdentity {
    const reader =
      input instanceof BinaryReader ? input : new BinaryReader(input);
    const previousRecursionDepth = decodeDepth;
    if (previousRecursionDepth >= 100) {
      throw new globalThis.Error("protobuf decode recursion limit exceeded");
    }
    decodeDepth = previousRecursionDepth + 1;
    try {
      const end = length === undefined ? reader.len : reader.pos + length;
      const message = createBaseSignalIdentity();
      while (reader.pos < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: {
            if (tag !== 10) {
              break;
            }

            message.name = reader.string();
            continue;
          }
          case 2: {
            if (tag !== 16) {
              break;
            }

            message.deviceId = reader.uint32();
            continue;
          }
          case 3: {
            if (tag !== 26) {
              break;
            }

            message.identifierKey = Buffer.from(reader.bytes());
            continue;
          }
        }
        if ((tag & 7) === 4 || tag === 0) {
          break;
        }
        reader.skip(tag & 7);
      }
      return message;
    } finally {
      decodeDepth = previousRecursionDepth;
    }
  },
};

function createBaseAccount(): Account {
  return {};
}

export const Account: MessageFns<Account> = {
  encode(
    message: Account,
    writer: BinaryWriter = new BinaryWriter(),
  ): BinaryWriter {
    if (message.details !== undefined) {
      writer.uint32(10).bytes(message.details);
    }
    if (message.accountSignatureKey !== undefined) {
      writer.uint32(18).bytes(message.accountSignatureKey);
    }
    if (message.accountSignature !== undefined) {
      writer.uint32(26).bytes(message.accountSignature);
    }
    if (message.deviceSignature !== undefined) {
      writer.uint32(34).bytes(message.deviceSignature);
    }
    return writer;
  },

  decode(input: BinaryReader | Uint8Array, length?: number): Account {
    const reader =
      input instanceof BinaryReader ? input : new BinaryReader(input);
    const previousRecursionDepth = decodeDepth;
    if (previousRecursionDepth >= 100) {
      throw new globalThis.Error("protobuf decode recursion limit exceeded");
    }
    decodeDepth = previousRecursionDepth + 1;
    try {
      const end = length === undefined ? reader.len : reader.pos + length;
      const message = createBaseAccount();
      while (reader.pos < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: {
            if (tag !== 10) {
              break;
            }

            message.details = Buffer.from(reader.bytes());
            continue;
          }
          case 2: {
            if (tag !== 18) {
              break;
            }

            message.accountSignatureKey = Buffer.from(reader.bytes());
            continue;
          }
          case 3: {
            if (tag !== 26) {
              break;
            }

            message.accountSignature = Buffer.from(reader.bytes());
            continue;
          }
          case 4: {
            if (tag !== 34) {
              break;
            }

            message.deviceSignature = Buffer.from(reader.bytes());
            continue;
          }
        }
        if ((tag & 7) === 4 || tag === 0) {
          break;
        }
        reader.skip(tag & 7);
      }
      return message;
    } finally {
      decodeDepth = previousRecursionDepth;
    }
  },
};

function createBaseMe(): Me {
  return {};
}

export const Me: MessageFns<Me> = {
  encode(message: Me, writer: BinaryWriter = new BinaryWriter()): BinaryWriter {
    if (message.id !== undefined) {
      writer.uint32(10).string(message.id);
    }
    if (message.name !== undefined) {
      writer.uint32(18).string(message.name);
    }
    if (message.lid !== undefined) {
      writer.uint32(26).string(message.lid);
    }
    return writer;
  },

  decode(input: BinaryReader | Uint8Array, length?: number): Me {
    const reader =
      input instanceof BinaryReader ? input : new BinaryReader(input);
    const previousRecursionDepth = decodeDepth;
    if (previousRecursionDepth >= 100) {
      throw new globalThis.Error("protobuf decode recursion limit exceeded");
    }
    decodeDepth = previousRecursionDepth + 1;
    try {
      const end = length === undefined ? reader.len : reader.pos + length;
      const message = createBaseMe();
      while (reader.pos < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: {
            if (tag !== 10) {
              break;
            }

            message.id = reader.string();
            continue;
          }
          case 2: {
            if (tag !== 18) {
              break;
            }

            message.name = reader.string();
            continue;
          }
          case 3: {
            if (tag !== 26) {
              break;
            }

            message.lid = reader.string();
            continue;
          }
        }
        if ((tag & 7) === 4 || tag === 0) {
          break;
        }
        reader.skip(tag & 7);
      }
      return message;
    } finally {
      decodeDepth = previousRecursionDepth;
    }
  },
};

function createBaseCreds(): Creds {
  return {};
}

export const Creds: MessageFns<Creds> = {
  encode(
    message: Creds,
    writer: BinaryWriter = new BinaryWriter(),
  ): BinaryWriter {
    if (message.noiseKey !== undefined) {
      KeyPair.encode(message.noiseKey, writer.uint32(10).fork()).join();
    }
    if (message.signedIdentityKey !== undefined) {
      KeyPair.encode(
        message.signedIdentityKey,
        writer.uint32(18).fork(),
      ).join();
    }
    if (message.signedPreKey !== undefined) {
      SignedPreKey.encode(
        message.signedPreKey,
        writer.uint32(26).fork(),
      ).join();
    }
    if (message.registrationId !== undefined) {
      writer.uint32(32).uint32(message.registrationId);
    }
    if (message.advSecretKey !== undefined) {
      writer.uint32(42).string(message.advSecretKey);
    }
    if (message.registered !== undefined) {
      writer.uint32(48).bool(message.registered);
    }
    if (message.platform !== undefined) {
      writer.uint32(58).string(message.platform);
    }
    if (
      message.signalIdentities !== undefined &&
      message.signalIdentities.length !== 0
    ) {
      for (const v of message.signalIdentities) {
        SignalIdentity.encode(v!, writer.uint32(66).fork()).join();
      }
    }
    if (message.account !== undefined) {
      Account.encode(message.account, writer.uint32(74).fork()).join();
    }
    if (message.me !== undefined) {
      Me.encode(message.me, writer.uint32(82).fork()).join();
    }
    if (message.routingInfo !== undefined) {
      writer.uint32(90).bytes(message.routingInfo);
    }
    if (message.lastAccountSyncTimestamp !== undefined) {
      writer.uint32(96).uint64(message.lastAccountSyncTimestamp);
    }
    if (message.nextPreKeyId !== undefined) {
      writer.uint32(104).uint32(message.nextPreKeyId);
    }
    if (message.firstUnuploadedPreKeyId !== undefined) {
      writer.uint32(112).uint32(message.firstUnuploadedPreKeyId);
    }
    if (message.dnsDomain !== undefined) {
      writer.uint32(122).string(message.dnsDomain);
    }
    if (message.nctSalt !== undefined) {
      writer.uint32(130).bytes(message.nctSalt);
    }
    return writer;
  },

  decode(input: BinaryReader | Uint8Array, length?: number): Creds {
    const reader =
      input instanceof BinaryReader ? input : new BinaryReader(input);
    const previousRecursionDepth = decodeDepth;
    if (previousRecursionDepth >= 100) {
      throw new globalThis.Error("protobuf decode recursion limit exceeded");
    }
    decodeDepth = previousRecursionDepth + 1;
    try {
      const end = length === undefined ? reader.len : reader.pos + length;
      const message = createBaseCreds();
      while (reader.pos < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: {
            if (tag !== 10) {
              break;
            }

            message.noiseKey = KeyPair.decode(reader, reader.uint32());
            continue;
          }
          case 2: {
            if (tag !== 18) {
              break;
            }

            message.signedIdentityKey = KeyPair.decode(reader, reader.uint32());
            continue;
          }
          case 3: {
            if (tag !== 26) {
              break;
            }

            message.signedPreKey = SignedPreKey.decode(reader, reader.uint32());
            continue;
          }
          case 4: {
            if (tag !== 32) {
              break;
            }

            message.registrationId = reader.uint32();
            continue;
          }
          case 5: {
            if (tag !== 42) {
              break;
            }

            message.advSecretKey = reader.string();
            continue;
          }
          case 6: {
            if (tag !== 48) {
              break;
            }

            message.registered = reader.bool();
            continue;
          }
          case 7: {
            if (tag !== 58) {
              break;
            }

            message.platform = reader.string();
            continue;
          }
          case 8: {
            if (tag !== 66) {
              break;
            }

            if (message.signalIdentities === undefined) {
              message.signalIdentities = [];
            }
            const el = SignalIdentity.decode(reader, reader.uint32());
            if (el !== undefined) {
              message.signalIdentities!.push(el);
            }
            continue;
          }
          case 9: {
            if (tag !== 74) {
              break;
            }

            message.account = Account.decode(reader, reader.uint32());
            continue;
          }
          case 10: {
            if (tag !== 82) {
              break;
            }

            message.me = Me.decode(reader, reader.uint32());
            continue;
          }
          case 11: {
            if (tag !== 90) {
              break;
            }

            message.routingInfo = Buffer.from(reader.bytes());
            continue;
          }
          case 12: {
            if (tag !== 96) {
              break;
            }

            message.lastAccountSyncTimestamp = longToNumber(reader.uint64());
            continue;
          }
          case 13: {
            if (tag !== 104) {
              break;
            }

            message.nextPreKeyId = reader.uint32();
            continue;
          }
          case 14: {
            if (tag !== 112) {
              break;
            }

            message.firstUnuploadedPreKeyId = reader.uint32();
            continue;
          }
          case 15: {
            if (tag !== 122) {
              break;
            }

            message.dnsDomain = reader.string();
            continue;
          }
          case 16: {
            if (tag !== 130) {
              break;
            }

            message.nctSalt = Buffer.from(reader.bytes());
            continue;
          }
        }
        if ((tag & 7) === 4 || tag === 0) {
          break;
        }
        reader.skip(tag & 7);
      }
      return message;
    } finally {
      decodeDepth = previousRecursionDepth;
    }
  },
};

function longToNumber(int64: { toString(): string }): number {
  const num = globalThis.Number(int64.toString());
  if (num > globalThis.Number.MAX_SAFE_INTEGER) {
    throw new globalThis.Error("Value is larger than Number.MAX_SAFE_INTEGER");
  }
  if (num < globalThis.Number.MIN_SAFE_INTEGER) {
    throw new globalThis.Error("Value is smaller than Number.MIN_SAFE_INTEGER");
  }
  return num;
}

export interface MessageFns<T> {
  encode(message: T, writer?: BinaryWriter): BinaryWriter;
  decode(input: BinaryReader | Uint8Array, length?: number): T;
}
