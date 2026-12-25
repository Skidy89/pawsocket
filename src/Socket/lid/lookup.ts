import { toError } from "../../utils";
import type { Socket } from "../socket";

const LOOKUP_DELAY_MS = 1_000;

export class LidLookup {
  private readonly waiting = new Set<string>();
  private readonly asked = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly sock: Socket) {}

  schedule(pn: string) {
    if (this.sock.state !== "open" || this.asked.has(pn)) {
      return;
    }
    this.asked.add(pn);
    this.waiting.add(pn);
    this.timer ??= setTimeout(() => {
      const pns = [...this.waiting];
      this.waiting.clear();
      this.timer = undefined;
      this.sock.usync
        .getLids(pns)
        .catch((error: unknown) =>
          this.sock.logger?.warn(
            "[USYNC] lookup failed",
            toError(error).message,
          ),
        );
    }, LOOKUP_DELAY_MS);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.waiting.clear();
    this.asked.clear();
  }
}
