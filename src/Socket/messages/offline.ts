import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChild, toError } from "../../utils";
import type { Socket } from "../socket";

const OFFLINE_BATCH_SIZE = 200;
const OFFLINE_BATCH_DEBOUNCE_MS = 500;

export class OfflineCatchUp {
  private active = false;
  private received = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly sock: Socket) {}

  get isIdle() {
    return !this.active;
  }

  register() {
    this.sock.onNode({ tag: "ib", child: "offline_preview" }, (node) => {
      const count = getChild(node, "offline_preview")?.attrs["count"];
      this.sock.logger?.log("[OFFLINE] pending stanzas:", count);
      this.stop();
      this.active = true;
      this.requestBatch();
    });
    this.sock.onNode({ tag: "ib", child: "offline" }, (node) => {
      this.stop();
      const count = Number(getChild(node, "offline")?.attrs["count"] ?? 0);
      this.sock.logger?.log("[OFFLINE] done, stanzas handled:", count);
      this.sock
        .trustCaches()
        .catch((error: unknown) => this.sock.reportError(error));
      this.sock.emit("offline", { count });
    });
  }

  stop() {
    this.active = false;
    this.received = 0;
    this.clearTimer();
  }

  note(node: BinaryNode) {
    if (!this.active || node.attrs["offline"] === undefined) {
      return;
    }
    this.received++;
    const isComplete = this.received >= OFFLINE_BATCH_SIZE;
    if (isComplete && this.sock.config.features.has("EagerOffline")) {
      this.clearTimer();
      this.requestBatch();
    } else {
      this.requestLater();
    }
  }

  private requestBatch() {
    const { received } = this;
    this.received = 0;
    try {
      this.sock.sendNode({
        tag: "ib",
        attrs: {},
        content: [
          {
            tag: "offline_batch",
            attrs: { count: String(OFFLINE_BATCH_SIZE) },
          },
        ],
      });
      this.sock.logger?.log("[OFFLINE] next batch, last one had", received);
    } catch (error) {
      this.sock.logger?.warn(
        "[OFFLINE] batch not requested",
        toError(error).message,
      );
      if (this.sock.state === "open") {
        this.requestLater();
      }
    }
  }

  private requestLater() {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.active) {
        this.requestBatch();
      }
    }, OFFLINE_BATCH_DEBOUNCE_MS);
  }

  private clearTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
