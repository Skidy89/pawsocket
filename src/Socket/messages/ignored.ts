import type { BinaryNode } from "@skidy89/signal-protocol";
import { isUserJid, jidNormalizedUser } from "../../utils";
import { isMe } from "../lid";
import type { Socket } from "../socket";

export const isIgnoredJid = (
  sock: Socket,
  jid: string,
  alternate?: string,
): boolean => {
  try {
    return sock.config.shouldIgnoreJid?.(jid, alternate) ?? false;
  } catch (error) {
    sock.reportError(error);
    return false;
  }
};

export const isIgnoredMessage = (
  sock: Socket,
  { attrs }: BinaryNode,
): boolean => {
  const { from, recipient, category } = attrs;
  if (!sock.config.shouldIgnoreJid || !from || category === "peer") {
    return false;
  }
  if (!isUserJid(from)) {
    return isIgnoredJid(sock, from);
  }
  const fromMe = isMe(from, sock.auth.creds.me);
  const chat = fromMe ? recipient : from;
  if (!chat) {
    return false;
  }
  const alternate = fromMe
    ? (attrs["recipient_pn"] ??
      attrs["recipient_lid"] ??
      attrs["peer_recipient_pn"] ??
      attrs["peer_recipient_lid"])
    : (attrs["sender_pn"] ?? attrs["sender_lid"]);
  return isIgnoredJid(
    sock,
    isUserJid(chat) ? jidNormalizedUser(chat) : chat,
    alternate && jidNormalizedUser(alternate),
  );
};
