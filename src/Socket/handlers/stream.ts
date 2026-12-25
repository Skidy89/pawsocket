import { getChild } from "../../utils";
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Socket } from "../socket";

const FATAL_STREAM_CODES = new Set([401, 403, 440]);

export const handleFailure = (sock: Socket, { attrs }: BinaryNode) => {
  const reason = Number(attrs["reason"] ?? 0);
  if (reason < 500) {
    sock.stopReconnecting();
  }
  sock.reportError(new Error(`Login refused: ${reason}`));
};

export const handleStreamError = (sock: Socket, node: BinaryNode) => {
  const code = Number(node.attrs["code"] ?? 0);
  if (code === 515) {
    return;
  }
  const conflict = getChild(node, "conflict")?.attrs["type"];
  if (conflict || FATAL_STREAM_CODES.has(code)) {
    sock.stopReconnecting();
  }
  sock.reportError(new Error(`Stream error: ${conflict ?? code}`));
};
