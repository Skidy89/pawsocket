import { getChild } from "../../utils";
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Socket } from "../socket";

const FATAL_STREAM_CODES = new Set([401, 403, 440]);
/** logged out, locked and banned. Not 402, a ban that ends, nor 405 and 409, about our version */
const LOST_LOGIN_REASONS = new Set([401, 403, 406]);
/** the server wants us to log out */
const LOGOUT_STREAM_CODE = 516;

export const handleFailure = (sock: Socket, { attrs }: BinaryNode) => {
  const reason = Number(attrs["reason"] ?? 0);
  if (reason < 500) {
    sock.stopReconnecting();
  }
  if (LOST_LOGIN_REASONS.has(reason)) {
    sock.loseSession({ code: reason, reason: "Login refused" });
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
  if (conflict === "device_removed") {
    sock.loseSession({ code: code || 401, reason: "Device removed" });
  } else if (code === LOGOUT_STREAM_CODE) {
    sock.loseSession({ code, reason: "Logged out" });
  }
  sock.reportError(new Error(`Stream error: ${conflict ?? code}`));
};
