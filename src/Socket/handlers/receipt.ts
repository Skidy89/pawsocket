import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  getChild,
  getChildren,
  isUserJid,
  jidNormalizedUser,
} from "../../utils";
import { fromReceipt, isMe } from "../lid";
import { isIgnoredJid } from "../messages/ignored";
import type { IncomingReceipt } from "../messages/types";
import type { Socket } from "../socket";

const STATUSES = new Map<string, IncomingReceipt["status"]>([
  ["", "delivered"],
  ["sender", "delivered"],
  ["inactive", "delivered"],
  ["read", "read"],
  ["read-self", "read"],
  ["played", "played"],
  ["played-self", "played"],
]);

type Entry = Pick<
  IncomingReceipt,
  "ids" | "senderJid" | "status" | "timestamp"
>;

const entriesOf = (node: BinaryNode, from: string): Entry[] => {
  const { id, participant, t, type } = node.attrs;
  const status = STATUSES.get(type ?? "");
  const grouped = getChildren(node, "participants");
  if (grouped.length) {
    const entries: Entry[] = [];
    for (const group of grouped) {
      const messageId = group.attrs["message_id"];
      const key = messageId ?? group.attrs["key"] ?? id;
      if (!key) {
        continue;
      }
      for (const { attrs } of getChildren(group, "user")) {
        const { jid } = attrs;
        const userStatus = messageId
          ? STATUSES.get(attrs["type"] ?? "")
          : status;
        if (!jid || !userStatus) {
          continue;
        }
        const timestamp = Number(attrs["t"] ?? t ?? 0);
        entries.push({
          ids: [key],
          senderJid: jid,
          status: userStatus,
          timestamp,
        });
      }
    }
    return entries;
  }
  if (!status) {
    return [];
  }
  const others = getChildren(getChild(node, "list"), "item").map(
    ({ attrs }) => attrs["id"],
  );
  const ids = [...new Set([id, ...others])].filter(
    (value): value is string => !!value,
  );
  return [
    {
      ids,
      senderJid: participant ?? from,
      status,
      timestamp: Number(t ?? 0),
    },
  ];
};

const emitReceipts = async (sock: Socket, node: BinaryNode) => {
  const { from, recipient } = node.attrs;
  if (!from) {
    return;
  }
  const entries = entriesOf(node, from);
  if (!entries.length) {
    return;
  }
  const { me } = sock.auth.creds;
  const chat = isMe(from, me) && recipient ? recipient : from;
  const isUserChat = isUserJid(chat);
  const remoteJid = isUserChat ? jidNormalizedUser(chat) : chat;
  const remoteJidAlt = isUserChat
    ? await sock.lidMapping.getAlternate(remoteJid)
    : undefined;
  if (isIgnoredJid(sock, remoteJid, remoteJidAlt)) {
    return;
  }
  const receipts = await Promise.all(
    entries.map(async ({ ids, senderJid, status, timestamp }) => ({
      ids,
      senderJid,
      timestamp,
      remoteJid,
      remoteJidAlt,
      senderAlt: await sock.lidMapping.getAlternate(senderJid),
      fromMe: isMe(senderJid, me),
      status,
    })),
  );
  for (const receipt of receipts) {
    sock.emit("receipt", receipt);
  }
};

export const handleReceipt = async (sock: Socket, node: BinaryNode) => {
  try {
    await sock.lidMapping.learnExtracted(fromReceipt(node));
    if (node.attrs["type"] === "retry") {
      await sock.retries.handle(node);
    } else {
      await emitReceipts(sock, node);
    }
  } finally {
    sock.sendAck(node);
  }
};
