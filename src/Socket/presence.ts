import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  getChild,
  isGroupJid,
  isUserJid,
  jidNormalizedUser,
  unixTimestampSeconds,
} from "../utils";
import { isIgnoredJid } from "./messages/ignored";
import type { Socket } from "./socket";

export type ChatState = "composing" | "recording" | "paused";

export type PresenceUpdate =
  | {
      type: "availability";
      jid: string;
      isOnline: boolean;
      lastSeen?: number;
    }
  | { type: "group-online"; jid: string; count: number }
  | {
      type: "chat-state";
      jid: string;
      participant: string;
      state: ChatState;
    };

const userOrGroup = (jid: string) =>
  isUserJid(jid) ? jidNormalizedUser(jid) : jid;

const lastSeenOf = (last: string | undefined) => {
  if (last === undefined) {
    return unixTimestampSeconds();
  }
  const seconds = Number(last);
  return seconds > 0 ? seconds : undefined;
};

const parsePresence = ({ attrs }: BinaryNode): PresenceUpdate | undefined => {
  const { from, type, count, last } = attrs;
  if (!from) {
    return undefined;
  }
  const isOnline = type !== "unavailable";
  if (isGroupJid(from)) {
    const online = isOnline ? Number(count) : 0;
    return Number.isInteger(online)
      ? { type: "group-online", jid: from, count: online }
      : undefined;
  }
  if (!isUserJid(from)) {
    return undefined;
  }
  return {
    type: "availability",
    jid: jidNormalizedUser(from),
    isOnline,
    lastSeen: isOnline ? undefined : lastSeenOf(last),
  };
};

const stateOf = (node: BinaryNode): ChatState | undefined => {
  const composing = getChild(node, "composing");
  if (composing) {
    return composing.attrs["media"] === "audio" ? "recording" : "composing";
  }
  return getChild(node, "paused") && "paused";
};

const parseChatState = (node: BinaryNode): PresenceUpdate | undefined => {
  const { from, participant } = node.attrs;
  const state = stateOf(node);
  if (!from || !state) {
    return undefined;
  }
  const jid = userOrGroup(from);
  return {
    type: "chat-state",
    jid,
    participant: participant ? jidNormalizedUser(participant) : jid,
    state,
  };
};

const chatStateNode = (state: ChatState): BinaryNode => {
  if (state === "paused") {
    return { tag: "paused", attrs: {} };
  }
  return {
    tag: "composing",
    attrs: state === "recording" ? { media: "audio" } : {},
  };
};

export class Presence {
  private readonly subscribed = new Set<string>();
  private isOnline: boolean | undefined;

  constructor(private readonly sock: Socket) {}

  register() {
    this.sock.onNode({ tag: "presence" }, (node) =>
      this.handOut(parsePresence(node)),
    );
    this.sock.onNode({ tag: "chatstate" }, (node) =>
      this.handOut(parseChatState(node)),
    );
  }

  async setOnline(isOnline: boolean) {
    await this.sock.whileOpen(async () => this.sendAvailability(isOnline));
    this.isOnline = isOnline;
  }

  async setChatState(jid: string, state: ChatState) {
    await this.sock.whileOpen(async () =>
      this.sock.sendNode({
        tag: "chatstate",
        attrs: { to: userOrGroup(jid) },
        content: [chatStateNode(state)],
      }),
    );
  }

  async subscribe(jid: string) {
    const chat = userOrGroup(jid);
    if (!isUserJid(chat) && !isGroupJid(chat)) {
      throw new Error(`Cannot subscribe to the presence of ${jid}`);
    }
    await this.sock.whileOpen(async () => this.sendSubscribe(chat));
    this.subscribed.add(chat);
  }

  unsubscribe(jid: string) {
    this.subscribed.delete(userOrGroup(jid));
  }

  async restore() {
    if (this.isOnline !== undefined) {
      this.sendAvailability(this.isOnline);
    }
    await Promise.all(
      Array.from(this.subscribed, async (jid) => this.sendSubscribe(jid)),
    );
  }

  private sendAvailability(isOnline: boolean) {
    const attrs: Record<string, string> = {
      type: isOnline ? "available" : "unavailable",
    };
    const name = this.sock.auth.creds.me?.name;
    if (name) {
      attrs["name"] = name;
    }
    this.sock.sendNode({ tag: "presence", attrs });
  }

  private async sendSubscribe(chat: string) {
    const { tcTokens } = this.sock;
    const isUser = isUserJid(chat);
    const to = isUser ? await tcTokens.resolveTokenJid(chat) : chat;
    const content = isUser ? await tcTokens.storeFromJid(chat) : undefined;
    this.sock.sendNode({
      tag: "presence",
      attrs: { type: "subscribe", to },
      content,
    });
  }

  private handOut(update: PresenceUpdate | undefined) {
    if (!update || isIgnoredJid(this.sock, update.jid)) {
      return;
    }
    this.sock.emit("presence", update);
  }
}
