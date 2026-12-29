
export type RotationReason =
  | "sender-key-not-created"
  | "sender-key-rotation-requested"
  | "sender-key-expired"
  | "sender-key-missing"
  | "sender-key-id-mismatch"
  | "sender-key-record-unknown"
  | "sender-key-stale-holder"
  | "sender-key-identity-changed";

const REASONS: readonly RotationReason[] = [
  "sender-key-not-created",
  "sender-key-rotation-requested",
  "sender-key-expired",
  "sender-key-missing",
  "sender-key-id-mismatch",
  "sender-key-record-unknown",
  "sender-key-stale-holder",
  "sender-key-identity-changed",
];

export const asRotationReason = (value: unknown): RotationReason | undefined =>
  REASONS.find((reason) => reason === value);

export const UNKNOWN_IDENTITY = "?";

export const SENDER_KEY_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface SenderKeyState {
  keyId: number | null;
  ts: number;
  rotate: RotationReason | undefined;
  holders: Map<string, string | false>;
}

export const rotationReason = (
  state: SenderKeyState | undefined,
  ownKeyId: number | undefined,
  devices: ReadonlySet<string>,
  now: number,
): RotationReason | undefined => {
  if (!state) {
    return ownKeyId === undefined
      ? "sender-key-not-created"
      : "sender-key-record-unknown";
  }
  if (state.keyId === null) {
    return "sender-key-not-created";
  }
  if (state.rotate) {
    return state.rotate;
  }
  if (now - state.ts > SENDER_KEY_MAX_AGE_SECONDS) {
    return "sender-key-expired";
  }
  if (ownKeyId === undefined) {
    return "sender-key-missing";
  }
  if (ownKeyId !== state.keyId) {
    return "sender-key-id-mismatch";
  }
  for (const device of state.holders.keys()) {
    if (!devices.has(device)) {
      return "sender-key-stale-holder";
    }
  }
  return undefined;
};

export const identityFingerprint = (identityKey: Uint8Array): string => {
  const key =
    identityKey.length === 33 && identityKey[0] === 5
      ? identityKey.subarray(1)
      : identityKey;
  return Buffer.from(key.buffer, key.byteOffset, key.byteLength).toString(
    "hex",
  );
};

export const hasNewIdentity = (
  recorded: string | false | undefined,
  identityKey: Uint8Array,
) =>
  typeof recorded === "string" &&
  recorded !== UNKNOWN_IDENTITY &&
  recorded !== identityFingerprint(identityKey);

const WIRE_VARINT = 0;
const WIRE_64_BIT = 1;
const WIRE_BYTES = 2;
const WIRE_32_BIT = 5;

const varint = (data: Uint8Array, start: number): [number, number] => {
  let value = 0;
  let pos = start;
  for (let shift = 0; shift < 64; shift += 7) {
    const byte = data[pos++];
    if (byte === undefined) {
      throw new Error("Truncated sender key data");
    }
    if (shift < 35) {
      value += (byte & 0x7f) * 2 ** shift;
    }
    if (byte < 0x80) {
      return [value, pos];
    }
  }
  throw new Error("Invalid varint in sender key data");
};

const onField = (
  data: Uint8Array,
  onField: (field: number, value: number | Uint8Array) => boolean,
) => {
  let pos = 0;
  while (pos < data.length) {
    let tag: number;
    [tag, pos] = varint(data, pos);
    const field = Math.floor(tag / 8);
    switch (tag % 8) {
      case WIRE_VARINT: {
        let value: number;
        [value, pos] = varint(data, pos);
        if (onField(field, value)) {
          return;
        }
        break;
      }
      case WIRE_64_BIT:
        pos += 8;
        break;
      case WIRE_BYTES: {
        let length: number;
        [length, pos] = varint(data, pos);
        const end = pos + length;
        if (end > data.length) {
          throw new Error("Truncated sender key data");
        }
        if (onField(field, data.subarray(pos, end))) {
          return;
        }
        pos = end;
        break;
      }
      case WIRE_32_BIT:
        pos += 4;
        break;
      default:
        throw new Error(`Unexpected wire type in sender key data: ${tag % 8}`);
    }
  }
};

const SKDM_ID = 1;
const RECORD_STATES = 1;
const STATE_KEY_ID = 1;

const idIn = (message: Uint8Array) => {
  let id: number | undefined;
  onField(message, (field, value) => {
    if (field === SKDM_ID && typeof value === "number") {
      id = value;
      return true;
    }
    return false;
  });
  return id;
};

export const distributionKeyId = (distribution: Uint8Array) =>
  idIn(distribution.subarray(1));

export const recordKeyId = (record: Uint8Array) => {
  let last: Uint8Array | undefined;
  onField(record, (field, value) => {
    if (field === RECORD_STATES && typeof value !== "number") {
      last = value;
    }
    return false;
  });
  if (!last) {
    return undefined;
  }
  let id: number | undefined;
  onField(last, (field, value) => {
    if (field === STATE_KEY_ID && typeof value === "number") {
      id = value;
      return true;
    }
    return false;
  });
  return id;
};
