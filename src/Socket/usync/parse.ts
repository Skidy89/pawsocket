import type { BinaryNode } from "@skidy89/signal-protocol";
import * as proto from "../../../WAProto";
import {
  getBinaryContent,
  getChild,
  getChildren,
  getContentString,
  jidNormalizedUser,
} from "../../utils";
import { FEATURE_NAMES, type FeatureName } from "./protocols";
import type {
  USyncBotProfile,
  USyncBusiness,
  USyncContact,
  USyncDevice,
  USyncDevices,
  USyncEntry,
  USyncError,
  USyncProtocolName,
  USyncResult,
  USyncVerifiedName,
} from "./types";

const API_ISSUER = "ent:wa";
const SMB_ISSUER = "smb:wa";
const EMPTY_STATUS_CODE = "401";

const PROTOCOL_NAMES: readonly USyncProtocolName[] = [
  "bot",
  "business",
  "contact",
  "devices",
  "disappearing_mode",
  "feature",
  "lid",
  "picture",
  "status",
  "text_status",
  "username",
];

const toNumber = (value: string | undefined) => {
  const number = value === undefined ? Number.NaN : Number(value);
  return Number.isFinite(number) ? number : undefined;
};

const toJid = (jid: string | undefined) =>
  jid === undefined ? undefined : jidNormalizedUser(jid);

const childText = (node: BinaryNode | undefined, tag: string) =>
  getContentString(getChild(node, tag));

const parseError = (node: BinaryNode): USyncError | undefined => {
  const error = getChild(node, "error");
  if (!error) {
    return undefined;
  }
  const backoff = toNumber(error.attrs["backoff"]);
  return {
    code: toNumber(error.attrs["code"]) ?? 0,
    text: error.attrs["text"] ?? "",
    backoffMs: backoff && backoff > 0 ? backoff * 1000 : undefined,
  };
};

const parseContact = (node: BinaryNode): USyncContact => ({
  type: node.attrs["type"] ?? "",
  username: node.attrs["username"],
  isWorkAccount: node.attrs["non_e2ee_account_type"] === "work",
  content: getContentString(node),
});

const parseDeviceList = (node: BinaryNode) => {
  const devices: USyncDevice[] = [];
  for (const { attrs } of getChildren(node, "device")) {
    const id = toNumber(attrs["id"]);
    if (id === undefined) {
      continue;
    }
    devices.push({
      id,
      keyIndex: toNumber(attrs["key-index"]),
      isHosted: attrs["is_hosted"] === "true",
    });
  }
  return devices;
};

const parseDevices = (node: BinaryNode): USyncDevices => {
  const keyIndex = getChild(node, "key-index-list");
  const deviceList = getChild(node, "device-list");
  return {
    deviceList: deviceList && parseDeviceList(deviceList),
    keyIndex: keyIndex && {
      ts: toNumber(keyIndex.attrs["ts"]) ?? 0,
      expectedTs: toNumber(keyIndex.attrs["expected_ts"]),
      signedKeyIndexBytes: getBinaryContent(keyIndex),
    },
  };
};

const parseCertificate = (bytes: Uint8Array | undefined) => {
  if (!bytes?.length) {
    return undefined;
  }
  const { details } = proto.VerifiedNameCertificate.decode(bytes);
  return details && proto.VerifiedNameCertificate_Details.decode(details);
};

const parseVerifiedName = (node: BinaryNode): USyncVerifiedName => {
  const { attrs } = node;
  const details = parseCertificate(getBinaryContent(node));
  const actualActors = toNumber(attrs["actual_actors"]);
  const hostStorage = toNumber(attrs["host_storage"]);
  const privacyModeTs = toNumber(attrs["privacy_mode_ts"]);
  return {
    level: attrs["verified_level"],
    serial: attrs["serial"] || details?.serial?.toString(),
    name: details?.verifiedName,
    isApi: details?.issuer === API_ISSUER,
    isSmb: details?.issuer === SMB_ISSUER,
    privacyMode:
      actualActors !== undefined &&
      hostStorage !== undefined &&
      privacyModeTs !== undefined
        ? { actualActors, hostStorage, privacyModeTs }
        : undefined,
  };
};

const parseBusiness = (node: BinaryNode): USyncBusiness => {
  const verifiedName = getChild(node, "verified_name");
  const accountType = getChild(getChild(node, "profile"), "aea_account_type");
  return {
    pn: toJid(node.attrs["pn_jid"]),
    verifiedName: verifiedName && parseVerifiedName(verifiedName),
    aeaAccountType: accountType?.attrs["value"],
  };
};

const parseBotProfile = (node: BinaryNode): USyncBotProfile => {
  const profile = getChild(node, "profile");
  const commands = getChild(profile, "commands");
  const creator = getChild(profile, "creator");
  const isMetaCreated = childText(profile, "is_meta_created");
  return {
    name: childText(profile, "name") ?? "",
    attributes: childText(profile, "attributes") ?? "",
    description: childText(profile, "description") ?? "",
    category: childText(profile, "category") ?? "",
    isDefault: childText(profile, "default") === "true",
    prompts: getChildren(getChild(profile, "prompts"), "prompt").map(
      (prompt) => ({
        emoji: childText(prompt, "emoji") ?? "",
        text: childText(prompt, "text") ?? "",
      }),
    ),
    personaId: profile?.attrs["persona_id"] ?? "",
    commands: getChildren(commands, "command").map((command) => ({
      name: childText(command, "name") ?? "",
      description: childText(command, "description") ?? "",
    })),
    commandsDescription: childText(commands, "description") ?? "",
    isMetaCreated:
      isMetaCreated === undefined ? undefined : isMetaCreated === "true",
    creatorName: childText(creator, "name"),
    creatorProfileUrl: childText(creator, "profile_url"),
    posingAsProfessional: getChild(profile, "posing_as_professional")?.attrs[
      "type"
    ],
  };
};

const parseFeatures = (node: BinaryNode) => {
  const features = new Map<FeatureName, string>();
  for (const name of FEATURE_NAMES) {
    const value = getChild(node, name)?.attrs["value"];
    if (value !== undefined) {
      features.set(name, value);
    }
  }
  return features;
};

const parseStatus = (node: BinaryNode) =>
  getContentString(node) ||
  (node.content === undefined && node.attrs["code"] === EMPTY_STATUS_CODE
    ? ""
    : null);

const readProtocol = (
  entry: USyncEntry,
  name: USyncProtocolName,
  node: BinaryNode,
) => {
  const { attrs } = node;
  switch (name) {
    case "bot":
      entry.bot = parseBotProfile(node);
      break;
    case "business":
      entry.business = parseBusiness(node);
      break;
    case "contact":
      entry.contact = parseContact(node);
      break;
    case "devices":
      entry.devices = parseDevices(node);
      break;
    case "disappearing_mode":
      entry.disappearingMode = {
        duration: toNumber(attrs["duration"]) ?? 0,
        t: toNumber(attrs["t"]) ?? 0,
        ephemeralityDisabled: attrs["ephemerality_disabled"] === "true",
      };
      break;
    case "feature":
      entry.features = parseFeatures(node);
      break;
    case "lid":
      entry.lid = toJid(attrs["val"]);
      break;
    case "picture":
      entry.pictureId = toNumber(attrs["id"]);
      break;
    case "status":
      entry.status = parseStatus(node);
      break;
    case "text_status":
      entry.textStatus = {
        text: attrs["text"],
        emoji: getChild(node, "emoji")?.attrs["content"],
        ephemeralDurationSeconds: toNumber(attrs["ephemeral_duration_sec"]),
        lastUpdateTime: attrs["last_update_time"],
      };
      break;
    case "username":
      entry.username = getContentString(node) ?? null;
      break;
  }
};

const parseUser = (node: BinaryNode): USyncEntry => {
  const entry: USyncEntry = {
    id: toJid(node.attrs["jid"]),
    pn: toJid(node.attrs["pn_jid"]),
    bot: undefined,
    business: undefined,
    contact: undefined,
    devices: undefined,
    disappearingMode: undefined,
    features: undefined,
    lid: undefined,
    pictureId: undefined,
    status: undefined,
    textStatus: undefined,
    username: undefined,
    errors: new Map(),
  };
  for (const name of PROTOCOL_NAMES) {
    const child = getChild(node, name);
    if (!child) {
      continue;
    }
    const error = parseError(child);
    if (error) {
      entry.errors.set(name, error);
    } else {
      readProtocol(entry, name, child);
    }
  }
  return entry;
};

export const parseUSyncResult = (response: BinaryNode): USyncResult => {
  const usync = getChild(response, "usync");
  const summary = getChild(usync, "result");
  const result: USyncResult = {
    errors: new Map(),
    refreshSeconds: new Map(),
    list: [],
  };
  for (const name of PROTOCOL_NAMES) {
    const node = getChild(summary, name);
    if (!node) {
      continue;
    }
    const error = parseError(node);
    const refresh = toNumber(node.attrs["refresh"]);
    if (error) {
      result.errors.set(name, error);
    } else if (refresh !== undefined) {
      result.refreshSeconds.set(name, refresh);
    }
  }
  for (const user of getChildren(getChild(usync, "list"), "user")) {
    if (user.attrs["jid"] || getChild(user, "contact")) {
      result.list.push(parseUser(user));
    }
  }
  return result;
};
