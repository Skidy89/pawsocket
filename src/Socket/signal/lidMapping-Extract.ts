import type { BinaryNode } from "@skidy89/signal-protocol";
import { areJidsSameUser, getChild, getChildren } from "../../utils";
import { lidUser, pnUser, type LidPnPair, type LidPnSource } from "./";

export interface Extracted {
  source: LidPnSource;
  pairs: LidPnPair[];
}

export type Me = { id: string; lid?: string } | undefined;

export const isMe = (jid: string | undefined, me: Me) =>
  !!me && (areJidsSameUser(jid, me.id) || areJidsSameUser(jid, me.lid));
export const pairFrom = (
  a: string | undefined,
  b: string | undefined,
): LidPnPair | undefined => {
  if (!a || !b) return undefined;
  if (lidUser(a) && pnUser(b)) return { lid: a, pn: b };
  if (pnUser(a) && lidUser(b)) return { lid: b, pn: a };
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
) => {
  const found = pairs.filter((pair): pair is LidPnPair => !!pair);
  return found.length ? [{ source, pairs: found }] : [];
};

const descendants = (node: BinaryNode): BinaryNode[] =>
  getChildren(node).flatMap((child) => [child, ...descendants(child)]);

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
  if (!modify) return [];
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
    default:
      return [];
  }
};
