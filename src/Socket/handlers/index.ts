import { iqResult, isBroadcastJid } from "../../utils";
import { one, pairFrom } from "../signal/lidMapping-Extract";
import type { Socket } from "../socket";
import { handleEdgeRouting } from "./ib";
import { handleFailure, handleStreamError } from "./stream";
import { handleSuccess } from "./success";

export * from "./ib";
export * from "./stream";
export * from "./success";

export const registerConnectionHandlers = (sock: Socket) => {
  sock.onNode(
    { tag: "iq", attrs: { type: "get", xmlns: "urn:xmpp:ping" } },
    (node) => {
      if (!node.attrs["id"]) return;
      sock.sendNode(iqResult(node));
    },
  );
  sock.onNode({ tag: "failure" }, (node) => handleFailure(sock, node));
  sock.onNode({ tag: "stream:error" }, (node) => handleStreamError(sock, node));
  sock.onNode({ tag: "success" }, (node) => handleSuccess(sock, node));
  sock.onNode({ tag: "ib", child: "edge_routing" }, (node) => {
    handleEdgeRouting(sock, node);
  });
  sock.onNode({ tag: "ib", child: "offline_preview" }, async (node) => {
    sock.logger?.log(`[OFFLINE-PREVIEW] Received offline preview batch of ${node.attrs["count"]} messages`);
    await sock.sendNode({
			tag: 'ib',
			attrs: {},
			content: [{ tag: 'offline_batch', attrs: { count: '200' } }]
		})
  });
  sock.onNode({ tag: "receipt" }, (node) => {
    const from = node.attrs["from"];
    const d = isBroadcastJid(from)
      ? one(
          "status-receipt",
          pairFrom(node.attrs["participant"], node.attrs["participant_pn"]),
        )
      : [];
    if (d.length)
      sock.lidMapping.learnMany(
        d.flatMap((u) => u.pairs),
        "status-receipt",
      );
    sock.sendAck(node);
  });
  sock.onNode({ tag: "status" }, (node) => {
    sock.sendAck(node);
  });
};
