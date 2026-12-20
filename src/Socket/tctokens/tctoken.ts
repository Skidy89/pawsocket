/* eslint-disable no-await-in-loop */
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Chat } from "../../defaults";
import type { Socket } from "../socket";
import {
  getChild,
  getChildren,
  isBot,
  isLidJid,
  jidNormalizedUser,
  isUserJid,
  KeyedMutex,
  longToNumber,
  S_WHATSAPP_NET,
  toError,
  unixTimestampSeconds,
  type SignalKeyTypes,
} from "../../utils";
import { hmacSign } from "../../crypto";

type StoredToken = SignalKeyTypes["tctoken"];

const RESOLVE_BATCH = 100;
/** `wa_nct_token_send_enabled` in WhatsApp Web's `WAWebABPropsConfigs` */
const NCT_SEND_PROP = "24941";

export type HistoryTokens = Pick<
  Chat,
  "id" | "lidJid" | "tcToken" | "tcTokenTimestamp" | "tcTokenSenderTimestamp"
>;

const merge = (
  existing: StoredToken | undefined,
  incoming: StoredToken,
): StoredToken => {
  const isNewer =
    incoming.token.length > 0 &&
    Number(incoming.timestamp) > Number(existing?.timestamp ?? 0);
  const { token, timestamp } = isNewer ? incoming : (existing ?? incoming);
  const senderTimestamp = Math.max(
    existing?.senderTimestamp ?? 0,
    incoming.senderTimestamp ?? 0,
  );
  return { token, timestamp, senderTimestamp: senderTimestamp || undefined };
};

export class TCToken {
  private TC_TOKEN_BUCKET_DURATION = 604800;
  private TC_TOKEN_NUM_BUCKETS = 4;
  private readonly locks = new KeyedMutex();
  private readonly issuing = new Set<string>();
  private mayUseNct = false;
  constructor(private readonly socket: Socket) {}
  async resolveIssuerJid(jid: string, issuedToLid: boolean) {
    const isLid = isLidJid(jid);
    if (issuedToLid) {
      if (isLid) return jid;
      let issuerLid = await this.socket.lidMapping.getLid(jid);
      if (!issuerLid) {
        issuerLid = await this.socket.lidMapping.getPn(jid);
      }
      return issuerLid;
    }
    if (!isLid) return jid;
    let issuerJid = await this.socket.lidMapping.getPn(jid);
    if (!issuerJid) {
      issuerJid = await this.socket.lidMapping.getLid(jid);
    }
    return issuerJid;
  }
  async resolveTokenJid(jid: string) {
    if (isLidJid(jid)) return jid;
    const lid = await this.socket.lidMapping.getLid(jid);
    return lid ?? jid;
  }
  shouldIssueNewToken(senderTimestamp: number | undefined) {
    if (senderTimestamp === undefined) return true;
    const now = Math.floor(Date.now() / 1000);
    const currentBucket = Math.floor(now / this.TC_TOKEN_BUCKET_DURATION);
    const senderBucket = Math.floor(
      senderTimestamp / this.TC_TOKEN_BUCKET_DURATION,
    );
    return currentBucket > senderBucket;
  }
  isExpiredToken(timestamp: string | undefined) {
    if (timestamp === null || timestamp === undefined) return true;
    const ts = typeof timestamp === "string" ? parseInt(timestamp) : timestamp;
    if (isNaN(ts)) return true;
    const now = Math.floor(Date.now() / 1000);
    const currentBucket = Math.floor(now / this.TC_TOKEN_BUCKET_DURATION);
    const cutoffBucket = currentBucket - (this.TC_TOKEN_NUM_BUCKETS - 1);
    const cutoffTimestamp = cutoffBucket * this.TC_TOKEN_BUCKET_DURATION;
    return ts < cutoffTimestamp;
  }
  async storeFromBinaryNode(node: BinaryNode, fallbackJid: string) {
    const tokens = getChild(node, "tokens");
    if (!tokens) return null;
    const tokenNodes = getChildren(tokens, "token");
    for (const token of tokenNodes) {
      if (
        token.attrs["type"] !== "trusted_contact" ||
        !(token.content instanceof Uint8Array)
      )
        continue;
      // In notifications tokenNode.attrs.jid is your own device JID, not the sender's
      const rawJid = jidNormalizedUser(fallbackJid || token.attrs["jid"]!);
      if (!rawJid) continue;
      if (isBot(rawJid)) continue;
      const storageJid = await this.resolveTokenJid(rawJid);
      const content = Buffer.from(token.content);
      const timestamp = token.attrs["t"];
      const incomingTs = Number(timestamp ?? 0);
      if (!incomingTs) continue;
      await this.locks.run(storageJid, async () => {
        const existing = await this.read(storageJid);
        if (Number(existing?.timestamp ?? 0) > incomingTs) return;
        await this.socket.auth.keys.set({
          tctoken: {
            [storageJid]: {
              senderTimestamp: existing?.senderTimestamp,
              token: content,
              timestamp,
            },
          },
        });
      });
    }
  }
  async storeFromHistory(chats: readonly HistoryTokens[]) {
    const found = new Map<string, StoredToken>();
    const tokens = chats.flatMap((chat) => {
      const token = this.fromHistory(chat);
      return token ? [token] : [];
    });
    for (let i = 0; i < tokens.length; i += RESOLVE_BATCH) {
      const batch = tokens.slice(i, i + RESOLVE_BATCH);
      const ids = await Promise.all(
        batch.map(({ jid }) => this.resolveTokenJid(jid)),
      );
      for (const [index, { stored }] of batch.entries()) {
        const id = ids[index]!;
        found.set(id, merge(found.get(id), stored));
      }
    }
    if (!found.size) return;
    const ids = [...found.keys()];
    await this.locks.runAll(ids, async () => {
      const existing = await this.socket.auth.keys.get("tctoken", ids);
      await this.socket.auth.keys.set({
        tctoken: Object.fromEntries(
          Array.from(found, ([id, token]) => [
            id,
            merge(existing.get(id), token),
          ]),
        ),
      });
    });
  }
  private fromHistory({
    id,
    lidJid,
    tcToken,
    tcTokenTimestamp,
    tcTokenSenderTimestamp,
  }: HistoryTokens) {
    if (!id || !isUserJid(id) || isBot(id)) return undefined;
    const timestamp = String(longToNumber(tcTokenTimestamp));
    const isUsable = !!tcToken?.length && !this.isExpiredToken(timestamp);
    const senderTimestamp = longToNumber(tcTokenSenderTimestamp) || undefined;
    if (!isUsable && !senderTimestamp) return undefined;
    return {
      jid: jidNormalizedUser(lidJid || id),
      stored: {
        token: isUsable ? Buffer.from(tcToken) : Buffer.alloc(0),
        timestamp: isUsable ? timestamp : undefined,
        senderTimestamp,
      },
    };
  }
  async issueIfNeeded(jid: string) {
    let storageJid: string | undefined;
    try {
      const resolved = await this.resolveTokenJid(jid);
      if (this.issuing.has(resolved)) return;
      this.issuing.add(resolved);
      storageJid = resolved;
      const known = await this.read(resolved);
      if (!this.shouldIssueNewToken(known?.senderTimestamp)) return;

      const issuerJid = (await this.resolveIssuerJid(jid, false)) ?? jid;
      const senderTimestamp = unixTimestampSeconds();
      const result = await this.socket.query({
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "privacy" },
        content: [
          {
            tag: "tokens",
            attrs: {},
            content: [
              {
                tag: "token",
                attrs: {
                  jid: issuerJid,
                  t: String(senderTimestamp),
                  type: "trusted_contact",
                },
              },
            ],
          },
        ],
      });
      await this.storeFromBinaryNode(result, resolved);
      await this.locks.run(resolved, async () => {
        const existing = await this.read(resolved);
        await this.socket.auth.keys.set({
          tctoken: {
            [resolved]: {
              token: existing?.token ?? Buffer.alloc(0),
              timestamp: existing?.timestamp,
              senderTimestamp,
            },
          },
        });
      });
    } catch (error) {
      this.socket.logger?.warn(
        "[TCToken] not issued to",
        jid,
        toError(error).message,
      );
    } finally {
      if (storageJid) this.issuing.delete(storageJid);
    }
  }
  private async read(storageJid: string) {
    const stored = await this.socket.auth.keys.get("tctoken", [storageJid]);
    return stored.get(storageJid);
  }
  async storeFromJid(jid: string, node: BinaryNode[] = []) {
    try {
      const storageJid = await this.resolveTokenJid(jid);
      return await this.locks.run(storageJid, () =>
        this.appendToken(storageJid, node),
      );
    } catch (error) {
      this.socket.logger?.warn(
        "[TCToken] Failed to read TC token of",
        jid,
        toError(error).message,
      );
      return undefined;
    }
  }
  private async appendToken(storageJid: string, node: BinaryNode[]) {
    const existing = await this.read(storageJid);
    const token = existing?.token;
    if (!token?.length || this.isExpiredToken(existing?.timestamp)) {
      if (token?.length) {
        const cleaned =
          existing?.senderTimestamp !== undefined
            ? {
                token: Buffer.alloc(0),
                senderTimestamp: existing.senderTimestamp,
              }
            : null;
        await this.socket.auth.keys.set({
          tctoken: { [storageJid]: cleaned },
        });
      }
      return node.length > 0 ? node : undefined;
    }
    node.push({ tag: "tctoken", attrs: {}, content: token });
    return node;
  }
  /** what a message to `jid` carries: its `<tctoken>`, or else a `<cstoken>` */
  async nodesFor(jid: string): Promise<BinaryNode[] | undefined> {
    const tokens = await this.storeFromJid(jid);
    const { nctSalt } = this.socket.auth.creds;
    if (tokens || !this.mayUseNct || !nctSalt) return tokens;
    try {
      const lid = await this.resolveTokenJid(jid);
      const node = this.storeNtcToken(nctSalt, lid, this.mayUseNct, false);
      return node && [node];
    } catch (error) {
      this.socket.logger?.warn(
        "[TCToken] no cstoken for",
        jid,
        toError(error).message,
      );
      return undefined;
    }
  }
  async storeNctSalt(nctSalt: Buffer) {
    if (this.socket.auth.creds.nctSalt?.equals(nctSalt)) return;
    await this.socket.updateCreds({ nctSalt });
    void this.refreshNctGate();
  }
  /** asks the server whether this account may send a `<cstoken>`; never rejects */
  async refreshNctGate() {
    if (!this.socket.auth.creds.nctSalt?.length) return;
    try {
      const result = await this.socket.query({
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "abt" },
        content: [{ tag: "props", attrs: { protocol: "1" } }],
      });
      const value = getChildren(getChild(result, "props"), "prop").find(
        ({ attrs }) => attrs["config_code"] === NCT_SEND_PROP,
      )?.attrs["config_value"];
      this.mayUseNct = value === "1" || value === "true" || value === "True";
    } catch (error) {
      this.socket.logger?.warn(
        "[TCToken] props not fetched",
        toError(error).message,
      );
    }
  }
  createNtcToken(nctSalt: Uint8Array, recipientLid: string): Uint8Array {
    return new Uint8Array(hmacSign(Buffer.from(recipientLid), nctSalt));
  }
  storeNtcToken(
    nctSalt: Uint8Array | undefined,
    recipientLid: string,
    enabled: boolean,
    hasTcToken: boolean,
  ): BinaryNode | undefined {
    if (
      !enabled ||
      hasTcToken ||
      !nctSalt?.length ||
      !isLidJid(recipientLid) ||
      isBot(recipientLid)
    ) {
      return undefined;
    }

    return {
      tag: "cstoken",
      attrs: {},
      content: this.createNtcToken(nctSalt, recipientLid),
    };
  }
}
