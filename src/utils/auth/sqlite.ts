import { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import path from "node:path";

import { decodeCreds, encodeCreds, isSignalKeyType, keyCodecs } from "./codec";
import {
  initAuthCreds,
  type AuthState,
  type SignalKeyData,
  type SignalKeyType,
  type SignalKeyTypes,
} from "./login";

const MIN_TRANSACTION_READS = 8;
/** what SQLite adds to the name of the file for the others it makes */
const FILE_SUFFIXES = ["", "-wal", "-shm"];

/** the sessions in use: two sockets with the same one would corrupt it */
const inUse = new Set<string>();

const sessionKey = (file: string) => {
  const full = path.resolve(file);
  return process.platform === "win32" ? full.toLowerCase() : full;
};

export const makeSqliteAuthState = (file: string): AuthState => {
  const key = file === ":memory:" ? undefined : sessionKey(file);
  if (key && inUse.has(key)) {
    throw new Error(
      `The session in ${file} is in use by another socket. Give each socket its own \`id\`, or call \`end()\` on the other one first`,
    );
  }
  const db = new Database(file, { create: true });
  const deleteFiles = async () => {
    if (!key) {
      return;
    }
    for (const suffix of FILE_SUFFIXES) {
      // on Windows, an antivirus may hold on to it for a moment
      await rm(`${file}${suffix}`, { force: true, maxRetries: 5 });
    }
  };
  try {
    const state = openAuthState(db, deleteFiles, () => {
      if (key) {
        inUse.delete(key);
      }
    });
    if (key) {
      inUse.add(key);
    }
    return state;
  } catch (error) {
    db.close();
    throw error;
  }
};

const openAuthState = (
  db: Database,
  deleteFiles: () => Promise<void>,
  onClosed: () => void,
): AuthState => {
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");
  db.run("PRAGMA wal_autocheckpoint = 4000");
  db.run("PRAGMA cache_size = 10000");
  db.run(`
    CREATE TABLE IF NOT EXISTS creds (
      id TEXT PRIMARY KEY,
      value BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS keys (
      type TEXT NOT NULL,
      id TEXT NOT NULL,
      value BLOB NOT NULL,
      PRIMARY KEY (type, id)
    );
  `);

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
  if (!stored) {
    writeCreds.run("creds", encodeCreds(creds));
  }

  const setBucket = <T extends SignalKeyType>(
    type: T,
    entries: Record<string, SignalKeyTypes[T] | null | undefined> | undefined,
  ) => {
    for (const [id, value] of Object.entries(entries ?? {})) {
      if (value === null || value === undefined) {
        deleteKey.run(type, id);
      } else {
        writeKey.run(type, id, keyCodecs[type].encode(value));
      }
    }
  };
  const setKeys = db.transaction((data: SignalKeyData) => {
    for (const [type, entries] of Object.entries(data)) {
      if (!isSignalKeyType(type)) {
        throw new Error(`Unknown key type "${type}"`);
      }
      setBucket(type, entries);
    }
  });

  let closed = false;
  const ensureOpen = () => {
    if (closed) {
      throw new Error("SQLite auth store is closed");
    }
  };

  return {
    creds,
    keys: {
      async get<T extends SignalKeyType>(type: T, ids: string[]) {
        ensureOpen();
        const out = new Map<string, SignalKeyTypes[T]>();
        const read = () => {
          for (const id of ids) {
            const row = readKey.get(type, id);
            if (row) {
              out.set(id, keyCodecs[type].decode(row.value));
            }
          }
        };
        // outside a transaction, SQLite locks the file again for every read
        if (ids.length >= MIN_TRANSACTION_READS) {
          db.transaction(read)();
        } else {
          read();
        }
        return out;
      },
      async set(data) {
        ensureOpen();
        setKeys(data);
      },
    },
    async saveCreds() {
      ensureOpen();
      writeCreds.run("creds", encodeCreds(creds));
    },
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      db.close();
      onClosed();
    },
    async remove() {
      // once closed, another socket may be using the file
      ensureOpen();
      closed = true;
      try {
        db.close();
        await deleteFiles();
      } finally {
        onClosed();
      }
    },
  };
};
