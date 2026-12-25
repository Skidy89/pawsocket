import { randomBytes } from "node:crypto";
import * as proto from "../../../WAProto";
import {
  jidDecode,
  type AppStateEntry,
  type AppStateVersion,
} from "../../utils";
import type { Socket } from "../socket";
import type { AppStateCollection } from "./collections";
import {
  EMPTY_HASH,
  expandKey,
  type AppStateKey,
  type EncryptedMutation,
} from "./crypto";
import { AppStateError, MissingAppStateKeyError } from "./errors";

const KEY_ID_LENGTH = 6;
const DEVICE_HEX_LENGTH = 4;

export const newVersion = (): AppStateVersion => ({
  version: 0,
  hash: EMPTY_HASH.toString("base64"),
  generation: randomBytes(6).toString("base64"),
  isMismatched: false,
});

export const toEntry = (
  { keyId, valueMac, value, actionVersion }: EncryptedMutation,
  generation: string,
): AppStateEntry => ({
  generation,
  valueMac: valueMac.toString("base64"),
  keyId,
  value: Buffer.from(proto.SyncActionValue.encode(value).finish()).toString(
    "base64",
  ),
  actionVersion,
});

/** a key id is 2 bytes for the device that made it, and 4 that count up */
const isNewer = (a: string, b: string) => {
  const epochs = a
    .slice(DEVICE_HEX_LENGTH)
    .localeCompare(b.slice(DEVICE_HEX_LENGTH), "en");
  return epochs === 0 ? a < b : epochs > 0;
};

/** The keys, versions and entries of app state, per account, in the auth store. */
export class AppStateStore {
  private readonly expanded = new Map<string, AppStateKey>();

  constructor(private readonly sock: Socket) {}

  private get ownJid() {
    const { me } = this.sock.auth.creds;
    if (!me) {
      throw new Error("App state needs a login");
    }
    return me.id;
  }

  /** keys are the account's, unlike versions, which are only this device's */
  private get account() {
    return jidDecode(this.ownJid)?.user ?? this.ownJid;
  }

  async keyIds(): Promise<readonly string[]> {
    const { account } = this;
    const stored = await this.sock.auth.keys.get("app-state-key-ids", [
      account,
    ]);
    return stored.get(account) ?? [];
  }

  /** stores the keys we don't have; resolves with how many those were */
  async addKeys(
    shared: readonly proto.Message_AppStateSyncKey[],
  ): Promise<number> {
    const { account } = this;
    const known = await this.keyIds();
    const added = new Map<string, Uint8Array>();
    for (const { keyId, keyData } of shared) {
      const id = keyId?.keyId;
      if (id?.length !== KEY_ID_LENGTH || !keyData?.keyData?.length) {
        continue;
      }
      const hex = id.toString("hex");
      if (known.includes(hex)) {
        continue;
      }
      added.set(
        `${account}:${hex}`,
        proto.Message_AppStateSyncKeyData.encode(keyData).finish(),
      );
    }
    if (!added.size) {
      return 0;
    }
    const ids = Array.from(added.keys(), (id) => id.slice(account.length + 1));
    await this.sock.auth.keys.set({
      "app-state-key": Object.fromEntries(added),
      "app-state-key-ids": { [account]: [...known, ...ids] },
    });
    return added.size;
  }

  /** by id as hex, the keys we have as they were shared with us */
  async readKeys(
    ids: readonly string[],
  ): Promise<Map<string, proto.Message_AppStateSyncKeyData>> {
    const { account } = this;
    const stored = await this.sock.auth.keys.get(
      "app-state-key",
      ids.map((id) => `${account}:${id}`),
    );
    const found = new Map<string, proto.Message_AppStateSyncKeyData>();
    for (const id of ids) {
      const bytes = stored.get(`${account}:${id}`);
      if (bytes) {
        found.set(id, proto.Message_AppStateSyncKeyData.decode(bytes));
      }
    }
    return found;
  }

  private async expand(ids: Iterable<string>) {
    const { account } = this;
    const keys = new Map<string, AppStateKey>();
    const missing: string[] = [];
    for (const id of new Set(ids)) {
      const key = this.expanded.get(`${account}:${id}`);
      if (key) {
        keys.set(id, key);
      } else {
        missing.push(id);
      }
    }
    if (!missing.length) {
      return keys;
    }
    for (const [id, { keyData }] of await this.readKeys(missing)) {
      if (!keyData) {
        continue;
      }
      const key = expandKey(id, keyData);
      this.expanded.set(`${account}:${id}`, key);
      keys.set(id, key);
    }
    return keys;
  }

  /** rejects with a {@link MissingAppStateKeyError} unless all of them are there */
  async keysFor(
    collection: AppStateCollection,
    used: Iterable<proto.KeyId | undefined>,
  ): Promise<Map<string, AppStateKey>> {
    const ids = new Set<string>();
    for (const keyId of used) {
      if (!keyId?.id?.length) {
        throw new AppStateError(`${collection} has data without a key id`);
      }
      ids.add(keyId.id.toString("hex"));
    }
    const keys = await this.expand(ids);
    const missing = [...ids].filter((id) => !keys.has(id));
    if (missing.length) {
      throw new MissingAppStateKeyError(collection, missing);
    }
    return keys;
  }

  async allKeys(): Promise<AppStateKey[]> {
    return [...(await this.expand(await this.keyIds())).values()];
  }

  /** the key to encrypt with */
  async activeKey(): Promise<AppStateKey | undefined> {
    let active: AppStateKey | undefined;
    for (const key of await this.allKeys()) {
      if (!active || isNewer(key.id, active.id)) {
        active = key;
      }
    }
    return active;
  }

  async version(
    collection: AppStateCollection,
  ): Promise<AppStateVersion | undefined> {
    const id = `${this.ownJid}|${collection}`;
    return (await this.sock.auth.keys.get("app-state-version", [id])).get(id);
  }

  /** what is stored by index MAC, leaving out what an older generation stored */
  async entries(
    collection: AppStateCollection,
    { generation }: AppStateVersion,
    indexMacs: Iterable<string>,
  ): Promise<Map<string, AppStateEntry>> {
    const prefix = `${this.ownJid}|${collection}|`;
    const stored = await this.sock.auth.keys.get(
      "app-state-entry",
      Array.from(new Set(indexMacs), (mac) => prefix + mac),
    );
    const found = new Map<string, AppStateEntry>();
    for (const [id, entry] of stored) {
      if (entry.generation === generation) {
        found.set(id.slice(prefix.length), entry);
      }
    }
    return found;
  }

  /** one write, so that the version always fits the entries */
  async save(
    collection: AppStateCollection,
    version: AppStateVersion,
    entries: ReadonlyMap<string, AppStateEntry | null>,
  ) {
    const scope = `${this.ownJid}|${collection}`;
    await this.sock.auth.keys.set({
      "app-state-entry": Object.fromEntries(
        Array.from(entries, ([mac, entry]) => [`${scope}|${mac}`, entry]),
      ),
      "app-state-version": { [scope]: version },
    });
  }

  /** the next sync starts with a snapshot again */
  async forget(collection: AppStateCollection) {
    await this.sock.auth.keys.set({
      "app-state-version": { [`${this.ownJid}|${collection}`]: null },
    });
  }
}

export const hashOf = ({ hash }: AppStateVersion) =>
  Buffer.from(hash, "base64");
