import type { Logger } from "../../logger";
import type { USyncQuery } from "./query";
import type { USyncProtocolName, USyncResult } from "./types";

type USyncQueryShape = Pick<USyncQuery, "context" | "protocols">;

const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const canSkip = ({ context, protocols }: USyncQueryShape) =>
  context === "interactive" ||
  ((context === "message" || context === "voip") &&
    protocols.some(({ name }) => name === "devices"));

export class USyncBackoff {
  private readonly backoffs = new Map<USyncProtocolName, Promise<void>>();

  constructor(private readonly getLogger: () => Logger | null) {}

  async waitFor(query: USyncQueryShape) {
    if (canSkip(query)) {
      return;
    }
    await Promise.all(
      query.protocols.map(async ({ name }) => this.backoffs.get(name)),
    );
  }

  record({ protocols }: USyncQueryShape, { errors }: USyncResult) {
    for (const { name } of protocols) {
      const delayMs = errors.get(name)?.backoffMs;
      if (delayMs) {
        this.start(name, Math.min(delayMs, MAX_TIMEOUT_MS));
      }
    }
  }

  private start(name: USyncProtocolName, delayMs: number) {
    this.getLogger()?.log("[USYNC] backoff", name, delayMs, "ms");
    const backoff = new Promise<void>((resolve) => {
      setTimeout(() => {
        if (this.backoffs.get(name) === backoff) {
          this.backoffs.delete(name);
        }
        resolve();
      }, delayMs).unref();
    });
    this.backoffs.set(name, backoff);
  }
}
