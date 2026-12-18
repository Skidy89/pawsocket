import type { SignalKeyStore, SignalKeyType, SignalKeyTypes } from "./login";

/**
 * The `CachedKeys` feature: an LRU of recently used keys in front of a store.
 * Writes go through to the store, so the cache never holds anything the store
 * doesn't.
 */
export const withCachedKeys = (
  store: SignalKeyStore,
  maxEntries: number,
): SignalKeyStore => {
  const cache = new Map<string, unknown>();
  const cacheKey = (type: string, id: string) => `${type}\u0000${id}`;

  const remember = (key: string, value: unknown) => {
    cache.delete(key);
    cache.set(key, value);
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
  };

  return {
    async get<T extends SignalKeyType>(type: T, ids: string[]) {
      const out: Record<string, SignalKeyTypes[T]> = {};
      const missing: string[] = [];
      for (const id of ids) {
        const key = cacheKey(type, id);
        if (cache.has(key)) {
          const value = cache.get(key);
          remember(key, value); // mark as recently used
          out[id] = value as SignalKeyTypes[T];
        } else {
          missing.push(id);
        }
      }
      if (missing.length) {
        const fetched = await store.get(type, missing);
        for (const [id, value] of Object.entries(fetched)) {
          remember(cacheKey(type, id), value);
          out[id] = value;
        }
      }
      return out;
    },
    async set(data) {
      await store.set(data);
      for (const [type, entries] of Object.entries(data)) {
        for (const [id, value] of Object.entries(entries)) {
          const key = cacheKey(type, id);
          if (value === null || value === undefined) cache.delete(key);
          else remember(key, value);
        }
      }
    },
  };
};
