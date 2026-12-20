import { WriteBatcher } from "../write-batcher";
import type { AuthState, SignalKeyData } from "./login";

const merge = (items: readonly SignalKeyData[]): SignalKeyData => {
  const [first, ...others] = items;
  if (first && !others.length) return first;
  const merged = new Map<string, Map<string, unknown>>();
  for (const item of items) {
    for (const [type, entries] of Object.entries(item)) {
      const bucket = merged.get(type) ?? new Map<string, unknown>();
      for (const [id, value] of Object.entries(entries)) bucket.set(id, value);
      merged.set(type, bucket);
    }
  }
  return Object.fromEntries(
    Array.from(merged, ([type, bucket]) => [type, Object.fromEntries(bucket)]),
  ) as SignalKeyData;
};

export const withBatchedWrites = (base: AuthState): AuthState => {
  const writes = new WriteBatcher<SignalKeyData>((items) =>
    base.keys.set(merge(items)),
  );
  return {
    creds: base.creds,
    keys: {
      get: (type, ids) => base.keys.get(type, ids),
      set: (data) => writes.add(data),
    },
    saveCreds: () => base.saveCreds(),
    async close() {
      await writes.idle();
      await base.close?.();
    },
  };
};
