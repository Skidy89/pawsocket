import type { BinaryNode } from "@skidy89/signal-protocol";
import * as proto from "../../../WAProto";
import {
  getBinaryContent,
  getChild,
  getChildren,
  jidNormalizedUser,
  KeyedMutex,
  S_WHATSAPP_NET,
} from "../../utils";
import { fromNotification } from "../lid";
import { isIgnoredJid } from "../messages/ignored";
import type { Socket } from "../socket";
import { toIncomingNotification } from "./parse";
import type { EncryptUpdate } from "./types";

/** the group whose properties changed: some, like `member_link_mode`, are only notified through mex */
const changedGroup = (data: Record<string, unknown>): string | undefined => {
  const change = data["xwa2_notify_group_on_prop_change"];
  if (typeof change !== "object" || change === null) {
    return undefined;
  }
  return "id" in change && typeof change.id === "string"
    ? change.id
    : undefined;
};

export class Notifications {
  private readonly locks = new KeyedMutex();

  private readonly active = new Set<Promise<void>>();

  constructor(private readonly sock: Socket) {}

  register() {
    this.sock.onNode({ tag: "notification" }, async (node) => {
      const task = this.receive(node).finally(() => {
        this.active.delete(task);
      });
      this.active.add(task);
      return task;
    });
  }

  get isIdle() {
    return this.active.size === 0;
  }

  async idle() {
    await Promise.allSettled(this.active);
  }

  private async receive(node: BinaryNode) {
    const { from } = node.attrs;
    if (!from) {
      return;
    }
    try {
      await this.locks.run(from, async () => this.handle(node, from));
    } finally {
      this.sock.sendAck(node);
    }
  }

  private async handle(node: BinaryNode, from: string) {
    await this.sock.lidMapping.learnExtracted(fromNotification(node));

    const notification = toIncomingNotification(node, from);
    switch (notification.type) {
      case "encrypt":
        if (from === S_WHATSAPP_NET) {
          await this.refreshPreKeys(notification.updates);
        } else if (
          notification.updates.some(({ action }) => action === "identity")
        ) {
          this.sock.sending.excludeFromResends(await this.addressesOf(from));
          await this.sock.sessions.deleteUser(from);
          await this.forgetDevices(from, true);
        }
        break;
      case "devices":
        if (notification.action === "remove") {
          await this.sock.sessions.delete(
            notification.devices.flatMap(({ jid, lid }) =>
              lid ? [jid, lid] : [jid],
            ),
          );
          await this.removeDevices(
            from,
            notification.devices.map(({ jid }) => jid),
            notification.keyIndexTs,
          );
        } else {
          await this.forgetDevices(from, false);
        }
        break;
      case "w:gp2":
        await this.sock.groups.apply(
          from,
          notification.updates,
          notification.author,
        );
        break;
      case "mex": {
        const group = changedGroup(notification.data);
        if (group) {
          await this.sock.groups.invalidate(group);
        }
        break;
      }
      case "account_sync":
        this.sock.messages.receipts.forgetPrivacy();
        if (
          notification.updates.some(
            (update) => update.action === "unknown" && update.tag === "devices",
          )
        ) {
          await this.forgetDevices(from, false);
        }
        break;
      case "server_sync":
        await this.sock.appState.syncer.announced(notification.collections);
        break;
      case "link_code_companion_reg":
        if (notification.stage === "primary_hello") {
          this.sock.pairingCode
            .onHello(node)
            .catch((error: unknown) => this.sock.reportError(error));
        }
        break;
      case "privacy_token":
        await this.sock.tcTokens.storeFromBinaryNode(
          node,
          node.attrs["sender_lid"] ?? from,
        );
        break;
      case "contacts":
      case "mediaretry":
      case "picture":
      case "newsletter":
        await this.receiveNewsletterMessages(node, from);
        break;
      case "unknown":
        this.sock.logger?.warn(
          "[NOTIFICATION] unknown type",
          notification.name,
          node,
        );
        break;
    }
    this.sock.emit("notification", notification);
  }

  private async forgetDevices(from: string, areGone: boolean) {
    const jids = await this.addressesOf(from);
    await this.sock.devices.invalidate(jids);
    if (areGone) {
      await this.sock.sending.keyHolders.replaceFor(jids);
    }
  }

  private async removeDevices(
    from: string,
    devices: readonly string[],
    ts: number | undefined,
  ) {
    const jids = await this.addressesOf(from);
    await this.sock.devices.remove(jids, devices, ts);
    await this.sock.sending.keyHolders.replaceFor(jids);
  }

  private async addressesOf(from: string) {
    const user = jidNormalizedUser(from);
    const alternate = await this.sock.lidMapping.getAlternate(user);
    return alternate ? [user, alternate] : [user];
  }

  private async refreshPreKeys(updates: EncryptUpdate[]) {
    if (updates.some(({ action }) => action === "count")) {
      await this.sock.prekeys.uploadIfRequired();
    }
    if (updates.some(({ action }) => action === "digest")) {
      await this.sock.prekeys.verifyDigest();
    }
  }

  private async receiveNewsletterMessages(node: BinaryNode, from: string) {
    if (isIgnoredJid(this.sock, from)) {
      return;
    }
    for (const child of getChildren(node, "message")) {
      const plaintext = getBinaryContent(getChild(child, "plaintext"));
      const id = child.attrs["message_id"] ?? child.attrs["server_id"];
      if (!plaintext || !id) {
        continue;
      }
      try {
        await this.sock.messages.publish({
          key: {
            id,
            remoteJid: from,
            remoteJidAlt: undefined,
            fromMe: false,
            senderJid: from,
            senderAlt: undefined,
          },
          message: proto.Message.decode(plaintext),
          pushName: undefined,
          timestamp: Number(child.attrs["t"] ?? node.attrs["t"] ?? 0),
          category: undefined,
          bot: undefined,
          stanza: node,
        });
      } catch (error) {
        this.sock.reportError(error);
      }
    }
  }
}
