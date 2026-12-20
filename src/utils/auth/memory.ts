import {
  initAuthCreds,
  type AuthState,
  type SignalKeyType,
  type SignalKeyTypes,
} from "./login";

export const makeMemoryAuthState = (): AuthState => {
  const keys = new Map<string, Map<string, unknown>>();

  return {
    creds: initAuthCreds(),
    keys: {
      async get<T extends SignalKeyType>(type: T, ids: string[]) {
        const bucket = keys.get(type);
        const out = new Map<string, SignalKeyTypes[T]>();
        for (const id of ids) {
          const value = bucket?.get(id);
          if (value !== undefined) out.set(id, value as SignalKeyTypes[T]);
        }
        return out;
      },
      async set(data) {
        for (const [type, entries] of Object.entries(data)) {
          let bucket = keys.get(type);
          if (!bucket) keys.set(type, (bucket = new Map()));
          for (const [id, value] of Object.entries(entries)) {
            if (value === null || value === undefined) bucket.delete(id);
            else bucket.set(id, value);
          }
        }
      },
    },
    async saveCreds() {},
  };
};
