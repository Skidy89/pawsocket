import { setImmediate } from "node:timers/promises";
import type * as proto from "../../../WAProto";
import {
  isGroupJid,
  jidNormalizedUser,
  KeyedMutex,
  toError,
} from "../../utils";
import { normalizeMessageContent } from "../messages/content";
import type { IncomingMessage } from "../messages/types";
import type { Socket } from "../socket";
import {
  downloadHistory,
  readHistory,
  readHistoryEssentials,
  type HistoryBatch,
  type HistoryEssentials,
} from "./batch";
import { canReadGroupHistory, downloadGroupHistory } from "./group";

const MAX_REMEMBERED_BUNDLES = 500;

export interface HistorySync extends Omit<HistoryBatch, "nctSalt"> {
  id: string;
  syncType?: proto.Message_HistorySyncType;
  chunkOrder?: number;
  progress?: number;
}

export class History {
  private readonly locks = new KeyedMutex();
  private readonly bundles = new Set<string>();

  constructor(private readonly sock: Socket) {}

  handle(message: IncomingMessage) {
    const content = normalizeMessageContent(message.message);
    const notification = content?.protocolMessage?.historySyncNotification;
    if (notification && message.key.fromMe) {
      this.locks
        .run("sync", () => this.sync(message.key.id, notification))
        .catch((error) => this.sock.reportError(error));
    }
    const bundle = content?.messageHistoryBundle;
    if (bundle && !message.key.fromMe) {
      this.locks
        .run("group", () => this.syncGroup(message, bundle))
        .catch((error) =>
          this.sock.logger?.warn(
            "[HISTORY] group bundle not read",
            message.key.id,
            toError(error).message,
          ),
        );
    }
  }

  private async sync(
    id: string,
    notification: proto.Message_HistorySyncNotification,
  ) {
    const { syncType, chunkOrder, progress } = notification;
    if (
      notification.directPath ||
      notification.initialHistBootstrapInlinePayload?.length
    ) {
      const { proxy, shouldSyncHistory } = this.sock.config;
      const isWanted =
        shouldSyncHistory?.({ syncType, chunkOrder, progress }) ?? true;
      const data = await downloadHistory(notification, proxy);
      if (!isWanted) {
        await this.learn(readHistoryEssentials(data));
        this.sendReceipt(id);
        return;
      }
      // `for await` or passing the batch itself on would hide its shape from the
      // AOT compiler, and slow down reading the history
      for (const batch of readHistory(data)) {
        // eslint-disable-next-line no-await-in-loop
        await this.learn({
          lidPnMappings: batch.lidPnMappings,
          chats: batch.chats,
          nctSalt: batch.nctSalt,
        });
        // eslint-disable-next-line no-await-in-loop
        await this.sock.messages.archive.add([
          ...batch.messages,
          ...batch.statuses,
        ]);
        this.sock.emit("history", {
          id,
          syncType,
          chunkOrder,
          progress,
          chats: batch.chats,
          contacts: batch.contacts,
          messages: batch.messages,
          statuses: batch.statuses,
          lidPnMappings: batch.lidPnMappings,
          pastParticipants: batch.pastParticipants,
          callLogs: batch.callLogs,
          isLast: batch.isLast,
        });
        // eslint-disable-next-line no-await-in-loop
        await setImmediate();
      }
    }
    this.sendReceipt(id);
  }

  private async learn({ lidPnMappings, chats, nctSalt }: HistoryEssentials) {
    await this.sock.lidMapping.learnMany(lidPnMappings, "history-sync-chunk");
    try {
      if (nctSalt?.length) await this.sock.tcTokens.storeNctSalt(nctSalt);
      await this.sock.tcTokens.storeFromHistory(chats);
    } catch (error) {
      this.sock.logger?.warn(
        "[HISTORY] tokens not stored",
        toError(error).message,
      );
    }
  }

  private sendReceipt(id: string) {
    const { me } = this.sock.auth.creds;
    if (!me) return;
    try {
      this.sock.sendNode({
        tag: "receipt",
        attrs: { id, type: "hist_sync", to: jidNormalizedUser(me.id) },
      });
    } catch (error) {
      this.sock.logger?.warn(
        "[HISTORY] receipt not sent",
        id,
        toError(error).message,
      );
    }
  }

  private async syncGroup(
    { key, timestamp }: IncomingMessage,
    bundle: proto.Message_MessageHistoryBundle,
  ) {
    const { id, remoteJid: groupJid, senderJid } = key;
    const { archive } = this.sock.messages;
    const isWanted =
      archive.savesMessages || this.sock.listenerCount("group-history") > 0;
    const bundleKey = `${groupJid}:${senderJid}:${id}`;
    if (
      !isGroupJid(groupJid) ||
      !isWanted ||
      this.bundles.has(bundleKey) ||
      !canReadGroupHistory(bundle, timestamp, this.sock.auth.creds.me)
    ) {
      return;
    }
    const messages = await downloadGroupHistory(
      bundle,
      groupJid,
      this.sock.config.proxy,
    );
    this.remember(bundleKey);
    await archive.add(messages);
    this.sock.emit("group-history", { id, groupJid, senderJid, messages });
  }

  private remember(bundleKey: string) {
    this.bundles.add(bundleKey);
    if (this.bundles.size <= MAX_REMEMBERED_BUNDLES) return;
    const oldest = this.bundles.values().next();
    if (!oldest.done) this.bundles.delete(oldest.value);
  }
}
