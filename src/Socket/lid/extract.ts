import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  areJidsSameUser,
  getChild,
  getChildren,
  isBroadcastJid,
  isGroupJid,
} from "../../utils";
import {
  lidUser,
  pnUser,
  type Extracted,
  type LidPnPair,
  type LidPnSource,
} from "./mapping";

export type Me = { id: string; lid?: string } | undefined;

export const isMe = (jid: string | undefined, me: Me) =>
  !!me && (areJidsSameUser(jid, me.id) || areJidsSameUser(jid, me.lid));

export const pairFrom = (
  a: string | undefined,
  b: string | undefined,
): LidPnPair | undefined => {
  if (!a || !b) {
    return undefined;
  }
  if (lidUser(a) && pnUser(b)) {
    return { lid: a, pn: b };
  }
  if (pnUser(a) && lidUser(b)) {
    return { lid: b, pn: a };
  }
  return undefined;
};

export const pairsFromAttrs = (
  attrs: BinaryNode["attrs"],
  couples: readonly (readonly [string, string])[],
) =>
  couples.flatMap(([jidKey, altKey]) => {
    const pair = pairFrom(attrs[jidKey], attrs[altKey]);
    return pair ? [pair] : [];
  });

export const one = (
  source: LidPnSource,
  ...pairs: (LidPnPair | undefined)[]
): Extracted[] => {
  const found = pairs.filter((pair): pair is LidPnPair => !!pair);
  return found.length ? [{ source, pairs: found }] : [];
};

const descendants = (
  node: BinaryNode,
  found: BinaryNode[] = [],
): BinaryNode[] => {
  for (const child of getChildren(node)) {
    found.push(child);
    descendants(child, found);
  }
  return found;
};

const fromDevicesNotification = ({ attrs }: BinaryNode): Extracted[] =>
  one("device-notification", pairFrom(attrs["from"], attrs["lid"]));

const fromIdentityNotification = (node: BinaryNode): Extracted[] =>
  getChild(node, "identity")
    ? one(
        "create-or-replace-display-names",
        pairFrom(node.attrs["from"], node.attrs["lid"]),
      )
    : [];

const fromContactsNotification = (node: BinaryNode): Extracted[] => {
  const modify = getChild(node, "modify");
  if (!modify) {
    return [];
  }
  return one(
    "contact-notification",
    pairFrom(modify.attrs["old"], modify.attrs["old_lid"]),
    pairFrom(modify.attrs["new"], modify.attrs["new_lid"]),
  );
};

export const fromGroupNode = (node: BinaryNode): Extracted[] =>
  one(
    "create-or-replace-display-names",
    ...pairsFromAttrs(node.attrs, [["participant", "participant_pn"]]),
    ...descendants(node).flatMap(({ tag, attrs }) => {
      switch (tag) {
        case "participant":
        case "requested_user":
          return pairsFromAttrs(attrs, [
            ["jid", "phone_number"],
            ["jid", "lid"],
          ]);
        case "group":
          return pairsFromAttrs(attrs, [
            ["creator", "creator_pn"],
            ["s_o", "s_o_pn"],
          ]);
        case "subject":
          return pairsFromAttrs(attrs, [["s_o", "s_o_pn"]]);
        case "description":
          return pairsFromAttrs(attrs, [["participant", "participant_pn"]]);
        default:
          return [];
      }
    }),
  );

export const fromNotification = (node: BinaryNode): Extracted[] => {
  switch (node.attrs["type"]) {
    case "devices":
      return fromDevicesNotification(node);
    case "encrypt":
      return fromIdentityNotification(node);
    case "contacts":
      return fromContactsNotification(node);
    case "w:gp2":
      return fromGroupNode(node);
    case undefined:
    default:
      return [];
  }
};

const fromPeerRecipient = (
  chat: string | undefined,
  attrs: BinaryNode["attrs"],
): Extracted[] => {
  const pair =
    pairFrom(chat, attrs["peer_recipient_pn"]) ??
    pairFrom(chat, attrs["peer_recipient_lid"]);
  if (!pair) {
    return [];
  }
  const latest = attrs["recipient_latest_lid"];
  if (latest && lidUser(latest)) {
    return one(
      "recipient-latest-lid",
      { lid: pair.lid, pn: pair.pn, old: true },
      { lid: latest, pn: pair.pn },
    );
  }
  return one(lidUser(chat) ? "peer-lid-message" : "peer-pn-message", pair);
};

const fromBroadcastRecipients = (node: BinaryNode): Extracted[] =>
  getChildren(getChild(node, "participants"), "to").flatMap(({ attrs }) =>
    fromPeerRecipient(attrs["jid"], attrs),
  );

export const fromMessage = (node: BinaryNode, me: Me): Extracted[] => {
  const { attrs } = node;
  const { from, participant, recipient } = attrs;
  if (isGroupJid(from) || isBroadcastJid(from)) {
    return [
      ...one(
        "process-phone-number-mapping",
        pairFrom(participant, attrs["participant_pn"]) ??
          pairFrom(participant, attrs["participant_lid"]),
      ),
      ...fromBroadcastRecipients(node),
    ];
  }
  if (!isMe(from, me)) {
    return one(
      "process-phone-number-mapping",
      pairFrom(from, attrs["sender_pn"]) ?? pairFrom(from, attrs["sender_lid"]),
    );
  }
  const direct =
    pairFrom(recipient, attrs["recipient_pn"]) ??
    pairFrom(recipient, attrs["recipient_lid"]);
  return direct
    ? one("process-phone-number-mapping", direct)
    : fromPeerRecipient(recipient, attrs);
};

export const fromCall = (node: BinaryNode): Extracted[] => {
  const { from, sender_lid: senderLid } = node.attrs;
  const [action] = getChildren(node);
  return one(
    "voip-lid",
    pairFrom(senderLid, from),
    pairFrom(from, action?.attrs["caller_pn"]),
    ...getChildren(getChild(action, "group_info")).flatMap(({ attrs }) =>
      pairsFromAttrs(attrs, [["jid", "user_pn"]]),
    ),
  );
};

export const fromReceipt = ({ attrs }: BinaryNode): Extracted[] =>
  isBroadcastJid(attrs["from"])
    ? one(
        "status-receipt",
        pairFrom(attrs["participant"], attrs["participant_pn"]),
      )
    : [];
