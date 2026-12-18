import { Database } from "bun:sqlite";
import { Worker } from "node:worker_threads";

import { decodeCreds, encodeCreds } from "./codec";
import {
  initAuthCreds,
  type AuthState,
  type SignalKeyData,
  type SignalKeyType,
  type SignalKeyTypes,
} from "./login";
import type { WorkerCommand, WorkerResponse } from "./sqlite-worker";

type PendingRequest = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
};

/** keeps creds and signal keys in one SQLite file as protobuf, so a session survives restarts */
export const makeSqliteAuthState = (path: string): AuthState => {
  const db = new Database(path, { create: true });
  let creds;
  try {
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

    const readCreds = db.query<{ value: Uint8Array }, [string]>(
      "SELECT value FROM creds WHERE id = ?",
    );
    const writeCreds = db.query(
      "INSERT INTO creds (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value",
    );
    const stored = readCreds.get("creds");
    creds = stored ? decodeCreds(stored.value) : initAuthCreds();
    if (!stored) writeCreds.run("creds", encodeCreds(creds));
  } catch (error) {
    db.close();
    throw error;
  }
  db.close();

  const worker = new Worker(new URL("./sqlite-worker.ts", import.meta.url), {
    workerData: { dbPath: path },
  });
  const pending = new Map<number, PendingRequest>();
  let nextId = 0;
  let closing = false;
  let closed = false;

  const rejectPending = (error: Error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };

  worker.on("message", (response: WorkerResponse) => {
    const request = pending.get(response.id);
    if (!request) return;
    pending.delete(response.id);
    if (response.error !== undefined) request.reject(new Error(response.error));
    else request.resolve(response.result);
  });
  worker.on("error", (error) =>
    rejectPending(error instanceof Error ? error : new Error(String(error))),
  );
  worker.on("exit", (code) => {
    if (!closing) {
      rejectPending(
        new Error(`SQLite auth worker exited unexpectedly (${code})`),
      );
    }
  });

  const send = <T>(command: WorkerCommand): Promise<T> => {
    if (closed || (closing && command.op !== "close")) {
      return Promise.reject(new Error("SQLite auth worker is closed"));
    }
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: (result) => resolve(result as T),
        reject,
      });
      worker.postMessage({ ...command, id });
    });
  };

  let initializationError: unknown;
  const ready = send<Uint8Array>({
    op: "initialize",
    initialCreds: encodeCreds(creds),
  }).then(
    () => undefined,
    (error: unknown) => {
      initializationError = error;
    },
  );
  const ensureReady = async () => {
    await ready;
    if (initializationError) throw initializationError;
  };

  return {
    creds,
    keys: {
      async get<T extends SignalKeyType>(type: T, ids: string[]) {
        await ensureReady();
        const rows = await send<
          Array<{ id: string; value: SignalKeyTypes[T] }>
        >({
          op: "get",
          type,
          ids,
        });
        const out: Record<string, SignalKeyTypes[T]> = {};
        for (const { id, value } of rows) out[id] = value;
        return out;
      },
      async set(data: SignalKeyData) {
        await ensureReady();
        await send<void>({ op: "set", data });
      },
    },
    async saveCreds() {
      await ensureReady();
      await send<void>({ op: "save-creds", value: encodeCreds(creds) });
    },
    async close() {
      if (closed) return;
      closing = true;
      try {
        await ensureReady();
        await send<void>({ op: "close" });
      } finally {
        closed = true;
        await worker.terminate();
      }
    },
  };
};
