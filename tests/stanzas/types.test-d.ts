/** checked by `tsc`, never run */
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Socket } from "../../src";
import { isPairDeviceIq } from "../../src/Socket/login/pair-device";
import { getChild, getChildren } from "../../src/utils/WABinary";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const same = <A, B>(_: Equal<A, B>) => {};
declare const sock: Socket;
declare const node: BinaryNode;

sock.onNode({ tag: "success" }, (matched) => {
  same<typeof matched, BinaryNode>(true);
  const knownAttr: string | undefined = matched.attrs["location"];
  const unknownAttr: string | undefined = matched.attrs["participant_pn"];
  [knownAttr, unknownAttr];
});

sock.onNode(isPairDeviceIq, (matched) => {
  same<typeof matched, BinaryNode>(true);
});

sock.onNode(
  (matched) => matched.tag === "message",
  (matched) => {
    same<typeof matched, BinaryNode>(true);
  },
);

const child: BinaryNode | undefined = getChild(node, "arbitrary-child");
const children: BinaryNode[] = getChildren(node);
const taggedChildren: BinaryNode[] = getChildren(node, "arbitrary-child");
[child, children, taggedChildren];

export const waiting: Promise<BinaryNode> = sock.waitForNode({
  tag: "success",
});
export const query: Promise<BinaryNode> = sock.query({
  tag: "iq",
  attrs: { to: "s.whatsapp.net", type: "get", xmlns: "encrypt" },
});
// @ts-expect-error BinaryNode attributes must be strings
export const invalid = sock.query({ tag: "iq", attrs: { id: 1 } });
