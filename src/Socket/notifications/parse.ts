import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  getBinaryContent,
  getChild,
  getChildren,
  getContentString,
  jidNormalizedUser,
} from "../../utils";
import { getChildString, optionalNumber } from "./fields";
import { parseGroupUpdate } from "./group";
import type {
  AccountUpdate,
  EncryptUpdate,
  IncomingNotification,
  MediaRetryResult,
  NewsletterUpdate,
  NotificationContent,
  NotificationDevice,
  TrustedContactToken,
} from "./types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseNewsletterUpdate = (child: BinaryNode): NewsletterUpdate => {
  const { attrs, tag } = child;
  switch (tag) {
    case "reaction":
      return {
        action: "reaction",
        serverId: attrs["message_id"],
        reaction: getChildString(child, "reaction"),
      };
    case "view":
      return {
        action: "view",
        serverId: attrs["message_id"],
        count: Number(getContentString(child) ?? 0),
      };
    case "participant":
      return {
        action: "participant",
        user: attrs["jid"],
        change: attrs["action"],
        role: attrs["role"],
      };
    case "update": {
      const settings = getChild(child, "settings");
      return {
        action: "settings",
        name: getChildString(settings, "name"),
        description: getChildString(settings, "description"),
      };
    }
    case "message":
      return {
        action: "message",
        serverId: attrs["message_id"] ?? attrs["server_id"],
      };
    default:
      return { action: "unknown", tag };
  }
};

const parseAccountUpdate = (child: BinaryNode): AccountUpdate => {
  switch (child.tag) {
    case "disappearing_mode":
      return {
        action: "disappearing_mode",
        duration: Number(child.attrs["duration"] ?? 0),
        timestamp: Number(child.attrs["t"] ?? 0),
      };
    case "blocklist":
      return {
        action: "blocklist",
        items: getChildren(child, "item").map(({ attrs }) => ({
          jid: attrs["jid"],
          blocked: attrs["action"] === "block",
        })),
      };
    default:
      return { action: "unknown", tag: child.tag };
  }
};

const parseEncryptUpdate = (child: BinaryNode): EncryptUpdate => {
  switch (child.tag) {
    case "count":
      return { action: "count", count: Number(child.attrs["value"] ?? 0) };
    case "digest":
    case "identity":
      return { action: child.tag };
    default:
      return { action: "unknown", tag: child.tag };
  }
};

export const parseMediaRetryResult = (node: BinaryNode): MediaRetryResult => {
  const error = getChild(node, "error");
  if (error) {
    return { errorCode: Number(error.attrs["code"] ?? 0) };
  }
  const encrypted = getChild(node, "encrypt");
  const ciphertext = getBinaryContent(getChild(encrypted, "enc_p"));
  const iv = getBinaryContent(getChild(encrypted, "enc_iv"));
  return ciphertext && iv ? { ciphertext, iv } : { errorCode: 404 };
};

const parseMex = (node: BinaryNode): NotificationContent => {
  const mex = getChild(node, "mex");
  const payload = mex?.content
    ? mex
    : (getChild(node, "update") ?? getChildren(node)[0]);
  const content = getContentString(payload);
  if (!content) {
    throw new Error("Missing payload in mex notification");
  }
  const parsed: unknown = JSON.parse(content);
  if (!isRecord(parsed)) {
    throw new Error("Invalid payload in mex notification");
  }
  const { operation, data, errors } = parsed;
  return {
    type: "mex",
    operation:
      typeof operation === "string" ? operation : payload?.attrs["op_name"],
    data: isRecord(data) ? data : parsed,
    errors: Array.isArray(errors) ? errors : [],
  };
};

const parseDevices = (node: BinaryNode | undefined): NotificationDevice[] => {
  const devices: NotificationDevice[] = [];
  for (const { attrs } of getChildren(node, "device")) {
    const jid = attrs["jid"];
    if (!jid) {
      continue;
    }
    devices.push({
      jid,
      lid: attrs["lid"],
      keyIndex: optionalNumber(attrs["key-index"]),
    });
  }
  return devices;
};

const parseCollections = (node: BinaryNode) => {
  const collections: { name: string; version: number }[] = [];
  for (const { attrs } of getChildren(node, "collection")) {
    const name = attrs["name"];
    if (!name) {
      continue;
    }
    collections.push({ name, version: Number(attrs["version"] ?? 0) });
  }
  return collections;
};

const parseTrustedTokens = (node: BinaryNode): TrustedContactToken[] => {
  const tokens: TrustedContactToken[] = [];
  for (const item of getChildren(getChild(node, "tokens"), "token")) {
    if (item.attrs["type"] !== "trusted_contact") {
      continue;
    }
    const token = getBinaryContent(item);
    const timestamp = Number(item.attrs["t"] ?? 0);
    if (token && timestamp) {
      tokens.push({ token, timestamp });
    }
  }
  return tokens;
};

export const parseNotification = (node: BinaryNode): NotificationContent => {
  const children = getChildren(node);
  const [child] = children;
  const type = node.attrs["type"];

  switch (type) {
    case "w:gp2":
      return {
        type,
        updates: children.map((update) => parseGroupUpdate(node, update)),
      };
    case "newsletter":
      return { type, updates: children.map(parseNewsletterUpdate) };
    case "account_sync":
      return { type, updates: children.map(parseAccountUpdate) };
    case "encrypt":
      return { type, updates: children.map(parseEncryptUpdate) };
    case "devices":
      return {
        type,
        action: child?.tag,
        devices: parseDevices(child),
        keyIndexTs: optionalNumber(
          getChild(child, "key-index-list")?.attrs["ts"],
        ),
      };
    case "contacts":
      return {
        type,
        action: child?.tag,
        oldJid: child?.attrs["old"],
        newJid: child?.attrs["new"],
      };
    case "picture": {
      const set = getChild(node, "set");
      const picture = set ?? getChild(node, "delete");
      return {
        type,
        action: set ? "set" : picture ? "delete" : undefined,
        pictureId: set?.attrs["id"],
        setBy: picture?.attrs["author"],
      };
    }
    case "server_sync":
      return { type, collections: parseCollections(node) };
    case "mediaretry": {
      const rmr = getChild(node, "rmr");
      return {
        type,
        key: {
          id: node.attrs["id"],
          remoteJid: rmr?.attrs["jid"],
          fromMe: rmr?.attrs["from_me"] === "true",
          participant: rmr?.attrs["participant"],
        },
        result: parseMediaRetryResult(node),
      };
    }
    case "mex":
      return parseMex(node);
    case "link_code_companion_reg": {
      const link = getChild(node, "link_code_companion_reg");
      return {
        type,
        stage: link?.attrs["stage"],
        ref: getBinaryContent(getChild(link, "link_code_pairing_ref")),
        forceManualRefresh: link?.attrs["force_manual_refresh"] === "true",
      };
    }
    case "privacy_token":
      return { type, tokens: parseTrustedTokens(node) };
    case undefined:
    default:
      return { type: "unknown", name: type };
  }
};

export const toIncomingNotification = (
  node: BinaryNode,
  from: string,
): IncomingNotification => ({
  ...parseNotification(node),
  id: node.attrs["id"],
  from: jidNormalizedUser(from),
  author: node.attrs["participant"],
  timestamp: Number(node.attrs["t"] ?? 0),
  stanza: node,
});
