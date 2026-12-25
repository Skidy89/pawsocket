import * as proto from "../../../WAProto";
import {
  longToNumber,
  type AppStateEntry,
  type AppStateVersion,
} from "../../utils";
import type { AppStateCollection } from "./collections";
import {
  decryptMutation,
  encryptMutation,
  indexMacOf,
  isSameMac,
  patchMacOf,
  snapshotMacOf,
  updateHash,
  type AppStateKey,
  type EncryptedMutation,
  type Mutation,
} from "./crypto";
import { AppStateError } from "./errors";
import { hashOf, newVersion, toEntry, type AppStateStore } from "./store";

const { SET, REMOVE } = proto.SyncdMutation_SyncdOperation;

/** what a collection becomes, not stored yet */
export interface Step {
  version: AppStateVersion;
  /** by index MAC; `null` for what is gone */
  entries: Map<string, AppStateEntry | null>;
  mutations: EncryptedMutation[];
}

export interface OutgoingStep extends Step {
  patch: Uint8Array;
}

const keyOf = (
  keys: ReadonlyMap<string, AppStateKey>,
  keyId: proto.KeyId | undefined,
): AppStateKey => {
  const key = keys.get(keyId?.id?.toString("hex") ?? "");
  if (!key) {
    throw new AppStateError("App state data without its key");
  }
  return key;
};

const toOperation = (operation: proto.SyncdMutation_SyncdOperation = SET) => {
  if (operation === SET || operation === REMOVE) {
    return operation;
  }
  throw new AppStateError(`Unknown app state operation ${operation}`);
};

/** a patch may remove an index and set it again: then it stays set */
const advance = async (
  store: AppStateStore,
  collection: AppStateCollection,
  current: AppStateVersion,
  mutations: EncryptedMutation[],
): Promise<Step & { hash: Buffer }> => {
  const stored = await store.entries(
    collection,
    current,
    mutations.map(({ indexMac }) => indexMac),
  );
  const sets = new Map<string, EncryptedMutation>();
  const entries = new Map<string, AppStateEntry | null>();
  for (const mutation of mutations) {
    if (mutation.operation === SET) {
      sets.set(mutation.indexMac, mutation);
    } else {
      entries.set(mutation.indexMac, null);
    }
  }
  for (const [indexMac, mutation] of sets) {
    entries.set(indexMac, toEntry(mutation, current.generation));
  }
  const removed: Buffer[] = [];
  for (const entry of stored.values()) {
    removed.push(Buffer.from(entry.valueMac, "base64"));
  }
  const added: Buffer[] = [];
  for (const mutation of sets.values()) {
    added.push(mutation.valueMac);
  }
  const hash = updateHash(hashOf(current), removed, added);
  return {
    hash,
    entries,
    mutations,
    version: {
      version: current.version + 1,
      hash: hash.toString("base64"),
      generation: current.generation,
      isMismatched: current.isMismatched,
    },
  };
};

export const applySnapshot = async (
  store: AppStateStore,
  collection: AppStateCollection,
  snapshot: proto.SyncdSnapshot,
): Promise<Step> => {
  const records = snapshot.records ?? [];
  const keys = await store.keysFor(collection, [
    snapshot.keyId,
    ...records.map(({ keyId }) => keyId),
  ]);
  const step = await advance(
    store,
    collection,
    newVersion(),
    records.map((record) =>
      decryptMutation(keyOf(keys, record.keyId), SET, record),
    ),
  );
  const version = longToNumber(snapshot.version?.version);
  const mac = snapshotMacOf(
    keyOf(keys, snapshot.keyId),
    step.hash,
    version,
    collection,
  );
  if (!isSameMac(snapshot.mac, mac)) {
    throw new AppStateError(`The snapshot of ${collection} has a wrong MAC`);
  }
  step.version.version = version;
  return step;
};

export const applyPatch = async (
  store: AppStateStore,
  collection: AppStateCollection,
  current: AppStateVersion,
  patch: proto.SyncdPatch,
): Promise<Step> => {
  const version = longToNumber(patch.version?.version);
  if (patch.exitCode) {
    const { code, text } = patch.exitCode;
    throw new AppStateError(
      `${collection} was ended by a device: ${longToNumber(code)} ${text ?? ""}`,
    );
  }
  if (version !== current.version + 1) {
    throw new AppStateError(
      `${collection} went from version ${current.version} to ${version}`,
    );
  }
  const received = patch.mutations ?? [];
  const keys = await store.keysFor(collection, [
    patch.keyId,
    ...received.map(({ record }) => record?.keyId),
  ]);
  const key = keyOf(keys, patch.keyId);
  const { snapshotMac } = patch;
  const mutations = received.map(({ operation, record }) =>
    decryptMutation(keyOf(keys, record?.keyId), toOperation(operation), record),
  );
  if (
    !snapshotMac ||
    !isSameMac(
      patch.patchMac,
      patchMacOf(
        key,
        snapshotMac,
        mutations.map(({ valueMac }) => valueMac),
        version,
        collection,
      ),
    )
  ) {
    throw new AppStateError(
      `Patch ${version} of ${collection} has a wrong MAC`,
    );
  }
  const step = await advance(store, collection, current, mutations);
  // like WhatsApp Web, go on: the patch itself is right, as its own MAC shows
  step.version.isMismatched ||= !isSameMac(
    snapshotMac,
    snapshotMacOf(key, step.hash, version, collection),
  );
  return step;
};

/** finds what an index is set to, which may be under an older key */
export const findEntry = async (
  store: AppStateStore,
  collection: AppStateCollection,
  current: AppStateVersion,
  keys: readonly AppStateKey[],
  index: readonly string[],
) => {
  const macs = keys.map((key) => indexMacOf(key, index));
  const stored = await store.entries(collection, current, macs);
  for (const [position, key] of keys.entries()) {
    const entry = stored.get(macs[position] ?? "");
    if (entry) {
      return { key, entry };
    }
  }
  return undefined;
};

const removalOf = (
  index: readonly string[],
  { key, entry }: { key: AppStateKey; entry: AppStateEntry },
) =>
  encryptMutation(key, {
    operation: REMOVE,
    index,
    value: proto.SyncActionValue.decode(Buffer.from(entry.value, "base64")),
    actionVersion: entry.actionVersion,
  });

/** `undefined` if it wouldn't change anything */
export const buildPatch = async (
  store: AppStateStore,
  collection: AppStateCollection,
  current: AppStateVersion,
  changes: readonly Mutation[],
  deviceIndex: number,
): Promise<OutgoingStep | undefined> => {
  const key = await store.activeKey();
  if (!key) {
    throw new Error("Our phone hasn't shared its app state keys with us yet");
  }
  const keys = await store.allKeys();
  const mutations: EncryptedMutation[] = [];
  for (const change of changes) {
    const stored = await findEntry(
      store,
      collection,
      current,
      keys,
      change.index,
    );
    const isRemoval = change.operation === REMOVE;
    if (!isRemoval) {
      mutations.push(encryptMutation(key, change));
    }
    // set with another key, it has another index MAC: the old one has to go
    if (stored && (isRemoval || stored.key.id !== key.id)) {
      mutations.push(removalOf(change.index, stored));
    }
  }
  if (!mutations.length) {
    return undefined;
  }

  const step = await advance(store, collection, current, mutations);
  const { version } = step.version;
  const snapshotMac = snapshotMacOf(key, step.hash, version, collection);
  const patch = proto.SyncdPatch.encode({
    mutations: mutations.map(({ operation, indexMac, blob, keyId }) => ({
      operation,
      record: {
        index: { blob: Buffer.from(indexMac, "base64") },
        value: { blob },
        keyId: { id: Buffer.from(keyId, "hex") },
      },
    })),
    snapshotMac,
    patchMac: patchMacOf(
      key,
      snapshotMac,
      mutations.map(({ valueMac }) => valueMac),
      version,
      collection,
    ),
    keyId: { id: Buffer.from(key.id, "hex") },
    deviceIndex,
    clientDebugData: Buffer.from(
      proto.PatchDebugData.encode({
        isSenderPrimary: false,
        senderPlatform: proto.PatchDebugData_Platform.WEB,
      }).finish(),
    ),
  }).finish();
  return {
    version: step.version,
    entries: step.entries,
    mutations: step.mutations,
    patch,
  };
};
