import * as proto from "../../../WAProto";
import { longToNumber } from "../../utils";
import type { AppStateCollection } from "./collections";
import type { Mutation } from "./crypto";

/** where a message is; `participant` only in groups, for what others sent */
export interface AppStateMessageKey {
  remoteJid: string;
  id: string;
  fromMe: boolean;
  participant?: string;
}

/** Chats are named as the phone names them: by LID for most people, or by phone number. */
export type AppStateAction =
  | { type: "archive"; jid: string; archived: boolean }
  | { type: "pin"; jid: string; pinned: boolean }
  | {
      type: "mute";
      jid: string;
      muted: boolean;
      /** unix milliseconds; `undefined` is for good */
      until?: number;
    }
  | { type: "read"; jid: string; read: boolean }
  | { type: "lock"; jid: string; locked: boolean }
  | { type: "star"; key: AppStateMessageKey; starred: boolean }
  | { type: "clear-chat"; jid: string; deleteStarred: boolean }
  | { type: "delete-chat"; jid: string }
  | { type: "delete-message"; key: AppStateMessageKey; deleteMedia: boolean }
  | {
      type: "contact";
      jid: string;
      lid?: string;
      name?: string;
      firstName?: string;
      /** no longer in the address book */
      removed: boolean;
    }
  | { type: "push-name"; name: string }
  | {
      type: "label";
      id: string;
      name?: string;
      color?: number;
      deleted: boolean;
    }
  | { type: "label-chat"; labelId: string; jid: string; labeled: boolean }
  | { type: "status-mute"; jid: string; muted: boolean }
  | { type: "favorites"; jids: string[] }
  /** one we have no type for, or that isn't complete: look at `index` and `value` */
  | { type: "unknown" };

export interface AppStateChange {
  action: AppStateAction;
  /** when it was done, unix milliseconds */
  timestamp: number;
  /** the entry was removed, which is as if it had never been set */
  isRemoval: boolean;
  /** as synced: the action's name and what it is about */
  index: readonly string[];
  value: proto.SyncActionValue;
}

export interface AppStateUpdate {
  collection: AppStateCollection;
  /** all that is set, rather than what changed: the first sync, or one that started over */
  isSnapshot: boolean;
  changes: AppStateChange[];
}

const UNKNOWN: AppStateAction = { type: "unknown" };

const messageKey = (
  index: readonly string[],
): AppStateMessageKey | undefined => {
  const [, remoteJid, id, fromMe, participant] = index;
  if (!remoteJid || !id) {
    return undefined;
  }
  return {
    remoteJid,
    id,
    fromMe: fromMe === "1",
    participant: participant && participant !== "0" ? participant : undefined,
  };
};

const parseMute = (
  jid: string,
  action: proto.SyncActionValue_MuteAction | undefined,
  isSet: boolean,
): AppStateAction => {
  const end = longToNumber(action?.muteEndTimestamp);
  const muted = isSet && !!action?.muted;
  return {
    type: "mute",
    jid,
    muted,
    until: muted && end > 0 ? end : undefined,
  };
};

const parseAction = (
  { index, value }: Mutation,
  isSet: boolean,
): AppStateAction => {
  const [name, first, second] = index;
  if (name === "setting_pushName") {
    const pushName = value.pushNameSetting?.name;
    return pushName && isSet ? { type: "push-name", name: pushName } : UNKNOWN;
  }
  if (name === "favorites") {
    return {
      type: "favorites",
      jids: isSet
        ? (value.favoritesAction?.favorites ?? []).flatMap(({ id }) =>
            id ? [id] : [],
          )
        : [],
    };
  }
  if (!first) {
    return UNKNOWN;
  }
  switch (name) {
    case undefined:
      return UNKNOWN;
    case "archive":
      return {
        type: "archive",
        jid: first,
        archived: isSet && !!value.archiveChatAction?.archived,
      };
    case "pin_v1":
      return {
        type: "pin",
        jid: first,
        pinned: isSet && !!value.pinAction?.pinned,
      };
    case "mute":
      return parseMute(first, value.muteAction, isSet);
    case "markChatAsRead":
      return isSet
        ? {
            type: "read",
            jid: first,
            read: !!value.markChatAsReadAction?.read,
          }
        : UNKNOWN;
    case "lock":
      return {
        type: "lock",
        jid: first,
        locked: isSet && !!value.lockChatAction?.locked,
      };
    case "star": {
      const key = messageKey(index);
      return key
        ? { type: "star", key, starred: isSet && !!value.starAction?.starred }
        : UNKNOWN;
    }
    case "clearChat":
      return isSet
        ? { type: "clear-chat", jid: first, deleteStarred: second === "1" }
        : UNKNOWN;
    case "deleteChat":
      return isSet ? { type: "delete-chat", jid: first } : UNKNOWN;
    case "deleteMessageForMe": {
      const key = messageKey(index);
      return key && isSet
        ? {
            type: "delete-message",
            key,
            deleteMedia: !!value.deleteMessageForMeAction?.deleteMedia,
          }
        : UNKNOWN;
    }
    case "contact":
      return {
        type: "contact",
        jid: first,
        lid: value.contactAction?.lidJid || undefined,
        name: value.contactAction?.fullName || undefined,
        firstName: value.contactAction?.firstName || undefined,
        removed: !isSet,
      };
    case "lid_contact":
      return {
        type: "contact",
        jid: first,
        lid: first,
        name: value.lidContactAction?.fullName || undefined,
        firstName: value.lidContactAction?.firstName || undefined,
        removed: !isSet,
      };
    case "label_edit":
      return {
        type: "label",
        id: first,
        name: value.labelEditAction?.name,
        color: value.labelEditAction?.color,
        deleted: !isSet || !!value.labelEditAction?.deleted,
      };
    case "label_jid":
      return second
        ? {
            type: "label-chat",
            labelId: first,
            jid: second,
            labeled: isSet && !!value.labelAssociationAction?.labeled,
          }
        : UNKNOWN;
    case "userStatusMute":
      return {
        type: "status-mute",
        jid: first,
        muted: isSet && !!value.userStatusMuteAction?.muted,
      };
    default:
      return UNKNOWN;
  }
};

export const toChange = (mutation: Mutation): AppStateChange => {
  const isRemoval =
    mutation.operation === proto.SyncdMutation_SyncdOperation.REMOVE;
  const { index, value } = mutation;
  return {
    action: parseAction(mutation, !isRemoval),
    timestamp: longToNumber(value.timestamp),
    isRemoval,
    index,
    value,
  };
};
