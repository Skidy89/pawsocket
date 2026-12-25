import type { WAMessage } from "../../defaults";
import { WriteBatcher } from "../write-batcher";
import type { MessageStore } from "./types";

export const withBatchedSaves = (store: MessageStore): MessageStore => {
  const writes = new WriteBatcher<readonly WAMessage[]>(async (items) =>
    store.save(items.flat()),
  );
  return {
    save: async (messages) => writes.add(messages),
    find: async (id) => store.find(id),
    list: async (chats, options) => store.list(chats, options),
    async close() {
      await writes.idle();
      await store.close?.();
    },
  };
};
