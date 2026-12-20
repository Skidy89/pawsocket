import type { BinaryNode, PreKeyBundleIn } from "@skidy89/signal-protocol";
import { LRUCache } from "lru-cache";
import {
  areJidsSameUser,
  getChild,
  isGroupJid,
  isUserJid,
  jidNormalizedUser,
  KeyedMutex,
  toError,
} from "../../utils";
import { isMe } from "../lid";
import { parseKeyBundle, resolveAddress } from "../signal";
import type { Socket } from "../socket";
import type { SentMessage } from "./recent";

/** how often a device can get the same message again */
const MAX_RETRIES = 5;
const MAX_TRACKED = 5_000;

interface RetryRequest {
  id: string;
  /** who sent the receipt: a device, or the group it is in */
  from: string;
  /** the device that couldn't read the message */
  device: string;
  chat: string;
  count: number;
  keys: PreKeyBundleIn | undefined;
}

export class RetryRequests {
  private readonly locks = new KeyedMutex();
  private readonly attempts = new LRUCache<string, number>({
    max: MAX_TRACKED,
  });
  private readonly renewedAt = new LRUCache<string, number>({
    max: MAX_TRACKED,
  });

  constructor(private readonly sock: Socket) {}

  async handle(node: BinaryNode) {
    const request = this.parse(node);
    if (!request) return;
    const { current } = await resolveAddress(
      request.device,
      this.sock.lidMapping,
    );
    await this.locks.run(current, () => this.answer(request, current));
  }

  private async answer(request: RetryRequest, address: string) {
    const { id, device, chat, count, keys } = request;
    const sent = await this.sock.sending.recent.find(id, chat);
    if (!sent || !(await this.mayRead(request, sent))) {
      this.sock.logger?.warn("[RETRY] ignored", id, device);
      return;
    }
    const key = `${id} ${address}`;
    const attempt = Math.max(count, (this.attempts.get(key) ?? 0) + 1);
    if (attempt > MAX_RETRIES) {
      this.sock.logger?.warn("[RETRY] gave up", id, device);
      return;
    }
    this.attempts.set(key, attempt);

    const isMended =
      attempt === 1 &&
      sent.sentAt !== undefined &&
      (this.renewedAt.get(address) ?? 0) > sent.sentAt;
    if (keys || !isMended) {
      await this.sock.sessions.renew(device, keys);
      this.renewedAt.set(address, performance.now());
    }
    if (isGroupJid(sent.chat)) {
      await this.sock.sending.keyHolders.shareAgain(device);
    }
    await this.sock.sending.resend(sent, device, attempt);
    this.sock.logger?.log("[RETRY] sent again", id, device, attempt);
  }

  private async mayRead({ from, device }: RetryRequest, { chat }: SentMessage) {
    const { me } = this.sock.auth.creds;
    if (isGroupJid(chat)) {
      if (from !== chat) return false;
      if (isMe(device, me)) return true;
      const { participants } = await this.sock.groups.get(chat);
      return participants.some(
        ({ jid, lid, pn }) =>
          areJidsSameUser(jid, device) ||
          areJidsSameUser(lid, device) ||
          areJidsSameUser(pn, device),
      );
    }
    if (!isUserJid(from)) return false;
    return (
      isMe(device, me) ||
      areJidsSameUser(device, chat) ||
      areJidsSameUser(device, await this.sock.lidMapping.getAlternate(chat))
    );
  }

  private parse(node: BinaryNode): RetryRequest | undefined {
    const { from, participant, recipient } = node.attrs;
    const retry = getChild(node, "retry");
    const id = retry?.attrs["id"] ?? node.attrs["id"];
    const device = participant ?? from;
    if (!retry || !id || !from || !device || !isUserJid(device)) {
      return undefined;
    }
    const isOurs = isMe(from, this.sock.auth.creds.me);
    return {
      id,
      from,
      device,
      chat: isGroupJid(from)
        ? from
        : jidNormalizedUser(isOurs && recipient ? recipient : from),
      count: Number(retry.attrs["count"]) || 1,
      keys: this.parseKeys(node),
    };
  }

  private parseKeys(node: BinaryNode) {
    const keys = getChild(node, "keys");
    if (!keys) return undefined;
    try {
      return parseKeyBundle(keys, node);
    } catch (error) {
      // the server can still give us some
      this.sock.logger?.warn("[RETRY] invalid keys", toError(error).message);
      return undefined;
    }
  }
}
