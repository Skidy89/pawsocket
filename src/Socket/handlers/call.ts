import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChildren } from "../../utils";
import type { Socket } from "../socket";

const ANSWERED_WITH_RECEIPT = new Set([
  "offer",
  "accept",
  "reject",
  "enc_rekey",
]);

export const handleCall = (sock: Socket, node: BinaryNode) => {
  const { id, from } = node.attrs;
  if (!id || !from) return;
  const [action] = getChildren(node);
  const callId = action?.attrs["call-id"];
  const creator = action?.attrs["call-creator"];
  if (action && callId && creator && ANSWERED_WITH_RECEIPT.has(action.tag)) {
    sock.sendNode({
      tag: "receipt",
      attrs: { to: from, id },
      content: [
        {
          tag: action.tag,
          attrs: { "call-id": callId, "call-creator": creator },
        },
      ],
    });
    return;
  }
  const attrs: Record<string, string> = { to: from, id, class: "call" };
  if (action) attrs["type"] = action.tag;
  sock.sendNode({ tag: "ack", attrs });
};
