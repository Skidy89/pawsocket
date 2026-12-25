import type { BinaryNode } from "@skidy89/signal-protocol";
import type { USyncProtocolName, USyncUser } from "./types";

const DEVICES_VERSION = "2";
const BOT_PROFILE_VERSION = "1";

export const FEATURE_NAMES = [
  "document",
  "encrypt",
  "encrypt_blist",
  "encrypt_contact",
  "encrypt_group_gen2",
  "encrypt_image",
  "encrypt_location",
  "encrypt_url",
  "encrypt_v2",
  "voip",
  "multi_agent",
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export interface USyncProtocol {
  name: USyncProtocolName;
  query: BinaryNode;
  forUser(user: USyncUser): BinaryNode | undefined;
}

const toNode = (
  tag: string,
  attrs: Record<string, string | undefined> = {},
  content?: BinaryNode["content"],
): BinaryNode => ({
  tag,
  attrs: Object.fromEntries(
    Object.entries(attrs).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  ),
  content,
});

const nothing = () => undefined;

const simple = (name: USyncProtocolName): USyncProtocol => ({
  name,
  query: toNode(name),
  forUser: nothing,
});

export const disappearingModeProtocol = () => simple("disappearing_mode");
export const pictureProtocol = () => simple("picture");
export const statusProtocol = () => simple("status");
export const textStatusProtocol = () => simple("text_status");

export const contactProtocol = (
  addressingMode: "pn" | "lid" = "pn",
): USyncProtocol => ({
  name: "contact",
  query: toNode("contact", {
    addressing_mode: addressingMode === "lid" ? "lid" : undefined,
  }),
  forUser: ({ phone, username, usernameKey, contactType, lid }) => {
    if (phone !== undefined) {
      return toNode("contact", {}, Buffer.from(phone, "utf-8"));
    }
    if (username !== undefined) {
      return toNode("contact", { username, pin: usernameKey, lid });
    }
    return contactType === undefined
      ? undefined
      : toNode("contact", { type: contactType });
  },
});

export const deviceProtocol = (): USyncProtocol => ({
  name: "devices",
  query: toNode("devices", { version: DEVICES_VERSION }),
  forUser: ({ deviceHash, ts, expectedTs }) =>
    deviceHash === undefined && ts === undefined && expectedTs === undefined
      ? undefined
      : toNode("devices", {
          device_hash: deviceHash,
          ts: ts?.toString(),
          expected_ts: expectedTs?.toString(),
        }),
});

export const businessProtocol = (profileVersion?: number): USyncProtocol => {
  const content = [toNode("verified_name")];
  if (profileVersion !== undefined) {
    content.push(toNode("profile", { v: String(profileVersion) }));
  }
  return {
    name: "business",
    query: toNode("business", {}, content),
    forUser: nothing,
  };
};

export const lidProtocol = (): USyncProtocol => ({
  name: "lid",
  query: toNode("lid"),
  forUser: ({ lid }) =>
    lid === undefined ? undefined : toNode("lid", { jid: lid }),
});

export const usernameProtocol = (): USyncProtocol => ({
  name: "username",
  query: toNode("username"),
  forUser: ({ username }) =>
    username === undefined ? undefined : toNode("username", { username }),
});

export const botProfileProtocol = (): USyncProtocol => ({
  name: "bot",
  query: toNode("bot", {}, [toNode("profile", { v: BOT_PROFILE_VERSION })]),
  forUser: ({ personaId }) =>
    toNode("bot", {}, [toNode("profile", { persona_id: personaId })]),
});

export const featuresProtocol = (
  features: readonly FeatureName[],
): USyncProtocol => {
  if (!features.length) {
    throw new Error("USync needs at least one feature");
  }
  return {
    name: "feature",
    query: toNode(
      "feature",
      {},
      features.map((feature) => toNode(feature)),
    ),
    forUser: nothing,
  };
};
