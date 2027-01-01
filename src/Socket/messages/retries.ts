import type { BinaryNode, PreKeyBundleIn } from "@skidy89/signal-protocol";
import { LRUCache } from "lru-cache";
import {
  areJidsSameUser,
  getBinaryContent,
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

const MAX_RETRIES = 5;
const MAX_TRACKED = 5_000;
const BASE_KEY_CHECK = 2;

interface RetryRequest {
  id: string;
  from: string;
  device: string;
  chat: string;
  count: number;
  registrationId: number | undefined;
  isOffline: boolean;
  keys: PreKeyBundleIn | undefined;
}

const readRegistrationId = (node: BinaryNode) => {
  const bytes = getBinaryContent(getChild(node, "registration"));

  if (!bytes?.length || bytes.length > 4) {
    return undefined;
  }

  return bytes.readUIntBE(0, bytes.length);
};

export class RetryRequests {
  private readonly locks = new KeyedMutex();
  private readonly attempts = new LRUCache<string, number>({
    maxSize: MAX_TRACKED,
    sizeCalculation: () => 1,
  });
  private readonly baseKeys = new LRUCache<string, Buffer>({
    maxSize: MAX_TRACKED,
    sizeCalculation: () => 1,
  });

  constructor(private readonly sock: Socket) {}

  async handle(node: BinaryNode) {
    const request = this.parse(node);
    if (!request) {
      return;
    }
    const { current } = await resolveAddress(
      request.device,
      this.sock.lidMapping,
    );
    await this.locks.run(current, async () => this.answer(request, current));
  }

  private async answer(request: RetryRequest, address: string) {
    const { id, device, chat, count } = request;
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

    if (isGroupJid(sent.chat)) {
      await this.sock.sending.keyHolders.shareAgain(sent.chat, device);
    }

    try {
      await this.mendSession(request, key);
    } catch (error) {
      const { message } = toError(error);
      this.sock.logger?.warn("[RETRY] refused", id, device, message);
      return;
    }

    const failed = await this.sock.sessions.ensure([device]);
    const error = failed.get(device);

    if (error) {
      this.sock.logger?.warn("[RETRY] no session", id, device, error.message);
      return;
    }

    await this.sock.sending.resend(sent, device, attempt);
    this.sock.logger?.log("[RETRY] sent again", id, device, attempt);
  }

  private async mendSession(
    { device, count, keys, registrationId, isOffline }: RetryRequest,
    key: string,
  ) {
    const { sessions } = this.sock;
    const saved = (await sessions.info(device))?.registrationId;
    const isOurs = isMe(device, this.sock.auth.creds.me);

    if (
      isOurs &&
      saved !== undefined &&
      registrationId !== undefined &&
      saved !== registrationId
    ) {
      throw new Error(`Retry from our ${device} with another registration id`);
    }

    let isHandled = false;

    if (keys && registrationId !== undefined) {
      if (!isOffline || saved === registrationId) {
        await sessions.renew(device, keys);
      } else {
        await sessions.delete([device]);
      }

      isHandled = true;
    }

    if (
      !isHandled &&
      saved !== undefined &&
      registrationId !== undefined &&
      saved !== registrationId
    ) {
      await sessions.delete([device]);
    }

    if (count === BASE_KEY_CHECK) {
      const baseKey = (await sessions.info(device))?.baseKey;
      if (baseKey) {
        this.baseKeys.set(key, baseKey);
      }
    } else if (count > BASE_KEY_CHECK) {
      const before = this.baseKeys.get(key);
      const now = (await sessions.info(device))?.baseKey;

      if (before && now?.equals(before)) {
        await sessions.delete([device]);
      }
    }
  }

  private async mayRead({ from, device }: RetryRequest, { chat }: SentMessage) {
    const { me } = this.sock.auth.creds;
    if (isGroupJid(chat)) {
      if (from !== chat) {
        return false;
      }
      if (isMe(device, me)) {
        return true;
      }
      const { participants } = await this.sock.groups.get(chat);
      return participants.some(
        ({ jid, lid, pn }) =>
          areJidsSameUser(jid, device) ||
          areJidsSameUser(lid, device) ||
          areJidsSameUser(pn, device),
      );
    }
    if (!isUserJid(from)) {
      return false;
    }
    return (
      isMe(device, me) ||
      areJidsSameUser(device, chat) ||
      areJidsSameUser(device, await this.sock.lidMapping.getAlternate(chat))
    );
  }

  private parse(node: BinaryNode): RetryRequest | undefined {
    const { from, participant, recipient, offline } = node.attrs;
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
      registrationId: readRegistrationId(node),
      isOffline: offline !== undefined,
      keys: this.parseKeys(node),
    };
  }

  private parseKeys(node: BinaryNode) {
    const keys = getChild(node, "keys");
    if (!keys) {
      return undefined;
    }
    try {
      return parseKeyBundle(keys, node);
    } catch (error) {
      // the server can still give us some
      this.sock.logger?.warn("[RETRY] invalid keys", toError(error).message);
      return undefined;
    }
  }
}
