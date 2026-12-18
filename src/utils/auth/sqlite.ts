import { Database } from "bun:sqlite";

import { decodeCreds, encodeCreds, isSignalKeyType, keyCodecs } from "./codec";
import {
  initAuthCreds,
  type AuthState,
  type SignalKeyData,
  type SignalKeyType,
  type SignalKeyTypes,
} from "./login";

/** `PRAGMA user_version`: 0 held JSON text, 1 holds protobuf (AuthProto) */


const encodeKey = <T extends SignalKeyType>(
  type: T,
  value: SignalKeyTypes[T],
) => keyCodecs[type].encode(value);



/** keeps creds and signal keys in one SQLite file as protobuf, so a session survives restarts */
export const makeSqliteAuthState = (path: string): AuthState => {
  const db = new Database(path, { create: true });
  try {
    db.run("PRAGMA journal_mode = WAL");

  } catch (error) {
    db.close();
    throw error;
  }

  const readCreds = db.query<{ value: Uint8Array }, [string]>(
    "SELECT value FROM creds WHERE id = ?",
  );
  const writeCreds = db.query(
    "INSERT INTO creds (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value",
  );
  const readKey = db.query<{ value: Uint8Array }, [string, string]>(
    "SELECT value FROM keys WHERE type = ? AND id = ?",
  );
  const writeKey = db.query(
    "INSERT INTO keys (type, id, value) VALUES (?, ?, ?) ON CONFLICT(type, id) DO UPDATE SET value = excluded.value",
  );
  const deleteKey = db.query("DELETE FROM keys WHERE type = ? AND id = ?");

  const stored = readCreds.get("creds");
  const creds = stored ? decodeCreds(stored.value) : initAuthCreds();
  const saveCreds = async () => {
    writeCreds.run("creds", encodeCreds(creds));
  };
  if (!stored) writeCreds.run("creds", encodeCreds(creds));

  const setBucket = <T extends SignalKeyType>(
    type: T,
    entries: Record<string, SignalKeyTypes[T] | null> | undefined,
  ) => {
    for (const [id, value] of Object.entries(entries ?? {})) {
      if (value === null || value === undefined) deleteKey.run(type, id);
      else writeKey.run(type, id, encodeKey(type, value as SignalKeyTypes[T]));
    }
  };
  const setKeys = db.transaction((data: SignalKeyData) => {
    for (const type of Object.keys(data)) {
      if (!isSignalKeyType(type)) throw new Error(`Unknown key type "${type}"`);
      setBucket(type, data[type]);
    }
  });

  return {
    creds,
    keys: {
      async get(type, ids) {
        const { decode } = keyCodecs[type];
        const out: Record<string, ReturnType<typeof decode>> = {};
        for (const id of ids) {
          const row = readKey.get(type, id);
          if (row) out[id] = decode(row.value);
        }
        return out;
      },
      async set(data) {
        setKeys(data);
      },
    },
    saveCreds,
    async close() {
      db.close();
    },
  };
};
