import { iqResult } from "../../utils";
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
  sock.onNode({ tag: "ib", child: "edge_routing" }, (node) =>
    handleEdgeRouting(sock, node),
  );
  sock.onNode({ tag: "receipt" }, (node) => sock.sendAck(node));
};
