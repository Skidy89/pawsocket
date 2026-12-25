import { iqResult } from "../../utils";
import type { Socket } from "../socket";
import { handleCall } from "./call";
import { handleDirty } from "./dirty";
import { handleEdgeRouting } from "./ib";
import { handleReceipt } from "./receipt";
import { handleFailure, handleStreamError } from "./stream";
import { handleSuccess } from "./success";

export * from "./call";
export * from "./dirty";
export * from "./ib";
export * from "./receipt";
export * from "./stream";
export * from "./success";

export const registerConnectionHandlers = (sock: Socket) => {
  sock.onNode(
    { tag: "iq", attrs: { type: "get", xmlns: "urn:xmpp:ping" } },
    (node) => {
      if (node.attrs["id"]) {
        sock.sendNode(iqResult(node));
      }
    },
  );
  sock.onNode({ tag: "failure" }, (node) => handleFailure(sock, node));
  sock.onNode({ tag: "stream:error" }, (node) => handleStreamError(sock, node));
  sock.onNode({ tag: "success" }, async (node) => handleSuccess(sock, node));
  sock.onNode({ tag: "ib", child: "edge_routing" }, async (node) =>
    handleEdgeRouting(sock, node),
  );
  sock.onNode({ tag: "ib", child: "dirty" }, async (node) =>
    handleDirty(sock, node),
  );
  sock.onNode({ tag: "call" }, async (node) => handleCall(sock, node));
  sock.onNode({ tag: "receipt" }, async (node) => handleReceipt(sock, node));
  sock.onNode({ tag: "ack", attrs: { class: "receipt" } }, (node) => {
    const { error, type, id } = node.attrs;
    if (error) {
      sock.logger?.warn("[ACK] receipt refused", { id, type, error });
    }
  });
};
