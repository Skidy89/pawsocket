import type { WAMessage } from "../../defaults";
import { WriteBatcher } from "../write-batcher";
import type { MessageStore } from "./types";

export const withBatchedSaves = (store: MessageStore): MessageStore => {
  const writes = new WriteBatcher<readonly WAMessage[]>((items) =>
    store.save(items.flat()),
  );
  return {
    save: (messages) => writes.add(messages),
    find: (id) => store.find(id),
    list: (chats, options) => store.list(chats, options),
    async close() {
      await writes.idle();
      await store.close?.();
    },
  };
};
