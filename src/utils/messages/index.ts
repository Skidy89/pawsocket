import type { ResolvedConfig } from "../../config";
import { withBatchedSaves } from "./batched-writes";
import { makeMemoryMessageStore } from "./memory";
import { makeSqliteMessageStore } from "./sqlite";
import type { MessageStore } from "./types";

export { withBatchedSaves } from "./batched-writes";
export { makeMemoryMessageStore } from "./memory";
export { makeSqliteMessageStore } from "./sqlite";
export type { ListMessagesOptions, MessageStore } from "./types";

export const resolveMessageStore = (
  config: ResolvedConfig,
): MessageStore | undefined => {
  if (!config.features.has("saveMessages")) return undefined;
  const store =
    config.messageStore ??
    (config.authType === "sqlite"
      ? makeSqliteMessageStore(config.messagesPath)
      : makeMemoryMessageStore(config.maxMemoryMessages));
  return config.features.has("BatchedWrites") ? withBatchedSaves(store) : store;
};
