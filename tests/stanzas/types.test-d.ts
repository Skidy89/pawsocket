/** checked by `tsc`, never run: each `@ts-expect-error` must be an error */
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Socket } from "../../src";
import { isPairDeviceIq } from "../../src/Socket/login/pair-device";
import { isPairSuccessIq } from "../../src/Socket/login/pair-success";
import {
  isGroupMessage,
  isPrivateMessage,
} from "../../src/Socket/messages/incoming";
import {
  getChild,
  getChildren,
  type IncomingStanza,
  type MessageStanza,
  type PairDeviceStanza,
  type PairSuccessStanza,
  type PassiveActiveReply,
} from "../../src/utils/WABinary";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const same = <A, B>(_: Equal<A, B>) => {};
declare const sock: Socket;

sock.onNode({ tag: "success" }, (node) => {
  same<(typeof node.attrs)["t"], string>(true);
  // @ts-expect-error no such attribute
  node.attrs["tt"];
});

sock.onNode(
  { tag: "iq", attrs: { type: "get", xmlns: "urn:xmpp:ping" } },
  (node) => same<typeof node.attrs.xmlns, "urn:xmpp:ping">(true),
);

sock.onNode({ tag: "iq", child: "pair-success" }, (node) => {
  const device = getChild(getChild(node, "pair-success"), "device");
  const jid = device?.attrs.jid;
  same<typeof jid, string | undefined>(true);
  // @ts-expect-error no such child
  getChild(node, "pair-sucess");
  // @ts-expect-error no such child
  getChildren(node, "device");
});

sock.onNode({ tag: ["message", "receipt"] }, (node) =>
  same<typeof node.tag, "message" | "receipt">(true),
);

// no type for it: anything goes
sock.onNode({ tag: "presence" }, (node) => {
  same<typeof node, BinaryNode>(true);
  node.attrs["anything"];
  getChild(node, "anything");
});
sock.onNode({ tag: "iq", attrs: { xmlns: "unknown" } }, (node) =>
  same<typeof node, BinaryNode>(true),
);

// a tag only known at runtime
declare const tag: string;
sock.onNode({ tag }, (node) => same<typeof node, BinaryNode>(true));

// an attribute the types don't have yet
declare const message: MessageStanza;
const plain: BinaryNode = message;
plain.attrs["brand_new"];

declare const isMessage: (node: BinaryNode) => node is MessageStanza;
sock.onNode(isMessage, (node) => same<typeof node, MessageStanza>(true));
sock.onNode(
  (node) => node.tag.startsWith("m"),
  (node) => same<typeof node, BinaryNode>(true),
);

declare const incoming: IncomingStanza;
incoming satisfies BinaryNode;
sock.sendAck(incoming);

export const waiting = async () => {
  const success = await sock.waitForNode({ tag: "success" });
  same<typeof success.tag, "success">(true);
  const guarded = await sock.waitForNode(isMessage, 10);
  same<typeof guarded, MessageStanza>(true);
};

export const queries = async () => {
  const active = await sock.query({
    tag: "iq",
    attrs: { to: "s.whatsapp.net", type: "set", xmlns: "passive" },
    content: [{ tag: "active", attrs: {} }],
  });
  same<typeof active, PassiveActiveReply>(true);
  const count = await sock.query({
    tag: "iq",
    attrs: { to: "s.whatsapp.net", type: "get", xmlns: "encrypt" },
    content: [{ tag: "count", attrs: {} }],
  });
  same<typeof count, BinaryNode>(true);
  const node: BinaryNode = count;
  const untyped = await sock.query(node);
  same<typeof untyped, BinaryNode>(true);
  // @ts-expect-error attributes are strings
  sock.query({ tag: "iq", attrs: { id: 1 } });
};

// one type per tag, whichever variant arrives
sock.onNode({ tag: "message" }, ({ attrs }) => {
  same<typeof attrs.category, "peer" | undefined>(true);
  same<typeof attrs.participant, string | undefined>(true);
});
sock.onNode({ tag: "stream:error" }, (node) => {
  same<typeof node.attrs.code, string | undefined>(true);
  const reason = getChild(node, "conflict")?.attrs.type;
  same<typeof reason, string | undefined>(true);
});

sock.onNode(isPairDeviceIq, (node) => same<typeof node, PairDeviceStanza>(true));
sock.onNode(isPairSuccessIq, (node) => same<typeof node, PairSuccessStanza>(true));
sock.onNode(isPrivateMessage, (node) => same<typeof node, MessageStanza>(true));
sock.onNode(isGroupMessage, (node) => same<typeof node, MessageStanza>(true));

// notifications are told apart by their type
sock.onNode({ tag: "notification", attrs: { type: "encrypt" } }, (node) => {
  const count = getChild(node, "count")?.attrs.value;
  same<typeof count, string | undefined>(true);
  // @ts-expect-error belongs to account_sync
  getChild(node, "blocklist");
});
sock.onNode({ tag: "notification", attrs: { type: "account_sync" } }, (node) => {
  getChild(node, "blocklist");
});
// group notifications have no type: WhatsApp's parsers cover only some of them
sock.onNode({ tag: "notification", attrs: { type: "w:gp2" } }, (node) => {
  same<typeof node, BinaryNode>(true);
  getChild(node, "leave");
});
