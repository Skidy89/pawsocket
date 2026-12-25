import {
  isKeyValue,
  type SignalKeyStore,
  type SignalKeyType,
  type SignalKeyTypes,
} from "./login";

const CACHED_ELSEWHERE = new Set<string>([
  "device-list",
  "group-info",
  // there can be thousands, which would push out the keys messages need
  "app-state-entry",
]);

const cacheKey = (type: string, id: string) => `${type}\u0000${id}`;

/**
 * The `CachedKeys` feature: an LRU of recently used keys in front of a store.
 * Writes go through to the store, so the cache never holds anything the store
 * doesn't.
 */
export const withCachedKeys = (
  store: SignalKeyStore,
  maxEntries: number,
): SignalKeyStore & { clear(): void } => {
  const cache = new Map<string, unknown>();

  const remember = (key: string, value: unknown) => {
    cache.delete(key);
    cache.set(key, value);
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next();
      if (oldest.done) {
        break;
      }
      cache.delete(oldest.value);
    }
  };

  return {
    clear() {
      cache.clear();
    },
    async get<T extends SignalKeyType>(type: T, ids: string[]) {
      if (CACHED_ELSEWHERE.has(type)) {
        return store.get(type, ids);
      }
      const out = new Map<string, SignalKeyTypes[T]>();
      const missing: string[] = [];
      for (const id of ids) {
        const key = cacheKey(type, id);
        const value = cache.get(key);
        if (isKeyValue(type, value)) {
          remember(key, value); // mark as recently used
          out.set(id, value);
        } else {
          missing.push(id);
        }
      }
      if (missing.length) {
        const fetched = await store.get(type, missing);
        for (const [id, value] of fetched) {
          remember(cacheKey(type, id), value);
          out.set(id, value);
        }
      }
      return out;
    },
    async set(data) {
      await store.set(data);
      for (const [type, entries] of Object.entries(data)) {
        if (CACHED_ELSEWHERE.has(type)) {
          continue;
        }
        for (const [id, value] of Object.entries(entries)) {
          const key = cacheKey(type, id);
          if (value === null || value === undefined) {
            cache.delete(key);
          } else {
            remember(key, value);
          }
        }
      }
    },
  };
};
