import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChild, S_WHATSAPP_NET, toError } from "../../utils";
import type { Socket } from "../socket";

const cleanDirtyBit = async (sock: Socket, type: string, timestamp: string) => {
  try {
    await sock.query({
      tag: "iq",
      attrs: {
        to: S_WHATSAPP_NET,
        type: "set",
        xmlns: "urn:xmpp:whatsapp:dirty",
      },
      content: [{ tag: "clean", attrs: { type, timestamp } }],
    });
  } catch (error) {
    sock.logger?.warn("[DIRTY] not cleaned", type, toError(error).message);
  }
};

export const handleDirty = async (sock: Socket, node: BinaryNode) => {
  const { type, timestamp } = getChild(node, "dirty")?.attrs ?? {};
  if (type === "groups") {
    await sock.groups.invalidateAll();
    if (timestamp && sock.config.features.has("OptimalCache")) {
      await cleanDirtyBit(sock, type, timestamp);
    }
  } else if (type === "account_sync") {
    const { me } = sock.auth.creds;
    await sock.devices.invalidate(
      [me?.id, me?.lid].filter((jid) => jid !== undefined),
    );
  }
};
