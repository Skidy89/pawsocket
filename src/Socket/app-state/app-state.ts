import Long from "long";
import { isLidJid, isUserJid, jidNormalizedUser } from "../../utils";
import type { MessageRef } from "../messages/types";
import type { Socket } from "../socket";
import {
  appStateRemoval,
  appStateSetting,
  messageIndex,
  messageRange,
  type LastMessage,
  type OutgoingChange,
} from "./actions";
import type { AppStateCollection } from "./collections";
import type { Mutation } from "./crypto";
import { AppStateSync } from "./sync";

const MUTED_FOR_GOOD = -1;

const flag = (value: boolean) => (value ? "1" : "0");

/**
 * What our devices keep in common: archived, pinned and muted chats, stars,
 * contacts, labels. Every method resolves once the server has the change.
 * Changes by our other devices come as `app-state` events; our own don't.
 */
export class AppState {
  /** @internal */
  readonly syncer: AppStateSync;

  constructor(private readonly sock: Socket) {
    this.syncer = new AppStateSync(sock);
  }

  /** gets what is new; done by itself when logging in and when something changes */
  async sync(collections?: readonly AppStateCollection[]): Promise<void> {
    return this.sock.whileOpen(async () => this.syncer.sync(collections));
  }

  /** `last` is the chat's newest message, or a few: only a newer one unarchives it */
  async archive(jid: string, archived: boolean, ...last: LastMessage[]) {
    const chat = await this.chatOf(jid);
    const changes = [
      appStateSetting("regular_low", 3, ["archive", chat], {
        archiveChatAction: { archived, messageRange: messageRange(chat, last) },
      }),
    ];
    if (archived) {
      const pin = await this.syncer.read("regular_low", ["pin_v1", chat]);
      if (pin?.pinAction?.pinned) {
        changes.push(this.pinning(chat, false));
      }
    }
    await this.push(changes);
  }

  async pin(jid: string, pinned: boolean) {
    const chat = await this.chatOf(jid);
    const changes = [this.pinning(chat, pinned)];
    if (pinned) {
      const index = ["archive", chat];
      const stored = await this.syncer.read("regular_low", index);
      const archive = stored?.archiveChatAction;
      if (archive?.archived) {
        changes.push(
          appStateSetting("regular_low", 3, index, {
            archiveChatAction: {
              archived: false,
              messageRange: archive.messageRange,
            },
          }),
        );
      }
    }
    await this.push(changes);
  }

  /** `until` is a date or unix milliseconds; `true` mutes for good, `false` unmutes */
  async mute(jid: string, until: number | Date | boolean) {
    const chat = await this.chatOf(jid);
    let end: number | undefined;
    if (until instanceof Date) {
      end = until.getTime();
    } else if (typeof until === "number") {
      end = until;
    } else if (until) {
      end = MUTED_FOR_GOOD;
    }
    await this.push([
      appStateSetting("regular_high", 2, ["mute", chat], {
        muteAction: {
          muted: end !== undefined,
          muteEndTimestamp:
            end === undefined ? undefined : Long.fromNumber(end),
        },
      }),
    ]);
  }

  /**
   * Marks a chat as read or unread on our devices. Others don't see it: for
   * their blue ticks there is `sock.readMessages()`.
   */
  async markRead(jid: string, read: boolean, ...last: LastMessage[]) {
    const chat = await this.chatOf(jid);
    await this.push([
      appStateSetting("regular_low", 3, ["markChatAsRead", chat], {
        markChatAsReadAction: { read, messageRange: messageRange(chat, last) },
      }),
    ]);
  }

  async star(key: MessageRef, starred: boolean) {
    const chat = await this.chatOf(key.remoteJid);
    await this.push([
      appStateSetting("regular_high", 2, ["star", ...messageIndex(chat, key)], {
        starAction: { starred },
      }),
    ]);
  }

  /** empties the chat up to its newest message `last`, on our devices only */
  async clearChat(
    jid: string,
    last: LastMessage,
    { deleteStarred = false, deleteMedia = false } = {},
  ) {
    const chat = await this.chatOf(jid);
    await this.push([
      appStateSetting(
        "regular_high",
        6,
        ["clearChat", chat, flag(deleteStarred), flag(deleteMedia)],
        { clearChatAction: { messageRange: messageRange(chat, [last]) } },
      ),
    ]);
  }

  /** removes the chat, with `last` its newest message, on our devices only */
  async deleteChat(
    jid: string,
    last: LastMessage,
    { deleteMedia = false } = {},
  ) {
    const chat = await this.chatOf(jid);
    await this.push([
      appStateSetting(
        "regular_high",
        6,
        ["deleteChat", chat, flag(deleteMedia)],
        { deleteChatAction: { messageRange: messageRange(chat, [last]) } },
      ),
    ]);
  }

  /**
   * "Delete for me"; for everyone there is `sock.deleteMessage()`.
   * `timestamp` is the message's, in unix seconds.
   */
  async deleteMessageForMe(
    key: MessageRef,
    timestamp: number,
    { deleteMedia = false } = {},
  ) {
    const chat = await this.chatOf(key.remoteJid);
    await this.push([
      appStateSetting(
        "regular_high",
        3,
        ["deleteMessageForMe", ...messageIndex(chat, key)],
        {
          deleteMessageForMeAction: {
            deleteMedia,
            messageTimestamp: Long.fromNumber(timestamp),
          },
        },
      ),
    ]);
  }

  /** adds or renames a contact, whose phone number has to be known */
  async setContact(
    jid: string,
    { name, firstName }: { name: string; firstName?: string },
  ) {
    const contact = await this.contactOf(jid);
    await this.push([
      appStateSetting("critical_unblock_low", 2, ["contact", contact], {
        contactAction: {
          fullName: name,
          firstName: firstName ?? name.split(" ", 1)[0],
          lidJid: await this.sock.lidMapping.getLid(contact),
          saveOnPrimaryAddressbook: true,
        },
      }),
    ]);
  }

  async removeContact(jid: string) {
    const contact = await this.contactOf(jid);
    await this.push([
      appStateRemoval("critical_unblock_low", ["contact", contact]),
    ]);
  }

  /** our name as people see it who don't have us as a contact */
  async setPushName(name: string) {
    if (!name) {
      throw new Error("The name can't be empty");
    }
    await this.push([
      appStateSetting("critical_block", 1, ["setting_pushName"], {
        pushNameSetting: { name },
      }),
    ]);
    await this.syncer.setOwnName(name);
  }

  /** adds or changes a label of WhatsApp Business; `id` is a number as a string */
  async setLabel(
    id: string,
    { name, color = 0 }: { name: string; color?: number },
  ) {
    await this.push([
      appStateSetting("regular", 3, ["label_edit", id], {
        labelEditAction: { name, color, deleted: false },
      }),
    ]);
  }

  async deleteLabel(id: string) {
    const stored = await this.syncer.read("regular", ["label_edit", id]);
    const label = stored?.labelEditAction;
    await this.push([
      appStateSetting("regular", 3, ["label_edit", id], {
        labelEditAction: {
          name: label?.name,
          color: label?.color,
          predefinedId: label?.predefinedId,
          deleted: true,
        },
      }),
    ]);
  }

  async labelChat(labelId: string, jid: string, labeled: boolean) {
    const chat = await this.chatOf(jid);
    await this.push([
      appStateSetting("regular", 3, ["label_jid", labelId, chat], {
        labelAssociationAction: { labeled },
      }),
    ]);
  }

  /** for actions without a method here, made with `appStateSetting` or `appStateRemoval` */
  async push(changes: readonly OutgoingChange[]) {
    const timestamp = Long.fromNumber(
      Math.round(Date.now() + this.sock.serverTimeOffsetMs),
    );
    const byCollection = new Map<AppStateCollection, Mutation[]>();
    for (const change of changes) {
      change.value.timestamp ??= timestamp;
      const others = byCollection.get(change.collection);
      if (others) {
        others.push(change);
      } else {
        byCollection.set(change.collection, [change]);
      }
    }
    await this.sock.whileOpen(async () => this.syncer.push(byCollection));
  }

  private pinning(chat: string, pinned: boolean) {
    return appStateSetting("regular_low", 5, ["pin_v1", chat], {
      pinAction: { pinned },
    });
  }

  /** people are named by LID, once that is known */
  private async chatOf(jid: string | undefined) {
    if (!jid) {
      throw new Error("The chat's JID is missing");
    }
    return isUserJid(jid)
      ? this.sock.tcTokens.resolveTokenJid(jidNormalizedUser(jid))
      : jid;
  }

  private async contactOf(jid: string) {
    const user = jidNormalizedUser(jid);
    const pn = isLidJid(user) ? await this.sock.lidMapping.getPn(user) : user;
    if (!pn) {
      throw new Error(`The phone number of ${jid} is unknown`);
    }
    return pn;
  }
}
