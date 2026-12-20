import type { BinaryNode } from "@skidy89/signal-protocol";

export interface GroupParticipant {
  jid: string;
  lid?: string;
  pn?: string;
  username?: string;
  displayName?: string;
  /** `admin` or `superadmin`; a member has none */
  role?: string;
  label?: string;
  joinTime?: number;
}

export interface GroupInfo {
  id: string;
  subject?: string;
  subjectOwner?: string;
  subjectOwnerPn?: string;
  subjectTime?: number;
  creation?: number;
  owner?: string;
  ownerPn?: string;
  ownerUsername?: string;
  ownerCountryCode?: string;
  description?: string;
  descriptionId?: string;
  descriptionOwner?: string;
  descriptionOwnerPn?: string;
  descriptionTime?: number;
  addressingMode?: string;
  linkedParent?: string;
  ephemeralDuration?: number;
  /** `admin_add` or `all_member_add` */
  memberAddMode?: string;
  /** `admin_link` or `all_member_link` */
  memberLinkMode?: string;
  /** `admin_share`, `all_member_share` or `all_member_share_toggle_on` */
  memberShareHistoryMode?: string;
  /** only admins can send messages */
  announcement: boolean;
  /** only admins can edit the group's info */
  locked: boolean;
  noFrequentlyForwarded: boolean;
  /** members can report messages to the admins */
  adminReports: boolean;
  /** members of the community can add groups to it */
  nonAdminSubGroupCreation: boolean;
  isCommunity: boolean;
  /** joining the community needs the approval of an admin */
  isCommunityClosed: boolean;
  /** the announcement group of a community */
  isDefaultSubGroup: boolean;
  isGeneralChat: boolean;
  isHidden: boolean;
  isSuspended: boolean;
  joinApproval: boolean;
  participants: GroupParticipant[];
}

export type GroupUpdate =
  | { action: "create"; group: GroupInfo }
  | {
      action: "add" | "remove" | "leave" | "promote" | "demote" | "modify";
      participants: GroupParticipant[];
    }
  | {
      action: "subject";
      subject?: string;
      owner?: string;
      ownerPn?: string;
      time?: number;
    }
  | {
      action: "description";
      /** nothing when it was deleted */
      description?: string;
      id?: string;
      owner?: string;
      ownerPn?: string;
      time?: number;
    }
  | { action: "ephemeral"; duration: number }
  | {
      action:
        | "announcement"
        | "locked"
        | "no_frequently_forwarded"
        | "allow_admin_reports"
        | "allow_non_admin_sub_group_creation"
        | "suspended";
      enabled: boolean;
    }
  | { action: "invite"; code?: string }
  | { action: "member_add_mode"; mode?: string }
  | { action: "membership_approval_mode"; state?: string }
  | {
      action: "membership_request";
      status: "created" | "revoked" | "rejected";
      method?: string;
      participants: GroupParticipant[];
    }
  | { action: "dirty"; groups: string[] }
  | { action: "unknown"; tag: string };

export type NewsletterUpdate =
  | { action: "reaction"; serverId?: string; reaction?: string }
  | { action: "view"; serverId?: string; count: number }
  | { action: "participant"; user?: string; change?: string; role?: string }
  | { action: "settings"; name?: string; description?: string }
  | { action: "message"; serverId?: string }
  | { action: "unknown"; tag: string };

export type AccountUpdate =
  | { action: "disappearing_mode"; duration: number; timestamp: number }
  | { action: "blocklist"; items: { jid?: string; blocked: boolean }[] }
  | { action: "unknown"; tag: string };

export type EncryptUpdate =
  | { action: "count"; count: number }
  | { action: "digest" }
  | { action: "identity" }
  | { action: "unknown"; tag: string };

export interface NotificationDevice {
  jid: string;
  lid?: string;
  keyIndex?: number;
}

export interface TrustedContactToken {
  token: Buffer;
  timestamp: number;
}

export type MediaRetryResult =
  { ciphertext: Buffer; iv: Buffer } | { errorCode: number };

export type NotificationContent =
  | { type: "w:gp2"; updates: GroupUpdate[] }
  | { type: "newsletter"; updates: NewsletterUpdate[] }
  | { type: "account_sync"; updates: AccountUpdate[] }
  | { type: "encrypt"; updates: EncryptUpdate[] }
  | {
      type: "devices";
      action?: string;
      devices: NotificationDevice[];
      keyIndexTs?: number;
    }
  | {
      type: "contacts";
      action?: string;
      oldJid?: string;
      newJid?: string;
    }
  | {
      type: "picture";
      action?: "set" | "delete";
      pictureId?: string;
      setBy?: string;
    }
  | { type: "server_sync"; collections: { name: string; version: number }[] }
  | {
      type: "mediaretry";
      key: {
        id?: string;
        remoteJid?: string;
        fromMe: boolean;
        participant?: string;
      };
      result: MediaRetryResult;
    }
  | {
      type: "mex";
      operation?: string;
      data: Record<string, unknown>;
      errors: unknown[];
    }
  | {
      type: "link_code_companion_reg";
      stage?: string;
      ref?: Buffer;
      forceManualRefresh: boolean;
    }
  | { type: "privacy_token"; tokens: TrustedContactToken[] }
  | { type: "unknown"; name?: string };

export type IncomingNotification = NotificationContent & {
  id?: string;
  from: string;
  author?: string;
  timestamp: number;
  stanza: BinaryNode;
};
