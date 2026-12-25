import Long from "long";
import type { WAMessage } from "../../defaults";
import {
  isBroadcastJid,
  isGroupJid,
  isUserJid,
  jidNormalizedUser,
  resolveMessageStore,
  type ListMessagesOptions,
  type MessageStore,
} from "../../utils";
import type { Socket } from "../socket";
import { BotSecrets } from "./secrets";
import type { IncomingMessage } from "./types";

export const toWAMessage = ({
  key,
  message,
  pushName,
  timestamp,
}: IncomingMessage): WAMessage => {
  const { id, remoteJid, fromMe, senderJid } = key;
  const participant =
    isGroupJid(remoteJid) || isBroadcastJid(remoteJid)
      ? jidNormalizedUser(senderJid)
      : undefined;
  return {
    key: { id, remoteJid, fromMe, participant },
    message,
    messageTimestamp: Long.fromNumber(timestamp, true),
    participant,
    pushName,
  };
};

export class MessageArchive {
  private readonly secrets = new BotSecrets();
  private readonly store: MessageStore | undefined;

  constructor(
    private readonly sock: Socket,
    private readonly onAdded: (id: string) => void,
  ) {
    this.store = resolveMessageStore(sock.config);
  }

  get savesMessages() {
    return this.store !== undefined;
  }

  async add(messages: readonly WAMessage[]) {
    if (!messages.length) {
      return;
    }
    for (const message of messages) {
      this.secrets.remember(message);
    }
    try {
      await this.store?.save(messages);
    } catch (error) {
      this.sock.reportError(error);
    }
    for (const { key } of messages) {
      if (key?.id) {
        this.onAdded(key.id);
      }
    }
  }

  async get(chat: string, id: string): Promise<WAMessage | undefined> {
    if (!this.store) {
      return undefined;
    }
    const chats = await this.addressesOf(chat);
    const found = await this.store.find(id);
    return found.find(({ key }) => chats.includes(key?.remoteJid ?? ""));
  }

  async list(
    chat: string,
    options?: ListMessagesOptions,
  ): Promise<WAMessage[]> {
    if (!this.store) {
      return [];
    }
    return this.store.list(await this.addressesOf(chat), options);
  }

  async botSecrets(id: string): Promise<readonly Buffer[]> {
    const known = this.secrets.get(id);
    if (known.length || !this.store) {
      return known;
    }
    for (const message of await this.store.find(id)) {
      this.secrets.remember(message);
    }
    return this.secrets.get(id);
  }

  async close() {
    await this.store?.close?.();
  }

  private async addressesOf(chat: string) {
    const jid = isUserJid(chat) ? jidNormalizedUser(chat) : chat;
    const alternate = await this.sock.lidMapping.getAlternate(jid);
    return alternate ? [jid, alternate] : [jid];
  }
}
