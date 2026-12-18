import type { BinaryNode } from "@skidy89/signal-protocol";

export const S_WHATSAPP_NET = "s.whatsapp.net";

export const getChildren = (
  node: BinaryNode | undefined,
  tag?: string,
): BinaryNode[] => {
  if (!node || !Array.isArray(node.content)) return [];
  return tag ? node.content.filter((child) => child.tag === tag) : node.content;
};

export const getChild = (node: BinaryNode | undefined, tag: string) =>
  getChildren(node).find((child) => child.tag === tag);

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
  if (!id) throw new Error(`Cannot acknowledge <${node.tag}> without an id`);
  return { tag: "iq", attrs: { to: S_WHATSAPP_NET, type: "result", id } };
};
