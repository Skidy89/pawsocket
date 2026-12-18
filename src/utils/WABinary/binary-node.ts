import type { BinaryNode } from "@skidy89/signal-protocol";
import type { ChildOf, ChildTag } from "./stanza-types";

export const S_WHATSAPP_NET = "s.whatsapp.net";

/** a node's children, or only those with the given tag */
export function getChildren<N extends BinaryNode>(
  node: N | undefined,
): ChildOf<N, ChildTag<N>>[];
export function getChildren<N extends BinaryNode, T extends ChildTag<N>>(
  node: N | undefined,
  tag: T,
): ChildOf<N, T>[];
export function getChildren(
  node: BinaryNode | undefined,
  tag?: string,
): BinaryNode[] {
  if (!node || !Array.isArray(node.content)) return [];
  return tag ? node.content.filter((child) => child.tag === tag) : node.content;
}

/** a node's first child with the given tag; the types can't promise the server sent it */
export function getChild<N extends BinaryNode, T extends ChildTag<N>>(
  node: N | undefined,
  tag: T,
): ChildOf<N, T> | undefined;
export function getChild(
  node: BinaryNode | undefined,
  tag: string,
): BinaryNode | undefined {
  return getChildren(node).find((child) => child.tag === tag);
}

export const getContentString = (node: BinaryNode | undefined) => {
  const content = node?.content;
  if (typeof content === "string") return content;
  if (content instanceof Uint8Array)
    return Buffer.from(content).toString("utf-8");
  return undefined;
};

/** the empty `type="result"` reply that acknowledges an iq, echoing its id */
export const iqResult = (node: BinaryNode): BinaryNode => {
  const id = node.attrs["id"];
  if (!id) throw new Error(`missing id on ${node.tag}`);
  return { tag: "iq", attrs: { to: S_WHATSAPP_NET, type: "result", id } };
};

/** a node's content as bytes; undefined when it holds children or nothing */
export const getBinaryContent = (node: BinaryNode | undefined) => {
  const content = node?.content;
  if (content instanceof Uint8Array) return Buffer.from(content);
  if (typeof content === "string") return Buffer.from(content, "utf-8");
  return undefined;
};
