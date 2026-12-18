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
  buildIntroHeader,
  encodeFrame,
  FrameReader,
  getChild,
  MessageTagGenerator,
  NOISE_WA_HEADER,
  resolveAuthState,
  S_WHATSAPP_NET,
  toError,
  type AuthCreds,
  type AuthState,
  type State,
} from "../utils";
import { Pairing } from "./login";
import {
  NodeRouter,
  type NodeHandler,
  type NodeMatcher,
  type NodeRouteOptions,
} from "./nodes";
import { registerConnectionHandlers, type LoginInfo } from "./handlers";
import { PreKeys, SenderKeys, SignalSessions } from "./signal";
import {
  Messages,
  type IncomingMessage,
  type IncomingNotification,
} from "./messages";
import { Logger } from "../logger";
import { Backoff, KeepAlive, openFastest, withRoutingInfo } from "./transport";
import { LidMapping } from "./signal";

export type SocketEvents = {
  state: [state: State];
  open: [];
  ready: [info: LoginInfo];
  node: [node: BinaryNode];
  qr: [qr: string];
  "creds.update": [update: Partial<AuthCreds>];
  message: [message: IncomingMessage];
  notification: [notification: IncomingNotification];
  close: [info: { code: number; reason: string; willReconnect: boolean }];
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

/** a connection that lasted this long starts the reconnect delays over */
const STABLE_AFTER_MS = 10_000;
/** how long to wait for the server's side of a close before dropping the socket */
const CLOSE_TIMEOUT_MS = 3_000;

export class Socket extends EventEmitter<SocketEvents> {
  readonly config: ResolvedConfig;
  readonly auth: AuthState;
  readonly messageTagGenerator = new MessageTagGenerator();
  logger: Logger | null = null;
  /** {@link Socket.onNode} */
  readonly nodes = new NodeRouter((error) => this.reportError(error));

  readonly pairing: Pairing;
  readonly prekeys: PreKeys;
  readonly sessions: SignalSessions;
  readonly senderKeys: SenderKeys;
  readonly messages: Messages;

  private ws: WebSocket | null = null;
  private noise: NoiseXxHandshake | null = null;
  private wire: WireSocket | null = null;
  private frames = new FrameReader();
  private _state: State = "idle";
  private readonly keepAlive: KeepAlive;
  private readonly backoff = new Backoff();
  private abortOpening: (() => void) | null = null;
  private shouldReconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private _serverTimeOffsetMs = 0;
  private pendingQueries = new Map<string, PendingQuery>();
  public lidMapping: LidMapping;

  constructor(config: SocketConfig = {}) {
    super();
    this.config = resolveConfig(config);
    this.auth = resolveAuthState(this.config);

    this.pairing = new Pairing(this);
    this.prekeys = new PreKeys(this);
    this.sessions = new SignalSessions(this);
    this.senderKeys = new SenderKeys(this);
    this.messages = new Messages(this);
    this.lidMapping = new LidMapping(this.auth.keys, {
      onConflict: (pn, source) => {
        this.logger?.warn(`[LID-MAPPING] Conflict for ${pn} from ${source}`);
      },
      onIdentityChange: (pn, oldLid, newLid) => {
        this.logger?.warn(
          `[LID-MAPPING] Identity change for ${pn}: ${oldLid} -> ${newLid}`,
        );
      },
      onUpdate: (updates) => {
        this.logger?.warn(`[LID-MAPPING] Updates: ${JSON.stringify(updates)}`);
      },
      OnSuccess: (source, pairs) => {
        this.logger?.log(
          `[LID-MAPPING] Successfully learned ${pairs.length} pairs from ${source}`,
        );
      },
    });

    this.keepAlive = new KeepAlive({
      idleMs: this.config.keepAliveMs,
      deadMs: this.config.deadSocketMs,
      isBusy: () => this.pendingQueries.size > 0,
      ping: () => this.ping(),
      onDead: () => {
        this.logger?.warn("[KEEPALIVE] server stopped answering, closing");
        this.drop(4408, "Connection lost");
      },
    });

    registerConnectionHandlers(this);
    this.pairing.register();
    this.messages.register();
  }

  onNode(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options?: NodeRouteOptions,
  ): () => void;
  onNode(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options?: NodeRouteOptions,
  ) {
    return this.nodes.on(matcher, handler, options);
  }

  waitForNode(matcher: NodeMatcher, timeoutMs?: number): Promise<BinaryNode>;
  waitForNode(matcher: NodeMatcher, timeoutMs?: number): Promise<BinaryNode> {
    return this.nodes.waitFor(matcher, timeoutMs);
  }

  get state() {
    return this._state;
  }

  get serverTimeOffsetMs() {
    return this._serverTimeOffsetMs;
  }

  connect(): Promise<void> {
    if (this._state !== "idle" && this._state !== "closed") {
      return Promise.reject(new Error(`Cannot connect while "${this._state}"`));
    }
    clearTimeout(this.reconnectTimer);
    this.logger = new Logger(this.config.features.has("DebugLogger"));
    this.frames = new FrameReader();
    this.wire = null;

    const { routingInfo } = this.auth.creds;
    let clientHello: Uint8Array;
    try {
      clientHello = this.buildClientHello(routingInfo);
    } catch (error) {
      return Promise.reject(toError(error));
    }
    this.setState("connecting");

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        fail(
          new Error(
            `Handshake timed out after ${this.config.connectTimeoutMs}ms`,
          ),
        );
        this.drop(4408, "Handshake timed out");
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

      const urls = this.config.waWebSocketUrls.map((url) =>
        withRoutingInfo(url, routingInfo),
      );
      this.abortOpening = openFastest(urls, {
        onOpen: (ws) => {
          this.abortOpening = null;
          this.ws = ws;
          ws.onmessage = (event) => {
            if (this.ws !== ws) return;
            try {
              this.onData(new Uint8Array(event.data as ArrayBuffer));
            } catch (error) {
              if (!settled) fail(toError(error));
              else this.reportError(error);
              this.drop();
            }
          };
          ws.onclose = ({ code, reason }) => {
            if (this.ws === ws) this.onClosed(code, reason);
          };
          this.logger?.log(
            "[CONNECT] using port",
            new URL(ws.url).port || 443,
            "with routing info",
            routingInfo?.length
              ? Buffer.from(routingInfo).toString("base64url")
              : "none",
            "url",
            ws.url,
          );
          this.setState("handshake");
          ws.send(clientHello);
        },
        onFail: (error) => {
          this.abortOpening = null;
          this.onClosed(1006, error.message);
        },
      });
    });
  }

  /** sends a stanza */
  sendNode(node: BinaryNode) {
    if (!this.wire || !this.ws) throw new Error("Socket is not open");

    this.ws.send(this.wire.send(node));
    this.logger?.log("[SEND]", node);
  }

  /** sends an iq and resolves with the server's `result`, or rejects with a {@link QueryError} */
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
        this.keepAlive.expectReply();
      } catch (error) {
        clearTimeout(timer);
        this.pendingQueries.delete(id);
        reject(toError(error));
      }
    });
  }

  sendAck(node: BinaryNode, errorCode?: number) {
    const { id, from, participant, recipient, type } = node.attrs;
    if (!id || !from) return;
    const attrs: Record<string, string> = { id, to: from, class: node.tag };
    if (errorCode) attrs["error"] = String(errorCode);
    if (participant) attrs["participant"] = participant;
    if (recipient) attrs["recipient"] = recipient;
    const unavailable =
      node.tag === "message" && !!getChild(node, "unavailable");
    if (type && (node.tag !== "message" || unavailable || errorCode)) {
      attrs["type"] = type;
    }
    if (unavailable && this.auth.creds.me) {
      attrs["from"] = this.auth.creds.me.id;
    }
    try {
      this.sendNode({ tag: "ack", attrs });
    } catch (error) {
      this.logger?.warn("[ACK] not sent", String(error));
    }
  }

  /** merges `update` into the creds, saves them, and emits `creds.update` */
  async updateCreds(update: Partial<AuthCreds>) {
    Object.assign(this.auth.creds, update);
    try {
      await this.auth.saveCreds();
    } catch (error) {
      this.reportError(error);
    }
    this.emit("creds.update", update);
  }
  updateServerTime({ attrs }: BinaryNode) {
    const serverTime = Number(attrs["t"]);
    if (!Number.isFinite(serverTime) || serverTime <= 0) return;
    this._serverTimeOffsetMs = serverTime * 1000 - Date.now();
    this.logger?.log("[SERVER TIME] offset", this._serverTimeOffsetMs, "ms");
  }

  sendUnifiedSession() {
    if (!this.ws || !this.wire) return;
    this.sendNode({
      tag: "ib",
      attrs: {},
      content: [
        {
          tag: "unified_session",
          attrs: {
            id: this.messageTagGenerator.generateUnifiedSessionId(
              this._serverTimeOffsetMs,
            ),
          },
        },
      ],
    });
  }

  reportError(error: unknown) {
    const err = toError(error);
    if (this.listenerCount("error") > 0) this.emit("error", err);
    else console.error("[pawsocket] unhandled error:", err);
  }

  /** closes the connection and leaves it closed */
  close(code?: number, reason?: string) {
    this.stopReconnecting();
    this.drop(code, reason);
  }

  stopReconnecting() {
    this.shouldReconnect = false;
    clearTimeout(this.reconnectTimer);
  }

  async end() {
    this.stopReconnecting();
    if (this._state !== "idle" && this._state !== "closed") {
      const closed = new Promise<void>((resolve) =>
        this.once("close", () => resolve()),
      );
      this.close();
      await closed;
    }
    await this.auth.close?.();
  }

  /** closes the connection; unlike {@link close}, it may be opened again by itself */
  private drop(code?: number, reason?: string) {
    if (this.abortOpening) {
      this.abortOpening();
      this.abortOpening = null;
      this.onClosed(code ?? 1000, reason ?? "");
      return;
    }
    const { ws } = this;
    if (!ws) return;
    if (ws.readyState <= WebSocket.OPEN) ws.close(code, reason);
    this.closeTimer ??= setTimeout(() => {
      if (this.ws !== ws) return;
      ws.terminate();
      this.onClosed(code ?? 1006, reason ?? "");
    }, CLOSE_TIMEOUT_MS);
  }

  private onClosed(code: number, reason: string) {
    if (this._state === "closed") return;
    clearTimeout(this.closeTimer);
    this.closeTimer = undefined;
    clearTimeout(this.stableTimer);
    this.pairing.stop();
    this.keepAlive.stop();
    this.ws = null;
    this.noise = null;
    this.wire = null;
    this.rejectPendingQueries(new Error(`Connection closed (${code})`));

    const willReconnect = this.config.reconnect && this.shouldReconnect;
    this.setState("closed");
    this.emit("close", { code, reason, willReconnect });
    if (willReconnect && this.shouldReconnect && this.state === "closed") {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    const delay = this.backoff.next();
    this.logger?.log("[RECONNECT] in", delay, "ms");
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connect().catch((error) =>
        this.logger?.warn("[RECONNECT]", toError(error).message),
      );
    }, delay);
  }

  private setState(state: State) {
    if (this._state === state) return;
    this._state = state;
    this.emit("state", state);
  }

  private buildClientHello(routingInfo?: Uint8Array) {
    const { creds } = this.auth;
    this.noise = new NoiseXxHandshake(
      creds.noiseKey.privKey,
      creds.noiseKey.pubKey,
      buildClientPayload(creds, this.config),
      NOISE_WA_HEADER,
    );
    return encodeFrame(
      this.noise.buildClientHello(),
      buildIntroHeader(routingInfo),
    );
  }

  private onData(chunk: Uint8Array) {
    this.keepAlive.received();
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
    this.ws!.send(encodeFrame(clientFinish));
    this.wire = this.noise.finishSocket();
    this.noise = null;
    this.setState("open");
    this.shouldReconnect = true;
    this.stableTimer = setTimeout(() => this.backoff.reset(), STABLE_AFTER_MS);
    this.keepAlive.start();
    this.emit("open");

    const rest = this.frames.rest();
    if (rest.length) this.onData(rest);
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

  private ping() {
    this.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "w:p" },
      content: [{ tag: "ping", attrs: {} }],
    }).catch((error) =>
      this.logger?.warn("[KEEPALIVE]", toError(error).message),
    );
  }
}
