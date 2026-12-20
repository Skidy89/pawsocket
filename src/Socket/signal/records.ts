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
  if (!owner) return sessionHaveOpen(record);
  let open = openByRecord.get(owner);
  if (open === undefined) {
    open = sessionHaveOpen(record);
    openByRecord.set(owner, open);
  }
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
    if (previous) ids.add(previous);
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
  if (previous && stored.has(previous)) entries.set(previous, null);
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
  update<T>(
    address: DeviceAddress,
    task: (record: Buffer | null) => Promise<RecordUpdate<T>>,
  ): Promise<T> {
    return this.locks.runAll(keysOf([address]), async () => {
      const stored = await this.keys.get(this.type, keysOf([address]));
      const { record, result } = await task(recordOf(stored, address));
      if (!record) return result;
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
  updateMany<T>(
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
        if (record) putRecord(entries, stored, address, record);
      }
      if (entries.size) await this.keys.set(toKeyData(this.type, entries));
      return updates.map(({ result }) => result);
    });
  }

  delete(address: DeviceAddress): Promise<void> {
    const ids = keysOf([address]);
    return this.locks.runAll(ids, () =>
      this.keys.set(toKeyData(this.type, new Map(ids.map((id) => [id, null])))),
    );
  }

  async get(address: DeviceAddress): Promise<Buffer | null> {
    const [record] = await this.getMany([address]);
    return record ?? null;
  }

  /** in the order of `addresses`, with one read for all of them */
  getMany(addresses: readonly DeviceAddress[]): Promise<(Buffer | null)[]> {
    const ids = keysOf(addresses);
    return this.locks.runAll(ids, async () => {
      const stored = await this.keys.get(this.type, ids);
      return addresses.map((address) => recordOf(stored, address));
    });
  }
}
