import type { BinaryNode } from "@skidy89/signal-protocol";
import { KEY_BUNDLE_TYPE } from "../../crypto";
import { encodeSignedDeviceIdentity } from "../../crypto/signal-utils";
import {
  encodeBigEndian,
  getChild,
  getChildren,
  isBroadcastJid,
  isGroupJid,
  isLidJid,
  isUserJid,
  jidDecode,
  jidEncode,
  jidNormalizedUser,
  LID_SERVER,
  NEWSLETTER_SERVER,
  S_WHATSAPP_NET,
  STATUS_BROADCAST,
  toError,
  unixTimestampSeconds,
} from "../../utils";
import { isMe } from "../lid";
import { xmppPreKey, xmppSignedPreKey, type RetryReason } from "../signal";
import type { Socket } from "../socket";
import type { MessageRef } from "./types";

/** from this attempt on we send new keys: the sender's session with us may be beyond repair */
const SEND_KEYS_FROM_RETRY = 2;

const MAX_IDS_PER_RECEIPT = 256;

interface ReceiptTarget {
  to: string;
  recipient: string | undefined;
}

type Attrs = Record<string, string>;

const isStatus = (node: BinaryNode, from: string) =>
  from === STATUS_BROADCAST ||
  node.tag === "status" ||
  getChild(node, "meta")?.attrs["is_group_status"] === "true";

/** Answers messages: tells the sender that one arrived, or that it has to be sent again. */
export class Receipts {
  private readType: Promise<"read" | "read-self"> | undefined;

  constructor(private readonly sock: Socket) {}

  async sendRead(keys: readonly MessageRef[]) {
    const { me } = this.sock.auth.creds;
    const batches = new Map<
      string,
      { to: string; participant: string | undefined; ids: Set<string> }
    >();
    for (const { id, remoteJid: to, fromMe, ...key } of keys) {
      const author = key.participant ?? key.senderJid;
      if (fromMe || isMe(author, me)) {
        continue;
      }
      if (!id || !to) {
        throw new Error("Cannot read message without key");
      }
      if (jidDecode(to)?.server === NEWSLETTER_SERVER) {
        throw new Error("Cannot send read receipts to newsletters");
      }
      const needsAuthor = isGroupJid(to) || isBroadcastJid(to);
      if (needsAuthor && !author) {
        throw new Error("Cannot read message without its participant");
      }
      const participant =
        needsAuthor && author ? jidNormalizedUser(author) : undefined;
      const batchId = `${to} ${participant ?? ""}`;
      const batch = batches.get(batchId);
      if (batch) {
        batch.ids.add(id);
      } else {
        batches.set(batchId, { to, participant, ids: new Set([id]) });
      }
    }
    if (!batches.size) {
      return;
    }

    const isPrivate = [...batches.values()].some(({ to }) => !isGroupJid(to));
    const privateType = isPrivate ? await this.getReadType() : "read";
    const t = String(unixTimestampSeconds());
    for (const { to, participant, ids } of batches.values()) {
      const type = isGroupJid(to) ? "read" : privateType;
      const all = [...ids];
      for (let start = 0; start < all.length; start += MAX_IDS_PER_RECEIPT) {
        const [id = "", ...others] = all.slice(
          start,
          start + MAX_IDS_PER_RECEIPT,
        );
        const attrs: Attrs = { id, to, type, t };
        if (participant) {
          attrs["participant"] = participant;
        }
        const items = others.map((other) => ({
          tag: "item",
          attrs: { id: other },
        }));
        this.sock.sendNode({
          tag: "receipt",
          attrs,
          content: items.length
            ? [{ tag: "list", attrs: {}, content: items }]
            : undefined,
        });
      }
    }
  }

  forgetPrivacy() {
    this.readType = undefined;
  }

  private async getReadType() {
    const request = (this.readType ??= this.fetchReadType());
    try {
      return await request;
    } catch (error) {
      if (this.readType === request) {
        this.readType = undefined;
      }
      throw error;
    }
  }

  private async fetchReadType() {
    const reply = await this.sock.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "privacy" },
      content: [{ tag: "privacy", attrs: {} }],
    });
    const setting = getChildren(getChild(reply, "privacy"), "category").find(
      ({ attrs }) => attrs["name"] === "readreceipts",
    );
    return setting?.attrs["value"] === "all" ? "read" : "read-self";
  }

  /** the message arrived and could be read */
  async sendDelivery(node: BinaryNode) {
    const { id, from, participant, category } = node.attrs;
    if (!id || !from) {
      return;
    }
    const isPeer = category === "peer";
    const fromMe = isMe(participant ?? from, this.sock.auth.creds.me);

    const attrs = await this.address(node, id, from);
    if (isPeer) {
      attrs["type"] = "peer_msg";
    } else if (fromMe) {
      attrs["type"] = "sender";
    }
    if (isStatus(node, from)) {
      attrs["class"] = "status";
    }
    this.sock.sendNode({ tag: "receipt", attrs });
  }

  /** we couldn't decrypt the message; `count` is how often we asked for it, this time included */
  async sendRetry(
    node: BinaryNode,
    count: number,
    reason: RetryReason | undefined,
  ) {
    const { id, from, t, category } = node.attrs;
    if (!id || !from) {
      return;
    }
    const attrs = await this.address(node, id, from);
    attrs["type"] = "retry";
    if (category === "peer") {
      attrs["category"] = "peer";
    }

    const retry: Attrs = { v: "1", count: String(count), id, t: t ?? "0" };
    if (reason !== undefined) {
      retry["error"] = String(reason);
    }

    const content: BinaryNode[] = [
      { tag: "retry", attrs: retry },
      {
        tag: "registration",
        attrs: {},
        content: encodeBigEndian(this.sock.auth.creds.registrationId),
      },
    ];
    if (count >= SEND_KEYS_FROM_RETRY) {
      try {
        content.push(await this.buildKeys());
      } catch (error) {
        this.sock.logger?.warn("[RETRY] without keys", toError(error).message);
      }
    }
    this.sock.sendNode({ tag: "receipt", attrs, content });
  }

  private async address(
    { attrs }: BinaryNode,
    id: string,
    from: string,
  ): Promise<Attrs> {
    const { participant, recipient, category } = attrs;
    if (!isUserJid(from)) {
      const out: Attrs = { id, to: from };
      if (participant) {
        out["participant"] = participant;
      }
      return out;
    }
    const isOurs = isMe(from, this.sock.auth.creds.me) && category !== "peer";
    const target = await this.preferLid(from, isOurs ? recipient : undefined);
    const out: Attrs = { id, to: target.to };
    if (target.recipient) {
      out["recipient"] = target.recipient;
    }
    return out;
  }

  /**
   * Our own devices are addressed by LID, and so is the chat they wrote to.
   * When only one of the two has a LID, both stay as they came.
   */
  private async preferLid(
    from: string,
    recipient: string | undefined,
  ): Promise<ReceiptTarget> {
    const { me } = this.sock.auth.creds;
    const chat = recipient ? jidNormalizedUser(recipient) : undefined;
    const ownLid = jidDecode(me?.lid)?.user;
    if (!ownLid || isLidJid(from) || !isMe(from, me)) {
      return { to: from, recipient: chat };
    }
    const to = jidEncode(ownLid, LID_SERVER, jidDecode(from)?.device);
    if (!chat || isLidJid(chat)) {
      return { to, recipient: chat };
    }
    const chatLid = isMe(chat, me)
      ? jidEncode(ownLid, LID_SERVER)
      : await this.sock.lidMapping.getLid(chat);
    return chatLid ? { to, recipient: chatLid } : { to: from, recipient: chat };
  }

  /** what the sender needs to start a new session with us */
  private async buildKeys(): Promise<BinaryNode> {
    const { signedIdentityKey, signedPreKey, account } = this.sock.auth.creds;
    if (!account) {
      throw new Error("Cannot send keys before pairing");
    }
    const [preKeyId, preKey] = await this.sock.prekeys.takeOne();
    return {
      tag: "keys",
      attrs: {},
      content: [
        { tag: "type", attrs: {}, content: KEY_BUNDLE_TYPE },
        { tag: "identity", attrs: {}, content: signedIdentityKey.pubKey },
        xmppPreKey(preKeyId, preKey),
        xmppSignedPreKey(signedPreKey),
        {
          tag: "device-identity",
          attrs: {},
          content: encodeSignedDeviceIdentity(account, true),
        },
      ],
    };
  }
}
