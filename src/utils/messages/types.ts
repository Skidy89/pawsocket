import type { WAMessage } from "../../defaults";

export interface ListMessagesOptions {
  limit?: number;
  before?: number;
}

export interface MessageStore {
  save(messages: readonly WAMessage[]): Promise<void>;
  find(id: string): Promise<WAMessage[]>;
  list(
    chats: readonly string[],
    options?: ListMessagesOptions,
  ): Promise<WAMessage[]>;
  close?(): Promise<void>;
}

export const DEFAULT_LIST_LIMIT = 50;
