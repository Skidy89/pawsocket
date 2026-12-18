import { Database } from "bun:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { isSignalKeyType, keyCodecs } from "./codec";
import type { SignalKeyData, SignalKeyType, SignalKeyTypes } from "./login";

const port = parentPort;
if (!port) throw new Error("SQLite auth worker must run in a worker thread");

const { dbPath } = workerData as { dbPath: string };
const db = new Database(dbPath, { create: true });
db.run("PRAGMA journal_mode = WAL");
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

export type WorkerCommand =
  | { op: "initialize"; initialCreds: Uint8Array }
  | { op: "get"; type: SignalKeyType; ids: string[] }
  | { op: "set"; data: SignalKeyData }
  | { op: "save-creds"; value: Uint8Array }
  | { op: "clear" }
  | {
      op: "list";
      type: SignalKeyType;
      after: string | null;
      includeValues: boolean;
    }
  | { op: "close" };

type WorkerRequest = WorkerCommand & { id: number };

export type WorkerResponse = { id: number; result?: unknown; error?: string };

const statements = {
  credsSelect: db.query<{ value: Uint8Array }, [string]>(
    "SELECT value FROM creds WHERE id = ?",
  ),
  credsUpsert: db.query(
    "INSERT INTO creds (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value",
  ),
  keySelect: db.query<{ value: Uint8Array }, [string, string]>(
    "SELECT value FROM keys WHERE type = ? AND id = ?",
  ),
  keyUpsert: db.query(
    "INSERT INTO keys (type, id, value) VALUES (?, ?, ?) ON CONFLICT(type, id) DO UPDATE SET value = excluded.value",
  ),
  keyDelete: db.query("DELETE FROM keys WHERE type = ? AND id = ?"),
  keyList: db.query<
    { id: string; value: Uint8Array },
    [string, string | null, string | null]
  >(
    "SELECT id, value FROM keys WHERE type = ? AND (? IS NULL OR id > ?) ORDER BY id LIMIT 100",
  ),
  keyListIds: db.query<{ id: string }, [string, string | null, string | null]>(
    "SELECT id FROM keys WHERE type = ? AND (? IS NULL OR id > ?) ORDER BY id LIMIT 100",
  ),
  clearKeys: db.query("DELETE FROM keys"),
};

const setKeys = db.transaction((data: SignalKeyData) => {
  for (const [category, entries] of Object.entries(data)) {
    if (!isSignalKeyType(category))
      throw new Error(`Unknown key type "${category}"`);
    setBucket(category, entries);
  }
});

function setBucket<T extends SignalKeyType>(
  type: T,
  entries: Record<string, SignalKeyTypes[T] | null> | undefined,
) {
  for (const [id, value] of Object.entries(entries ?? {})) {
    if (value === null || value === undefined)
      statements.keyDelete.run(type, id);
    else statements.keyUpsert.run(type, id, keyCodecs[type].encode(value));
  }
}

function listRows(
  type: SignalKeyType,
  after: string | null,
  includeValues: boolean,
) {
  if (!includeValues) {
    return statements.keyListIds.all(type, after, after).map(({ id }) => id);
  }
  return statements.keyList.all(type, after, after).map(({ id, value }) => ({
    id,
    value: keyCodecs[type].decode(value),
  }));
}

function respond(request: WorkerRequest): WorkerResponse {
  switch (request.op) {
    case "initialize": {
      const row = statements.credsSelect.get("creds");
      if (row) return { id: request.id, result: row.value };
      statements.credsUpsert.run("creds", request.initialCreds);
      return { id: request.id, result: request.initialCreds };
    }
    case "get": {
      const decode = keyCodecs[request.type].decode;
      const result: Array<{
        id: string;
        value: SignalKeyTypes[typeof request.type];
      }> = [];
      for (const id of request.ids) {
        const row = statements.keySelect.get(request.type, id);
        if (row) result.push({ id, value: decode(row.value) });
      }
      return { id: request.id, result };
    }
    case "set":
      setKeys(request.data);
      return { id: request.id };
    case "save-creds":
      statements.credsUpsert.run("creds", request.value);
      return { id: request.id };
    case "clear":
      statements.clearKeys.run();
      return { id: request.id };
    case "list":
      return {
        id: request.id,
        result: listRows(request.type, request.after, request.includeValues),
      };
    case "close":
      db.close();
      return { id: request.id };
  }
}

port.on("message", (request: WorkerRequest) => {
  try {
    port.postMessage(respond(request));
  } catch (error) {
    port.postMessage({
      id: request.id,
      error: error instanceof Error ? error.message : String(error),
    } satisfies WorkerResponse);
  }
});
