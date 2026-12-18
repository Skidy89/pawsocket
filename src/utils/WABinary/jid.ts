import { S_WHATSAPP_NET } from "./binary-node";

export const LID_SERVER = "lid";
export const HOSTED_SERVER = "hosted";
export const HOSTED_LID_SERVER = "hosted.lid";
export const GROUP_SERVER = "g.us";
export const BROADCAST_SERVER = "broadcast";

export interface DecodedJid {
  user: string;
  server: string;
  device: number;
}

export const jidDecode = (jid: string | undefined): DecodedJid | undefined => {
  const at = jid?.indexOf("@") ?? -1;
  if (!jid || at < 0) return undefined;
  const server = jid.slice(at + 1);
  const userPart = jid.slice(0, at);
  const [userAgent = "", device] = userPart.split(":");
  const [user = ""] = userAgent.split("_");
  return { user, server, device: device ? Number(device) : 0 };
};

export const jidEncode = (user: string, server: string, device = 0) =>
  `${user}${device ? `:${device}` : ""}@${server}`;

export const jidNormalizedUser = (jid: string) => {
  const decoded = jidDecode(jid);
  if (!decoded) return jid;
  const server = decoded.server === "c.us" ? S_WHATSAPP_NET : decoded.server;
  return jidEncode(decoded.user, server);
};

export const isUserJid = (jid: string | undefined) => {
  const server = jidDecode(jid)?.server;
  return (
    server === S_WHATSAPP_NET ||
    server === LID_SERVER ||
    server === HOSTED_SERVER ||
    server === HOSTED_LID_SERVER
  );
};

export const isGroupJid = (jid: string | undefined) =>
  jidDecode(jid)?.server === GROUP_SERVER;

export const isBroadcastJid = (jid: string | undefined) =>
  jidDecode(jid)?.server === BROADCAST_SERVER;

export const isLidJid = (jid: string | undefined) => {
  const server = jidDecode(jid)?.server;
  return server === LID_SERVER || server === HOSTED_LID_SERVER;
};

export const areJidsSameUser = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && jidDecode(a)?.user === jidDecode(b)?.user;
