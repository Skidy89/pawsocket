import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, test } from "bun:test";
import { Logger } from "../../src/logger";
import { Socket } from "../../src/Socket/socket";

const ack = (attrs: Record<string, string>): BinaryNode => ({
  tag: "ack",
  attrs: { id: "ABC", from: "123@lid", ...attrs },
});

const setup = () => {
  const lines: string[] = [];
  const sock = new Socket();
  sock.logger = new Logger("warn", (...args: unknown[]) => {
    lines.push(JSON.stringify(args));
  });
  return { sock, lines };
};

describe("acks of receipts", () => {
  test.each(["peer_msg", "hist_sync", "retry", undefined])(
    "type %p is handled silently",
    (type) => {
      const { sock, lines } = setup();
      const node = ack({ class: "receipt", ...(type ? { type } : {}) });
      expect(sock.nodes.dispatch(node)).toBe(1);
      expect(lines).toEqual([]);
    },
  );

  test("a refused receipt is logged", () => {
    const { sock, lines } = setup();
    const node = ack({ class: "receipt", type: "read", error: "479" });
    expect(sock.nodes.dispatch(node)).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("479");
  });

  test("an ack of a message nobody waits for still shows as unhandled", () => {
    const { sock } = setup();
    expect(sock.nodes.dispatch(ack({ class: "message" }))).toBe(0);
  });
});
