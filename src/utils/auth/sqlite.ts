import { Database } from "bun:sqlite";
import { BufferJSON } from "../buffer-json";
import { initAuthCreds, type AuthCreds, type AuthState } from "./login";

/** keeps creds and signal keys in one SQLite file, so a session survives restarts */
export const makeSqliteAuthState = (path: string): AuthState => {
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(
    "CREATE TABLE IF NOT EXISTS creds (id TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS keys (type TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (type, id))",
  );

  const readCreds = db.query<{ value: string }, [string]>(
    "SELECT value FROM creds WHERE id = ?",
  );
  const writeCreds = db.query(
    "INSERT INTO creds (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value",
  );
  const readKey = db.query<{ value: string }, [string, string]>(
    "SELECT value FROM keys WHERE type = ? AND id = ?",
  );
  const writeKey = db.query(
    "INSERT INTO keys (type, id, value) VALUES (?, ?, ?) ON CONFLICT(type, id) DO UPDATE SET value = excluded.value",
  );
  const deleteKey = db.query("DELETE FROM keys WHERE type = ? AND id = ?");

  const stored = readCreds.get("creds");
  const creds: AuthCreds = stored
    ? BufferJSON.parse<AuthCreds>(stored.value)
    : initAuthCreds();

  const saveCreds = async () => {
    writeCreds.run("creds", BufferJSON.stringify(creds));
  };
  if (!stored) writeCreds.run("creds", BufferJSON.stringify(creds));

  const setKeys = db.transaction(
    (data: Record<string, Record<string, unknown>>) => {
      for (const [type, entries] of Object.entries(data)) {
        for (const [id, value] of Object.entries(entries)) {
          if (value === null || value === undefined) deleteKey.run(type, id);
          else writeKey.run(type, id, BufferJSON.stringify(value));
        }
      }
    },
  );

  return {
    creds,
    keys: {
      async get<T>(type: string, ids: string[]) {
        const out: Record<string, T> = {};
        for (const id of ids) {
          const row = readKey.get(type, id);
          if (row) out[id] = BufferJSON.parse<T>(row.value);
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
