import { S_WHATSAPP_NET } from "./binary-node";

export const LID_SERVER = "lid";
export const HOSTED_SERVER = "hosted";
export const HOSTED_LID_SERVER = "hosted.lid";
export const GROUP_SERVER = "g.us";
export const BROADCAST_SERVER = "broadcast";
export const BOT_SERVER = "bot";
export const NEWSLETTER_SERVER = "newsletter";
export const STATUS_BROADCAST = `status@${BROADCAST_SERVER}`;

export interface DecodedJid {
  user: string;
  server: string;
  device: number;
}

const userEnd = (jid: string, end: number) => {
  const agent = jid.indexOf("_");
  return agent >= 0 && agent < end ? agent : end;
};

const parseDevice = (jid: string, start: number, at: number) => {
  const next = jid.indexOf(":", start);
  return Number(jid.slice(start, next >= 0 && next < at ? next : at));
};

export const jidDecode = (jid: string | undefined): DecodedJid | undefined => {
  const at = jid?.indexOf("@") ?? -1;
  if (!jid || at < 0) {
    return undefined;
  }
  const colon = jid.indexOf(":");
  const hasDevice = colon >= 0 && colon < at;
  return {
    user: jid.slice(0, userEnd(jid, hasDevice ? colon : at)),
    server: jid.slice(at + 1),
    device: hasDevice ? parseDevice(jid, colon + 1, at) : 0,
  };
};

export const decodeServer = (
  server: string | undefined,
): string | undefined => {
  switch (server) {
    case S_WHATSAPP_NET:
      return "c.us";
    case HOSTED_SERVER:
      return "h.us";
    case HOSTED_LID_SERVER:
      return "h.lid";
    case LID_SERVER:
      return "lid";
    case GROUP_SERVER:
      return "g.us";
    case BROADCAST_SERVER:
      return "broadcast";
    case NEWSLETTER_SERVER:
      return "newsletter";
    case BOT_SERVER:
      return "bot";
    case undefined:
    default:
      return server;
  }
};

export const jidEncode = (user: string, server: string, device = 0) =>
  `${user}${device ? `:${device}` : ""}@${server}`;

export const jidNormalizedUser = (jid: string) => {
  if (!jid.includes(":") && !jid.includes("_") && !jid.endsWith("@c.us")) {
    return jid;
  }
  const decoded = jidDecode(jid);
  if (!decoded) {
    return jid;
  }
  const server = decoded.server === "c.us" ? S_WHATSAPP_NET : decoded.server;
  return jidEncode(decoded.user, server);
};

const hasServer = (jid: string | undefined, server: string) => {
  if (!jid?.endsWith(server)) {
    return false;
  }
  const at = jid.length - server.length - 1;
  return at >= 0 && jid.indexOf("@") === at;
};

export const isPnJid = (jid: string | undefined) =>
  hasServer(jid, S_WHATSAPP_NET) || hasServer(jid, HOSTED_SERVER);

export const isUserHostedJid = (jid: string | undefined) =>
  hasServer(jid, HOSTED_SERVER);

export const isUserHostedLid = (jid: string | undefined) =>
  hasServer(jid, HOSTED_LID_SERVER);

export const isLidJid = (jid: string | undefined) =>
  hasServer(jid, LID_SERVER) || hasServer(jid, HOSTED_LID_SERVER);

export const isUserJid = (jid: string | undefined) =>
  isPnJid(jid) || isLidJid(jid);

export const isBotJid = (jid: string | undefined) => hasServer(jid, BOT_SERVER);

export const isGroupJid = (jid: string | undefined) =>
  hasServer(jid, GROUP_SERVER);

export const isBroadcastJid = (jid: string | undefined) =>
  hasServer(jid, BROADCAST_SERVER);

export const areJidsSameUser = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && jidDecode(a)?.user === jidDecode(b)?.user;

export const BOT_PHONE_REGEX = /^1313555\d{4}$|^131655500\d{2}$/;

/** Meta's bots, by their `@bot` JID or by their reserved phone numbers */
export const isBot = (jid: string | undefined): boolean =>
  isBotJid(jid) ||
  (isPnJid(jid) && BOT_PHONE_REGEX.test(jidDecode(jid)?.user ?? ""));
