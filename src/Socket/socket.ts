import { EventEmitter } from "events";
import {
  NoiseXxHandshake,
  type BinaryNode,
  type WireSocket,
} from "@skidy89/signal-protocol";
import {
  resolveConfig,
  type ResolvedConfig,
  type SocketConfig,
} from "../config";
import {
  buildClientPayload,
  encodeFrame,
  FrameReader,
  getChild,
  iqResult,
  MessageTagGenerator,
  NOISE_WA_HEADER,
  resolveAuthState,
  S_WHATSAPP_NET,
  toError,
  type AuthState,
  type State,
} from "../utils";
import { getPairDeviceRefs, isPairDeviceIq, rotateQrs } from "./login";
import {
  NodeRouter,
  type NodeHandler,
  type NodeMatcher,
  type NodeRouteOptions,
} from "./nodes";
import { Logger } from "../logger";

export type SocketEvents = {
  /** every state change: idle → connecting → handshake → open → closed */
  state: [state: State];
  /** the Noise handshake finished; stanzas can be sent and received */
  open: [];
  /** a decoded stanza from the server */
  node: [node: BinaryNode];
  /** text to render as a QR code for the phone to scan; a new one replaces the last */
  qr: [qr: string];
  close: [info: { code: number; reason: string }];
  error: [error: Error];
};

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

interface PendingQuery {
  resolve: (node: BinaryNode) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const KEEP_ALIVE_GRACE_MS = 5_000;

export class Socket extends EventEmitter<SocketEvents> {
  readonly config: ResolvedConfig;
  readonly auth: AuthState;
  private ws: WebSocket | null = null;
  private noise: NoiseXxHandshake | null = null;
  private wire: WireSocket | null = null;
  private frames = new FrameReader();
  private _state: State = "idle";
  private qrRotation: ReturnType<typeof rotateQrs> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private lastReceivedAt = 0;
  private pendingQueries = new Map<string, PendingQuery>();
  public messageTagGenerator: MessageTagGenerator = new MessageTagGenerator();
  public logger: Logger | null = null;
  /** {@link Socket.onNode} */
  readonly nodes = new NodeRouter((error) => this.emitError(error));

  constructor(config: SocketConfig = {}) {
    super();
    this.config = resolveConfig(config);
    this.auth = resolveAuthState(this.config);
    this.registerNodeHandlers();
  }

  onNode(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options?: NodeRouteOptions,
  ) {
    return this.nodes.on(matcher, handler, options);
  }

  waitForNode(matcher: NodeMatcher, timeoutMs?: number) {
    return this.nodes.waitFor(matcher, timeoutMs);
  }

  get state() {
    return this._state;
  }

  connect(): Promise<void> {
    if (this._state !== "idle" && this._state !== "closed") {
      return Promise.reject(new Error(`Cannot connect while "${this._state}"`));
    }
    this.logger = new Logger(this.config.features.has("DebugLogger"));
    this.frames = new FrameReader();
    this.wire = null;
    this.setState("connecting");

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        fail(
          new Error(
            `Handshake timed out after ${this.config.connectTimeoutMs}ms`,
          ),
        );
        this.close();
      }, this.config.connectTimeoutMs);

      let settled = false;
      const settle = () => {
        settled = true;
        clearTimeout(timer);
        this.off("open", onOpen);
        this.off("close", onClose);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settle();
        reject(error);
      };
      const onOpen = () => {
        settle();
        resolve();
      };
      const onClose = ({ code, reason }: { code: number; reason: string }) =>
        fail(
          new Error(
            `Connection closed during handshake (${code}${reason ? `: ${reason}` : ""})`,
          ),
        );

      this.once("open", onOpen);
      this.once("close", onClose);

      const ws = new WebSocket(this.config.waWebSocketUrl, {
        headers: { Origin: "https://web.whatsapp.com" },
      });
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        try {
          this.startHandshake();
        } catch (error) {
          fail(toError(error));
          this.close();
        }
      };
      ws.onmessage = (event) => {
        try {
          this.onData(new Uint8Array(event.data as ArrayBuffer));
        } catch (error) {
          if (!settled) fail(toError(error));
          else this.emitError(error);
          this.close();
        }
      };
      ws.onclose = (event) => {
        this.stopQr();
        this.stopKeepAlive();
        this.rejectPendingQueries(
          new Error(`Connection closed (${event.code})`),
        );
        this.ws = null;
        this.noise = null;
        this.wire = null;
        this.setState("closed");
        this.emit("close", { code: event.code, reason: event.reason });
      };
      this.ws = ws;
    });
  }

  /** sends a stanza */
  sendNode(node: BinaryNode) {
    if (!this.wire || !this.ws) throw new Error("Socket is not open");

    this.ws.send(this.wire.send(node));
    this.logger?.log("[SEND]", node);
  }

  query(
    node: BinaryNode,
    timeoutMs = this.config.queryTimeoutMs,
  ): Promise<BinaryNode> {
    const id =
      node.attrs["id"] || this.messageTagGenerator.generateMessageTag();
    const stanza: BinaryNode = { ...node, attrs: { ...node.attrs, id } };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingQueries.delete(id);
        reject(new Error(`Query ${id} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pendingQueries.set(id, { resolve, reject, timer });
      try {
        this.sendNode(stanza);
      } catch (error) {
        clearTimeout(timer);
        this.pendingQueries.delete(id);
        reject(toError(error));
      }
    });
  }

  close(code?: number, reason?: string) {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN)
      this.ws.close(code, reason);
  }

  async end() {
    if (this.ws) {
      const closed = new Promise<void>((resolve) =>
        this.once("close", () => resolve()),
      );
      this.close();
      await closed;
    }
    await this.auth.close?.();
  }

  private emitError(error: unknown) {
    const err = toError(error);
    if (this.listenerCount("error") > 0) this.emit("error", err);
    else console.error("[pawsocket] unhandled error:", err);
  }

  private setState(state: State) {
    if (this._state === state) return;
    this._state = state;
    this.emit("state", state);
  }

  private startHandshake() {
    const { creds } = this.auth;
    this.noise = new NoiseXxHandshake(
      creds.noiseKey.privKey,
      creds.noiseKey.pubKey,
      buildClientPayload(creds, this.config),
      NOISE_WA_HEADER,
    );
    this.setState("handshake");
    this.ws!.send(encodeFrame(this.noise.buildClientHello(), true));
  }

  private onData(chunk: Uint8Array) {
    this.lastReceivedAt = Date.now();
    if (this.wire) {
      for (const node of this.wire.receive(chunk)) {
        this.logger?.log("[RECV]", node);
        this.emit("node", node);
        if (this.settleQuery(node)) continue;
        if (!this.nodes.dispatch(node)) {
          this.logger?.log("[UNHANDLED]", node.tag, node.attrs);
        }
      }
      return;
    }

    this.frames.push(chunk);
    const serverHello = this.frames.next();
    if (!serverHello || !this.noise) return;

    const clientFinish =
      this.noise.readServerHelloAndBuildClientFinish(serverHello);
    this.ws!.send(encodeFrame(clientFinish, false));
    this.wire = this.noise.finishSocket();
    this.noise = null;
    this.setState("open");
    this.startKeepAlive();
    this.emit("open");

    const rest = this.frames.rest();
    if (rest.length) this.onData(rest);
  }

  private registerNodeHandlers() {
    this.nodes.on(isPairDeviceIq, (node) => this.onPairDevice(node));
    this.nodes.on(
      { tag: "iq", attrs: { type: "get", xmlns: "urn:xmpp:ping" } },
      (node) => this.sendNode(iqResult(node)),
    );
  }

  private settleQuery(node: BinaryNode): boolean {
    if (node.tag !== "iq") return false;
    const { id, type } = node.attrs;
    if (!id || (type !== "result" && type !== "error")) return false;
    const pending = this.pendingQueries.get(id);
    if (!pending) return false;

    this.pendingQueries.delete(id);
    clearTimeout(pending.timer);
    if (type === "result") {
      pending.resolve(node);
    } else {
      const error = getChild(node, "error");
      pending.reject(
        new QueryError(
          Number(error?.attrs["code"] ?? 0),
          error?.attrs["text"] ?? "",
          node,
        ),
      );
    }
    return true;
  }

  private rejectPendingQueries(error: Error) {
    for (const { reject, timer } of this.pendingQueries.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.pendingQueries.clear();
  }

  private startKeepAlive() {
    this.stopKeepAlive();
    const { keepAliveMs } = this.config;
    this.keepAliveTimer = setInterval(() => {
      if (this._state !== "open") return;
      if (
        Date.now() - this.lastReceivedAt >
        keepAliveMs + KEEP_ALIVE_GRACE_MS
      ) {
        this.logger?.warn("[KEEPALIVE] no data from server, closing");
        this.close(4408, "Connection lost");
        return;
      }
      this.query({
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "w:p" },
        content: [{ tag: "ping", attrs: {} }],
      }).catch((error) => this.logger?.warn("[KEEPALIVE]", error));
    }, keepAliveMs);
  }

  private stopKeepAlive() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = null;
  }
  private onPairDevice(node: BinaryNode) {
    this.sendNode(iqResult(node));

    this.stopQr();
    this.qrRotation = rotateQrs(
      getPairDeviceRefs(node),
      this.auth.creds,
      this.config.browser,
      {
        firstMs: this.config.qrFirstTimeoutMs,
        nextMs: this.config.qrTimeoutMs,
        onQr: (qr) => this.emit("qr", qr),
        onExhausted: () => this.close(4408, "QR refs exhausted"),
      },
    );
  }

  private stopQr() {
    this.qrRotation?.stop();
    this.qrRotation = null;
  }
}
