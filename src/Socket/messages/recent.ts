import { LRUCache } from "lru-cache";
import * as proto from "../../../WAProto";
import type { Socket } from "../socket";

const MAX_RECENT_MESSAGES = 1_000;

export interface SentMessage {
  id: string;
  chat: string;
  message: proto.Message;
  /** `performance.now()` when it was encrypted; undefined if that was before a restart */
  sentAt: number | undefined;
}

interface Saved {
  chat: string;
  /** encoded, so that later changes to the caller's object don't get in */
  content: Uint8Array;
  sentAt: number;
}

/** What we sent lately, in case a device can't read it and asks for it again. */
export class RecentMessages {
  private readonly byId = new LRUCache<string, Saved>({
    maxSize: MAX_RECENT_MESSAGES,
    sizeCalculation: () => 1,
  });

  constructor(private readonly sock: Socket) {}

  /** `content` is the encoded message, without padding */
  add(id: string, chat: string, content: Uint8Array) {
    this.byId.set(id, { chat, content, sentAt: performance.now() });
  }

  /** `chat` is where to look in the message store, for what is no longer in memory */
  async find(id: string, chat: string): Promise<SentMessage | undefined> {
    const saved = this.byId.get(id);
    if (saved) {
      return {
        id,
        chat: saved.chat,
        message: proto.Message.decode(saved.content),
        sentAt: saved.sentAt,
      };
    }
    const stored = await this.sock.messages.archive.get(chat, id);
    if (!stored?.key?.fromMe || !stored.key.remoteJid || !stored.message) {
      return undefined;
    }
    return {
      id,
      chat: stored.key.remoteJid,
      message: stored.message,
      sentAt: undefined,
    };
  }
}
