import type { BinaryNode } from "@skidy89/signal-protocol";
import type Long from "long";
import * as proto from "../../../WAProto";
import { getChild, getChildren, isGroupJid } from "../../utils";

/** the `appdata` of the `<meta>` that tags a root key stanza */
export const GROUP_ROOT_KEY_APPDATA = "group_root_key_share";

const ProtocolType = proto.Message_ProtocolMessage_Type;

const ROOT_KEY_TYPES = new Set<number>([
  ProtocolType.GROUP_ROOT_KEY_REQUEST,
  ProtocolType.MEMBERSHIP_FORM_KEY_FINGERPRINT_VERIFICATION,
  ProtocolType.GROUP_ROOT_KEY_SHARE,
]);

const ROOT_KEY_BYTES = 32;
const MAX_KEY_ID = 0xff_ff_ff_ff;
const KEY_ID = /^\d{1,10}$/;
/** web reads at most this many entries of a share */
const MAX_SHARE_INPUT = 512;
/** and keeps the current key plus this many past ones */
const MAX_PAST_KEYS = 365;

const SENDER_KEY_FIELDS = [
  "senderKeyDistributionMessage",
  "fastRatchetKeySenderKeyDistributionMessage",
];

/** besides the payload, a root key message may only carry these */
const ALLOWED_ALONGSIDE = new Set(["messageContextInfo", ...SENDER_KEY_FIELDS]);

const setKeys = (value: object) =>
  Object.entries(value).flatMap(([key, field]) =>
    field === undefined ? [] : [key],
  );

const hasOnly = (value: object, payload: string | null) =>
  setKeys(value).every((key) => key === payload || ALLOWED_ALONGSIDE.has(key));

export const isGroupRootKeyProtocolType = (type: number | undefined) =>
  type !== undefined && ROOT_KEY_TYPES.has(type);

/** a message that only distributes the sender's key for `group` */
const isSenderKeyOnly = (message: proto.Message, group: string) => {
  const distribution = message.senderKeyDistributionMessage;
  return (
    distribution?.groupId === group &&
    !!distribution.axolotlSenderKeyDistributionMessage?.length &&
    hasOnly(message, null)
  );
};

/** the protocol message carries exactly the field its type names */
const isRootKeyProtocol = (protocol: proto.Message_ProtocolMessage) => {
  const field =
    protocol.type === ProtocolType.GROUP_ROOT_KEY_REQUEST
      ? "groupRootKeyRequest"
      : protocol.type ===
          ProtocolType.MEMBERSHIP_FORM_KEY_FINGERPRINT_VERIFICATION
        ? "membershipFormKeyFingerprintVerification"
        : protocol.type === ProtocolType.GROUP_ROOT_KEY_SHARE
          ? "groupRootKeyShare"
          : undefined;
  if (!field) {
    return false;
  }
  // a request may leave out which key it wants
  if (
    protocol.type !== ProtocolType.GROUP_ROOT_KEY_REQUEST &&
    !protocol[field]
  ) {
    return false;
  }
  if (protocol.additionalPromptIds?.length) {
    return false;
  }
  return setKeys(protocol).every(
    (key) => key === "type" || key === field || key === "additionalPromptIds",
  );
};

const isRootKeyPayload = (message: proto.Message) => {
  const { protocolMessage } = message;
  return (
    !!protocolMessage &&
    hasOnly(message, "protocolMessage") &&
    isRootKeyProtocol(protocolMessage)
  );
};

/** our own devices wrap it in a `deviceSentMessage`, which may hold nothing else */
const isTaggedPayload = (message: proto.Message) => {
  const sent = message.deviceSentMessage;
  if (!sent) {
    return isRootKeyPayload(message);
  }
  return (
    !!sent.message &&
    hasOnly(message, "deviceSentMessage") &&
    isRootKeyPayload(sent.message)
  );
};

export const isGroupRootKeyStanza = (node: BinaryNode) =>
  getChild(node, "meta")?.attrs["appdata"] === GROUP_ROOT_KEY_APPDATA;

/**
 * A tagged stanza is a group stanza with one `<enc>`, or a one-to-one `<enc>`
 * that hands out the sender key followed by the `skmsg` with the payload.
 */
export const hasGroupRootKeyLayout = (node: BinaryNode) => {
  if (!isGroupJid(node.attrs["from"])) {
    return false;
  }
  const encs = getChildren(node, "enc").map((enc) => enc.attrs["type"]);
  if (encs.length === 1) {
    return true;
  }
  const [first, second, ...others] = encs;
  return (
    !others.length &&
    (first === "msg" || first === "pkmsg") &&
    second === "skmsg"
  );
};

export type GroupRootKeyPart =
  /** the one-to-one `<enc>` before the `skmsg`: only the sender key */
  "sender-key" | "content";

/** whether what an `<enc>` of a tagged stanza decrypted to is what the tag says */
export const fitsGroupRootKeyPart = (
  message: proto.Message,
  part: GroupRootKeyPart,
  { group, isDirect }: { group: string; isDirect: boolean },
) => {
  if (part === "sender-key") {
    return isSenderKeyOnly(message, group);
  }
  if (isDirect && isSenderKeyOnly(message, group)) {
    return true;
  }
  return isTaggedPayload(message);
};

/**
 * Root key messages are never shown in the chat. Untagged ones are recognized
 * the way web does while the feature is off.
 */
export const isGroupRootKeyMessage = (message: proto.Message) => {
  const { protocolMessage, groupRootKeyShare } = message;
  const isRootKey = protocolMessage
    ? isGroupRootKeyProtocolType(protocolMessage.type)
    : !!groupRootKeyShare;
  return (
    isRootKey &&
    setKeys(message).every(
      (key) =>
        key === "protocolMessage" ||
        key === "groupRootKeyShare" ||
        ALLOWED_ALONGSIDE.has(key),
    )
  );
};

export interface GroupRootKeyEntry {
  keyId: number;
  /** 32 bytes */
  rootKey: Uint8Array;
  createdTimestampMs?: number;
}

export type GroupRootKeyContent =
  | {
      type: "share";
      /** the sender's current key first, then past keys */
      entries: GroupRootKeyEntry[];
      /** sent as `Message.groupRootKeyShare` instead of a protocol message */
      isLegacyField: boolean;
    }
  /** `keyId` is left out when the sender asks for the current key */
  | { type: "request"; keyId?: number }
  | {
      type: "verification";
      requestId?: string;
      keyId?: number;
      keyFingerprint?: Uint8Array;
    };

export const parseKeyId = (keyId: string | undefined) => {
  if (keyId === undefined || !KEY_ID.test(keyId)) {
    return undefined;
  }
  const id = Number(keyId);
  return id <= MAX_KEY_ID ? id : undefined;
};

const toNumber = (value: Long | undefined) =>
  value === undefined ? undefined : value.toNumber();

const toEntry = ({
  keyId,
  groupRootKey,
  createdTimestampMs,
}: proto.GroupRootKeyShareEntry): GroupRootKeyEntry | undefined => {
  const id = parseKeyId(keyId);
  if (id === undefined || groupRootKey?.byteLength !== ROOT_KEY_BYTES) {
    return undefined;
  }
  return {
    keyId: id,
    rootKey: new Uint8Array(groupRootKey),
    createdTimestampMs: toNumber(createdTimestampMs),
  };
};

/** keeps the first valid entry as the current key, and the newest past keys after it */
const toEntries = (share: proto.GroupRootKeyShare | undefined) => {
  const seen = new Set<number>();
  const entries: GroupRootKeyEntry[] = [];
  for (const raw of (share?.keys ?? []).slice(0, MAX_SHARE_INPUT)) {
    const entry = toEntry(raw);
    if (!entry || seen.has(entry.keyId)) {
      continue;
    }
    seen.add(entry.keyId);
    entries.push(entry);
  }
  const [current, ...past] = entries;
  if (!current) {
    return [];
  }
  while (past.length > MAX_PAST_KEYS) {
    let oldest = 0;
    let oldestId = Infinity;
    for (let index = 0; index < past.length; index++) {
      const keyId = past[index]?.keyId ?? Infinity;
      if (keyId < oldestId) {
        oldest = index;
        oldestId = keyId;
      }
    }
    past.splice(oldest, 1);
  }
  return [current, ...past];
};

export const parseGroupRootKeyMessage = (
  message: proto.Message,
): GroupRootKeyContent | undefined => {
  const { protocolMessage } = message;
  if (!protocolMessage) {
    return message.groupRootKeyShare
      ? {
          type: "share",
          entries: toEntries(message.groupRootKeyShare),
          isLegacyField: true,
        }
      : undefined;
  }
  const { type } = protocolMessage;
  if (type === ProtocolType.GROUP_ROOT_KEY_SHARE) {
    return {
      type: "share",
      entries: toEntries(protocolMessage.groupRootKeyShare),
      isLegacyField: false,
    };
  }
  if (type === ProtocolType.GROUP_ROOT_KEY_REQUEST) {
    return {
      type: "request",
      keyId: parseKeyId(protocolMessage.groupRootKeyRequest?.keyId),
    };
  }
  if (type === ProtocolType.MEMBERSHIP_FORM_KEY_FINGERPRINT_VERIFICATION) {
    const verification =
      protocolMessage.membershipFormKeyFingerprintVerification;
    return {
      type: "verification",
      requestId: verification?.requestId,
      keyId: parseKeyId(verification?.keyId),
      keyFingerprint: verification?.keyFingerprint
        ? new Uint8Array(verification.keyFingerprint)
        : undefined,
    };
  }
  return undefined;
};

export interface GroupRootKeyUpdate {
  /** the stanza id */
  id: string;
  group: string;
  /** the device that sent it */
  sender: string;
  senderAlt?: string;
  fromMe: boolean;
  /** unix seconds */
  timestamp: number;
  content: GroupRootKeyContent;
}
