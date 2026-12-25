import { Database } from "bun:sqlite";
import type { WAMessage } from "../../defaults";
import { fromValue, toRow } from "./codec";
import { DEFAULT_LIST_LIMIT, type MessageStore } from "./types";

interface ValueRow {
  value: Uint8Array;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS messages (
    chat TEXT NOT NULL,
    id TEXT NOT NULL,
    from_me INTEGER NOT NULL,
    participant TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    value BLOB NOT NULL,
    PRIMARY KEY (id, chat, from_me, participant)
  );
  CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat, timestamp);
`;

const openMessageStore = (db: Database): MessageStore => {
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");
  db.run("PRAGMA busy_timeout = 5000");
  // each checkpoint stops us for some 20 ms; the default is every 1000 pages
  db.run("PRAGMA wal_autocheckpoint = 4000");
  db.run(SCHEMA);

  const write = db.query(`
    INSERT INTO messages (chat, id, from_me, participant, timestamp, value)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET
      timestamp = excluded.timestamp,
      value = excluded.value
  `);
  const readById = db.query<ValueRow, [string]>(
    "SELECT value FROM messages WHERE id = ?",
  );
  const readByChat = db.query<ValueRow, [string, number, number]>(`
    SELECT value FROM messages
    WHERE chat IN (SELECT value FROM json_each(?)) AND timestamp < ?
    ORDER BY timestamp DESC
    LIMIT ?
  `);
  const writeAll = db.transaction((messages: readonly WAMessage[]) => {
    for (const message of messages) {
      const row = toRow(message);
      if (!row) {
        continue;
      }
      const { chat, id, fromMe, participant, timestamp, value } = row;
      write.run(chat, id, fromMe ? 1 : 0, participant, timestamp, value);
    }
  });

  let closed = false;
  const ensureOpen = () => {
    if (closed) {
      throw new Error("SQLite message store is closed");
    }
  };

  return {
    async save(messages) {
      ensureOpen();
      writeAll(messages);
    },
    async find(id) {
      ensureOpen();
      return readById.all(id).map(({ value }) => fromValue(value));
    },
    async list(chats, options = {}) {
      ensureOpen();
      const { limit = DEFAULT_LIST_LIMIT, before } = options;
      return readByChat
        .all(JSON.stringify(chats), before ?? Number.MAX_SAFE_INTEGER, limit)
        .map(({ value }) => fromValue(value));
    },
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      db.close();
    },
  };
};

export const makeSqliteMessageStore = (path: string): MessageStore => {
  const db = new Database(path, { create: true });
  try {
    return openMessageStore(db);
  } catch (error) {
    db.close();
    throw error;
  }
};
