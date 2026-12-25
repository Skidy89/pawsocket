import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChild } from "../utils";

export class QueryError extends Error {
  constructor(
    readonly code: number,
    readonly text: string,
    readonly node: BinaryNode,
  ) {
    super(`Query failed: ${code}${text ? ` ${text}` : ""}`);
    this.name = "QueryError";
  }
}

/** the server didn't take a message of ours; `code` is the `error` of its ack */
export class MessageRefusedError extends Error {
  constructor(
    readonly code: number,
    readonly node: BinaryNode,
  ) {
    super(`Message refused: ${code}`);
    this.name = "MessageRefusedError";
  }
}

export const messageAckKey = (id: string) => `ack:${id}`;

interface PendingQuery {
  resolve: (node: BinaryNode) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class PendingQueries {
  private readonly pending = new Map<string, PendingQuery>();

  get size() {
    return this.pending.size;
  }

  async add(id: string, timeoutMs: number): Promise<BinaryNode> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(id, new Error(`Query ${id} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  settle(node: BinaryNode): boolean {
    if (node.tag === "ack") {
      return this.settleAck(node);
    }
    if (node.tag !== "iq") {
      return false;
    }
    const { id, type } = node.attrs;
    if (!id || (type !== "result" && type !== "error")) {
      return false;
    }
    const query = this.take(id);
    if (!query) {
      return false;
    }

    if (type === "result") {
      query.resolve(node);
    } else {
      const error = getChild(node, "error");
      query.reject(
        new QueryError(
          Number(error?.attrs["code"] ?? 0),
          error?.attrs["text"] ?? "",
          node,
        ),
      );
    }
    return true;
  }

  private settleAck(node: BinaryNode): boolean {
    const { id, class: kind, error } = node.attrs;
    if (!id || kind !== "message") {
      return false;
    }
    const message = this.take(messageAckKey(id));
    if (!message) {
      return false;
    }
    if (error) {
      message.reject(new MessageRefusedError(Number(error), node));
    } else {
      message.resolve(node);
    }
    return true;
  }

  fail(id: string, error: Error) {
    this.take(id)?.reject(error);
  }

  failAll(error: Error) {
    for (const id of this.pending.keys()) {
      this.fail(id, error);
    }
  }

  private take(id: string) {
    const query = this.pending.get(id);
    if (!query) {
      return undefined;
    }
    this.pending.delete(id);
    clearTimeout(query.timer);
    return query;
  }
}
