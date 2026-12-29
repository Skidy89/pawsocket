import { sessionHaveOpen } from "@skidy89/signal-protocol";
import {
  asBuffer,
  KeyedMutex,
  type SignalKeyData,
  type SignalKeyStore,
} from "../../utils";
import type { DeviceAddress } from "./address";

type RecordType = "session" | "sender-key";

const openByRecord = new WeakMap<ArrayBufferLike, boolean>();

/**
 * `sessionHaveOpen` deserializes the whole record in Rust, for every device
 * of every send. A record is never changed in place, so the answer is kept
 * for the memory it owns; a view into a shared pool is checked each time.
 */
export const hasOpenSession = (record: Buffer) => {
  const owner =
    record.byteOffset === 0 && record.byteLength === record.buffer.byteLength
      ? record.buffer
      : undefined;
  if (!owner) {
    return sessionHaveOpen(record);
  }
  let open = openByRecord.get(owner);
  if (open === undefined) {
    open = sessionHaveOpen(record);
    openByRecord.set(owner, open);
  }
  return open;
};

export interface SessionInfo {
  registrationId: number | undefined;
  baseKey: Buffer | undefined;
  remoteIdentity: Buffer | undefined;
}

const RECORD_ENTRY = 2;
const ENTRY_SESSION = 2;
const SESSION_REGISTRATION_ID = 1;
const SESSION_INDEX = 3;
const INDEX_BASE_KEY = 1;
const INDEX_CLOSED = 3;
const INDEX_REMOTE_IDENTITY = 7;
const WIRE_VARINT = 0;
const WIRE_64_BIT = 1;
const WIRE_BYTES = 2;
const WIRE_32_BIT = 5;

const readFields = (
  data: Uint8Array,
  onVarint: (field: number, value: number) => void,
  onBytes: (field: number, value: Uint8Array) => boolean,
) => {
  let pos = 0;

  const varint = () => {
    let value = 0;

    for (let shift = 0; shift < 64; shift += 7) {
      const byte = data[pos++];

      if (byte === undefined) {
        throw new Error("Truncated session record");
      }

      if (shift < 35) {
        value += (byte & 0x7f) * 2 ** shift;
      }

      if (byte < 0x80) {
        return value;
      }
    }

    throw new Error("Invalid varint in session record");
  };

  while (pos < data.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);

    switch (tag % 8) {
      case WIRE_VARINT:
        onVarint(field, varint());
        break;

      case WIRE_64_BIT:
        pos += 8;
        break;

      case WIRE_BYTES: {
        const length = varint();
        const end = pos + length;

        if (end > data.length) {
          throw new Error("Truncated session record");
        }

        if (onBytes(field, data.subarray(pos, end))) {
          return;
        }

        pos = end;
        break;
      }

      case WIRE_32_BIT:
        pos += 4;
        break;

      default:
        throw new Error(`Unexpected wire type in session record: ${tag % 8}`);
    }
  }
};

const readSession = (session: Uint8Array) => {
  const info: SessionInfo = {
    registrationId: undefined,
    baseKey: undefined,
    remoteIdentity: undefined,
  };
  let isClosed = false;

  readFields(
    session,
    (field, value) => {
      if (field === SESSION_REGISTRATION_ID) {
        info.registrationId = value;
      }
    },
    (field, value) => {
      if (field !== SESSION_INDEX) {
        return false;
      }

      readFields(
        value,
        (indexField, flag) => {
          if (indexField === INDEX_CLOSED) {
            isClosed = flag !== 0;
          }
        },
        (indexField, bytes) => {
          if (indexField === INDEX_BASE_KEY) {
            info.baseKey = Buffer.from(bytes);
          } else if (indexField === INDEX_REMOTE_IDENTITY) {
            info.remoteIdentity = Buffer.from(bytes);
          }

          return false;
        },
      );

      return false;
    },
  );

  return { info, isClosed };
};

export const readSessionInfo = (
  record: Uint8Array,
): SessionInfo | undefined => {
  let open: SessionInfo | undefined;

  readFields(
    record,
    () => {},
    (field, entry) => {
      if (field !== RECORD_ENTRY) {
        return false;
      }

      readFields(
        entry,
        () => {},
        (entryField, value) => {
          if (entryField !== ENTRY_SESSION) {
            return false;
          }

          const { info, isClosed } = readSession(value);
          if (!isClosed) {
            open = info;
          }
          return true;
        },
      );

      return open !== undefined;
    },
  );

  return open;
};

type Entries = Map<string, Uint8Array | null>;

const toKeyData = (type: RecordType, changes: Entries): SignalKeyData => {
  const entries = Object.fromEntries(changes);
  return type === "session" ? { session: entries } : { "sender-key": entries };
};

export interface RecordUpdate<T> {
  /** undefined leaves the stored record as it is */
  record: Uint8Array | undefined;
  result: T;
}

type Stored = ReadonlyMap<string, Uint8Array>;

const keysOf = (addresses: readonly DeviceAddress[]) => {
  const ids = new Set<string>();
  for (const { current, previous } of addresses) {
    ids.add(current);
    if (previous) {
      ids.add(previous);
    }
  }
  return [...ids];
};

const recordOf = (stored: Stored, { current, previous }: DeviceAddress) => {
  const found =
    stored.get(current) ?? (previous ? stored.get(previous) : undefined);
  return found ? asBuffer(found) : null;
};

/** adds a new record to what will be written, and removes the one it was moved from */
const putRecord = (
  entries: Entries,
  stored: Stored,
  { current, previous }: DeviceAddress,
  record: Uint8Array,
) => {
  entries.set(current, record);
  if (previous && stored.has(previous)) {
    entries.set(previous, null);
  }
};

/**
 * Serialized Signal records of one type. Every change to a record goes through
 * a lock, so concurrent messages can't overwrite each other's ratchet. A record
 * still stored under its previous address is moved the first time it is used.
 */
export class SignalRecords {
  private readonly locks = new KeyedMutex();

  constructor(
    private readonly keys: SignalKeyStore,
    private readonly type: RecordType,
  ) {}

  /** runs `task` with the stored record and saves the one it returns; saves nothing if it throws */
  async update<T>(
    address: DeviceAddress,
    task: (record: Buffer | null) => Promise<RecordUpdate<T>>,
  ): Promise<T> {
    return this.locks.runAll(keysOf([address]), async () => {
      const stored = await this.keys.get(this.type, keysOf([address]));
      const { record, result } = await task(recordOf(stored, address));
      if (!record) {
        return result;
      }
      const entries: Entries = new Map();
      putRecord(entries, stored, address, record);
      await this.keys.set(toKeyData(this.type, entries));
      return result;
    });
  }

  /**
   * {@link update} for many records, with one read and one write for all of
   * them. No two addresses may have the same record. `task` gets the records,
   * and returns their updates, in the order of `addresses`.
   */
  async updateMany<T>(
    addresses: readonly DeviceAddress[],
    task: (records: (Buffer | null)[]) => Promise<RecordUpdate<T>[]>,
  ): Promise<T[]> {
    const ids = keysOf(addresses);
    return this.locks.runAll(ids, async () => {
      const stored = await this.keys.get(this.type, ids);
      const updates = await task(
        addresses.map((address) => recordOf(stored, address)),
      );
      const entries: Entries = new Map();
      for (const [index, address] of addresses.entries()) {
        const record = updates[index]?.record;
        if (record) {
          putRecord(entries, stored, address, record);
        }
      }
      if (entries.size) {
        await this.keys.set(toKeyData(this.type, entries));
      }
      return updates.map(({ result }) => result);
    });
  }

  async delete(address: DeviceAddress): Promise<void> {
    const ids = keysOf([address]);
    return this.locks.runAll(ids, async () =>
      this.keys.set(toKeyData(this.type, new Map(ids.map((id) => [id, null])))),
    );
  }

  async get(address: DeviceAddress): Promise<Buffer | null> {
    const [record] = await this.getMany([address]);
    return record ?? null;
  }

  /** in the order of `addresses`, with one read for all of them */
  async getMany(
    addresses: readonly DeviceAddress[],
  ): Promise<(Buffer | null)[]> {
    const ids = keysOf(addresses);
    return this.locks.runAll(ids, async () => {
      const stored = await this.keys.get(this.type, ids);
      return addresses.map((address) => recordOf(stored, address));
    });
  }
}
