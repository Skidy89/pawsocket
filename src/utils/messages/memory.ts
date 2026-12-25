import { fromValue, toRow, type MessageRow } from "./codec";
import { DEFAULT_LIST_LIMIT, type MessageStore } from "./types";

const rowKey = ({ chat, id, fromMe, participant }: MessageRow) =>
  `${chat}\u0000${fromMe ? 1 : 0}\u0000${participant}\u0000${id}`;

export const makeMemoryMessageStore = (maxMessages: number): MessageStore => {
  const rows = new Map<string, MessageRow>();
  const byId = new Map<string, Set<string>>();

  const remove = (key: string) => {
    const row = rows.get(key);
    if (!row) {
      return;
    }
    rows.delete(key);
    const keys = byId.get(row.id);
    keys?.delete(key);
    if (!keys?.size) {
      byId.delete(row.id);
    }
  };

  const add = (row: MessageRow) => {
    const key = rowKey(row);
    remove(key);
    rows.set(key, row);
    const keys = byId.get(row.id);
    if (keys) {
      keys.add(key);
    } else {
      byId.set(row.id, new Set([key]));
    }
    if (rows.size <= maxMessages) {
      return;
    }
    const oldest = rows.keys().next();
    if (!oldest.done) {
      remove(oldest.value);
    }
  };

  return {
    async save(messages) {
      for (const message of messages) {
        const row = toRow(message);
        if (row) {
          add(row);
        }
      }
    },
    async find(id) {
      return [...(byId.get(id) ?? [])].flatMap((key) => {
        const row = rows.get(key);
        return row ? [fromValue(row.value)] : [];
      });
    },
    async list(chats, { limit = DEFAULT_LIST_LIMIT, before = Infinity } = {}) {
      return [...rows.values()]
        .filter((row) => chats.includes(row.chat) && row.timestamp < before)
        .toSorted((a, b) => b.timestamp - a.timestamp)
        .slice(0, limit)
        .map(({ value }) => fromValue(value));
    },
  };
};
