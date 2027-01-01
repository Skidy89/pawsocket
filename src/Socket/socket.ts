import { EventEmitter } from "events";
import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  resolveConfig,
  type ResolvedConfig,
  type SocketConfig,
} from "../config";
import {
  applyCreds,
  buildClientPayload,
  buildIntroHeader,
  encodeFrame,
  FrameReader,
  getChild,
  isLidJid,
  isPnJid,
  isRecord,
  jidNormalizedUser,
  MessageTagGenerator,
  NOISE_WA_HEADER,
  NoiseHandshake,
  resolveAuthState,
  S_WHATSAPP_NET,
  toError,
  type AuthCreds,
  type AuthState,
  type NoiseSocket,
  type State,
} from "../utils";
import type { proto, WAMessage } from "../defaults";
import { logUnhandledError, Logger } from "../logger";
import { AppState, type AppStateUpdate } from "./app-state";
import { DeviceLists } from "./devices";
import { Groups, type GroupSettingsUpdate } from "./groups";
import { registerConnectionHandlers, type LoginInfo } from "./handlers";
import type { GroupHistory, HistorySync } from "./history";
import { LidLookup, LidMapping, type LidPnUpdate } from "./lid";
import { Pairing, PairingCode } from "./login";
import {
  MediaConn,
  MeSocket,
  Messages,
  OfflineCatchUp,
  RetryRequests,
  SendingSocket,
  type AnyMediaContent,
  type AnyMessageContent,
  type GroupRootKeyUpdate,
  type IncomingMessage,
  type IncomingReceipt,
  type MessageOpts,
  type MessageRef,
  type SendMessageOpts,
} from "./messages";
import {
  NodeRouter,
  type NodeHandler,
  type NodeMatcher,
  type NodeRouteOptions,
} from "./nodes";
import { Notifications, type IncomingNotification } from "./notifications";
import { Presence, type PresenceUpdate } from "./presence";
import { ServerProps } from "./props";
import { messageAckKey, PendingQueries } from "./queries";
import { PreKeys, SenderKeys, SignalSessions } from "./signal";
import { TCToken } from "./tctokens/tctoken";
import { Backoff, KeepAlive, openFastest, withRoutingInfo } from "./transport";
import { USync } from "./usync";

export type SocketEvents = {
  state: [state: State];
  open: [];
  ready: [info: LoginInfo];
  node: [node: BinaryNode];
  qr: [qr: string];
  "creds.update": [update: Partial<AuthCreds>];
  message: [message: IncomingMessage];
  receipt: [receipt: IncomingReceipt];
  notification: [notification: IncomingNotification];
  history: [history: HistorySync];
  "group-history": [history: GroupHistory];
  "group-root-key": [update: GroupRootKeyUpdate];
  "lid-mapping": [updates: LidPnUpdate[]];
  "app-state": [update: AppStateUpdate];
  "group-update": [update: GroupSettingsUpdate];
  presence: [update: PresenceUpdate];
  offline: [info: { count: number }];
  close: [info: { code: number; reason: string; willReconnect: boolean }];
  /** only if better reconnect and better socket are used */
  "session-removed": [info: LostSession];
  error: [error: Error];
};

export interface LostSession {
  code: number;
  reason: string;
}

/** a connection that lasted this long starts the reconnect delays over */
const STABLE_AFTER_MS = 10_000;
/** how long to wait for the server's side of a close before dropping the socket */
const CLOSE_TIMEOUT_MS = 3_000;
/** the longest reconnect delay with `BetterReconnect` */
const BETTER_MAX_DELAY_MS = 60_000;
/** how long until `BetterSocket` looks again if something was going on */
const CLEAN_RETRY_MS = 250;
const CLEAN_REASON = "Clean restart";

const toChunk = (data: unknown) => {
  if (!(data instanceof ArrayBuffer)) {
    throw new TypeError("Expected a binary frame");
  }
  return new Uint8Array(data);
};

interface Opening {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** a restart of `BetterSocket` */
interface Cleaning {
  /** resolves when messages can be sent again, or when it didn't work out */
  done: Promise<void>;
  finish: () => void;
  isClosing: boolean;
}

export class Socket extends EventEmitter<SocketEvents> {
  readonly config: ResolvedConfig;
  readonly auth: AuthState;
  readonly messageTagGenerator = new MessageTagGenerator();
  logger: Logger | null = null;
  /** {@link Socket.onNode} */
  readonly nodes = new NodeRouter((error) => this.reportError(error));

  readonly pairing: Pairing;
  readonly pairingCode: PairingCode;
  readonly prekeys: PreKeys;
  readonly sessions: SignalSessions;
  readonly senderKeys: SenderKeys;
  readonly messages: Messages;
  readonly mediaConn: MediaConn;
  readonly sending: SendingSocket;
  readonly retries: RetryRequests;
  readonly notifications: Notifications;
  readonly lidMapping: LidMapping;
  readonly lidLookup: LidLookup;
  readonly props: ServerProps;
  readonly tcTokens: TCToken;
  readonly usync: USync;
  readonly devices: DeviceLists;
  readonly groups: Groups;
  readonly appState: AppState;
  readonly presence: Presence;
  readonly me: MeSocket;
  private readonly offline: OfflineCatchUp;

  private ws: WebSocket | null = null;
  private noise: NoiseHandshake | null = null;
  private wire: NoiseSocket | null = null;
  private frames = new FrameReader();
  private connectionState: State = "idle";
  private readonly keepAlive: KeepAlive;
  private readonly backoff: Backoff;
  /** with `BetterReconnect`, what `connect()` gave, through all its attempts */
  private opening: Opening | undefined;
  private cleaning: Cleaning | undefined;
  /** set once the session can't be used again and is to be removed */
  private lostSession: LostSession | undefined;
  private removal: Promise<void> | undefined;
  private cleanTimer: ReturnType<typeof setTimeout> | undefined;
  /** calls that send something and aren't done */
  private sendsRunning = 0;
  private abortOpening: (() => void) | null = null;
  private shouldReconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private clockOffsetMs = 0;
  private readonly pendingQueries = new PendingQueries();

  constructor(config: SocketConfig = {}) {
    super();
    this.config = resolveConfig(config);
    this.backoff = new Backoff(
      this.config.features.has("BetterReconnect")
        ? BETTER_MAX_DELAY_MS
        : undefined,
    );
    this.auth = resolveAuthState(this.config);

    this.lidMapping = this.createLidMapping();
    this.lidLookup = new LidLookup(this);
    this.props = new ServerProps(this);
    this.tcTokens = new TCToken(this);
    this.usync = new USync(this);
    this.devices = new DeviceLists(this);
    this.groups = new Groups(this);
    this.pairing = new Pairing(this);
    this.pairingCode = new PairingCode(this);
    this.prekeys = new PreKeys(this);
    this.sessions = new SignalSessions(this);
    this.senderKeys = new SenderKeys(this);
    this.messages = new Messages(this);
    this.mediaConn = new MediaConn(this);
    this.sending = new SendingSocket(this);
    this.retries = new RetryRequests(this);
    this.notifications = new Notifications(this);
    this.appState = new AppState(this);
    this.presence = new Presence(this);
    this.me = new MeSocket(this);
    this.offline = new OfflineCatchUp(this);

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
    this.notifications.register();
    this.presence.register();
    this.offline.register();
  }

  /** adds a handler for incoming nodes; returns a function that removes it */
  onNode(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options?: NodeRouteOptions,
  ): () => void {
    return this.nodes.on(matcher, handler, options);
  }

  async waitForNode(
    matcher: NodeMatcher,
    timeoutMs?: number,
  ): Promise<BinaryNode> {
    return this.nodes.waitFor(matcher, timeoutMs);
  }

  get state() {
    return this.connectionState;
  }

  get serverTimeOffsetMs() {
    return this.clockOffsetMs;
  }

  /**
   * Resolves once connected. With `BetterReconnect` it keeps trying, and only
   * rejects if that is stopped, as by `close()` or `end()`.
   */
  async connect(): Promise<void> {
    if (this.connectionState !== "idle" && this.connectionState !== "closed") {
      throw new Error(`Cannot connect while "${this.connectionState}"`);
    }
    if (this.lostSession) {
      throw new Error("The session was removed. Make a new socket to log in");
    }
    if (!this.config.features.has("BetterReconnect")) {
      return this.openOnce();
    }

    this.shouldReconnect = true;
    const opening = (this.opening ??= Promise.withResolvers<void>());
    this.openOnce()
      .then(() => this.settleOpening())
      .catch((error: unknown) => {
        const isOver =
          this.connectionState === "idle" || this.connectionState === "closed";
        if (isOver && !this.reconnectTimer) {
          this.settleOpening(toError(error));
        }
      });
    return opening.promise;
  }

  private settleOpening(error?: Error) {
    const { opening } = this;
    this.opening = undefined;
    if (error) {
      opening?.reject(error);
    } else {
      opening?.resolve();
    }
  }

  private async openOnce(): Promise<void> {
    this.clearReconnect();
    this.logger = this.createLogger();
    this.frames = new FrameReader();
    this.wire = null;

    const { routingInfo } = this.auth.creds;
    let clientHello: Uint8Array;
    try {
      clientHello = this.buildClientHello(routingInfo);
    } catch (error) {
      throw toError(error);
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
        if (settled) {
          return;
        }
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
      this.abortOpening = openFastest(urls, this.config.proxy, {
        onOpen: (ws) => {
          this.abortOpening = null;
          this.ws = ws;
          ws.addEventListener("message", (event) => {
            // what comes while closing to clean up isn't answered, so it comes again
            if (this.ws !== ws || this.cleaning?.isClosing) {
              return;
            }
            try {
              this.onData(toChunk(event.data));
            } catch (error) {
              if (!settled) {
                fail(toError(error));
              } else {
                this.reportError(error);
              }
              this.drop();
            }
          });
          ws.addEventListener("close", (event) => {
            if (this.ws !== ws) {
              return;
            }
            this.onClosed(Number(event.code), String(event.reason));
          });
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
  isLogged() {
    if (!this.auth.creds.me) {
      throw new Error("not logged in");
    }
  }

  /** sends a stanza */
  sendNode(node: BinaryNode) {
    if (!this.wire || !this.ws) {
      throw new Error("Socket is not open");
    }

    this.ws.send(this.wire.send(node));
    this.logger?.debugLog("[SEND]", node);
  }

  async mexQuery({ c }: { c: Record<string, unknown> }) {
    const result = await this.query({
      attrs: { type: "get", xmlns: "w:mex", to: S_WHATSAPP_NET },
      content: Buffer.from(JSON.stringify(c), "utf-8"),
      tag: "iq",
    });
    const mex = getChild(result, "result");
    if (!mex || !mex.content) {
      throw new Error("mex query failed: no result");
    }
    const content: unknown = JSON.parse(mex.content.toString());
    if (!isRecord(content)) {
      throw new Error("mex query failed: invalid result");
    }
    return content;
  }
  async privacyQuery({ name, value }: { name: string; value: string }) {
    const query: BinaryNode = {
      attrs: {},
      content: [
        {
          attrs: { name, value },
          tag: "category",
        },
      ],
      tag: "privacy",
    };
    const result = await this.query({
      attrs: {},
      content: [query],
      tag: "iq",
    });
    return result;
  }

  /** sends an iq and resolves with the server's `result`, or rejects with a {@link QueryError} */
  async query(
    node: BinaryNode,
    timeoutMs = this.config.queryTimeoutMs,
  ): Promise<BinaryNode> {
    const id =
      node.attrs["id"] || this.messageTagGenerator.generateMessageTag();
    const stanza: BinaryNode = {
      tag: node.tag,
      attrs: { ...node.attrs, id },
      content: node.content,
    };

    return this.sendExpecting(id, stanza, timeoutMs);
  }

  /** both addresses of a user, as far as they are known; `undefined` if `jid` is not a user */
  async findJid(
    jid: string,
  ): Promise<{ jid?: string; lid?: string } | undefined> {
    const user = jidNormalizedUser(jid);
    if (isLidJid(user)) {
      return { jid: await this.lidMapping.getPn(user), lid: user };
    }
    if (isPnJid(user)) {
      return { jid: user, lid: await this.lidMapping.getLid(user) };
    }
    return undefined;
  }

  /** sends an edit message */
  async editMessage(jid: string, key: WAMessage["key"], edit: proto.Message) {
    return this.whileOpen(async () => this.sending.buildEdit(jid, key, edit));
  }

  async deleteMessage(
    jid: string,
    key: MessageRef | undefined,
  ): Promise<WAMessage> {
    return this.whileOpen(async () => this.sending.buildDelete(jid, key));
  }

  async readMessages(keys: readonly MessageRef[]): Promise<void> {
    return this.whileOpen(async () => this.messages.receipts.sendRead(keys));
  }

  /** the media of a message as a stream, so its size doesn't matter for memory */
  async downloadMedia(message: WAMessage, signal?: AbortSignal) {
    return this.mediaConn.download(message, signal);
  }

  async sendMessage(
    jid: string,
    content: AnyMessageContent,
    opts?: SendMessageOpts,
  ): Promise<WAMessage> {
    return this.whileOpen(async () =>
      this.sending.sendContent(jid, content, opts),
    );
  }

  /**
   * uploads the media of `content` and returns the message that points to it,
   * without sending it, like Baileys' `prepareWAMessageMedia`. `mentions` and
   * `contextInfo` are applied; change what you need and send it with
   * {@link relayMessage}, or put it in an interactive header
   */
  async prepareMessageMedia(content: AnyMediaContent): Promise<proto.Message> {
    return this.whileOpen(async () =>
      this.sending.prepareMessageMedia(content),
    );
  }

  /** encrypts and sends a message; resolves once the server has taken it */
  async relayMessage(
    jid: string,
    message: proto.Message,
    opts?: MessageOpts,
  ): Promise<WAMessage> {
    return this.whileOpen(async () => this.sending.send(jid, message, opts));
  }

  /** sends a `<message>` and resolves with the server's ack, or rejects with a {@link MessageRefusedError} */
  async sendMessageNode(
    node: BinaryNode,
    timeoutMs = this.config.queryTimeoutMs,
  ): Promise<BinaryNode> {
    const { id } = node.attrs;
    if (!id) {
      throw new Error("Message without an id");
    }
    return this.sendExpecting(messageAckKey(id), node, timeoutMs);
  }

  /** keeps `BetterSocket` from cutting `task` off, or waits until it is done */
  async whileOpen<T>(task: () => Promise<T>): Promise<T> {
    if (this.cleaning) {
      await this.cleaning.done;
    }
    this.sendsRunning++;
    try {
      return await task();
    } finally {
      this.sendsRunning--;
    }
  }

  private async sendExpecting(
    key: string,
    node: BinaryNode,
    timeoutMs: number,
  ) {
    const reply = this.pendingQueries.add(key, timeoutMs);
    try {
      this.sendNode(node);
      this.keepAlive.expectReply();
    } catch (error) {
      this.pendingQueries.fail(key, toError(error));
    }
    return reply;
  }

  /** tells the server we got a stanza; with `errorCode`, that we refuse it */
  sendAck(node: BinaryNode, errorCode?: number) {
    const { id, from, participant, recipient, type } = node.attrs;
    if (!id || !from) {
      return;
    }
    const attrs: Record<string, string> = { id, to: from, class: node.tag };
    if (errorCode) {
      attrs["error"] = String(errorCode);
    }
    if (participant) {
      attrs["participant"] = participant;
    }
    if (recipient) {
      attrs["recipient"] = recipient;
    }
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
      this.logger?.warn("[ACK] not sent", toError(error).message);
    }
  }

  /**
   * asks the server for a pairing code for `jid`.
   * jid can be lid or pn *ONLY* if its learned lid {@link Socket.findJid}
   */
  async requestPairingCode(jid: string, pairCode?: string): Promise<string> {
    return this.pairingCode.request(jid, pairCode);
  }

  /** merges `update` into the creds, saves them, and emits `creds.update` */
  async updateCreds(update: Partial<AuthCreds>) {
    applyCreds(this.auth.creds, update);
    try {
      await this.auth.saveCreds();
    } catch (error) {
      this.reportError(error);
    }
    this.emit("creds.update", update);
  }

  updateServerTime({ attrs }: BinaryNode) {
    const serverTime = Number(attrs["t"]);
    if (!Number.isFinite(serverTime) || serverTime <= 0) {
      return;
    }
    this.clockOffsetMs = serverTime * 1000 - Date.now();
    this.logger?.log("[SERVER TIME] offset", this.clockOffsetMs, "ms");
  }

  sendUnifiedSession() {
    if (!this.ws || !this.wire) {
      return;
    }
    this.sendNode({
      tag: "ib",
      attrs: {},
      content: [
        {
          tag: "unified_session",
          attrs: {
            id: this.messageTagGenerator.generateUnifiedSessionId(
              this.clockOffsetMs,
            ),
          },
        },
      ],
    });
  }

  reportError(error: unknown) {
    const err = toError(error);
    if (this.listenerCount("error") > 0) {
      this.emit("error", err);
    } else if (this.config.logger && this.logger) {
      this.logger.error("[ERROR] unhandled", err);
    } else {
      logUnhandledError(err);
    }
  }

  /** closes the connection and leaves it closed */
  close(code?: number, reason?: string) {
    this.stopReconnecting();
    this.drop(code, reason);
  }

  async trustCaches() {
    const { wire } = this;
    await this.notifications.idle();
    if (this.wire !== wire) {
      return;
    }
    this.devices.confirm();
    this.groups.confirm();
  }

  stopReconnecting() {
    this.shouldReconnect = false;
    this.clearReconnect();
    this.settleOpening(new Error("Stopped connecting"));
    this.finishCleaning();
  }

  loseSession(info: LostSession) {
    const { features } = this.config;
    if (!features.has("BetterReconnect") || !features.has("BetterSocket")) {
      return;
    }
    this.lostSession ??= info;
    this.close(1000, info.reason);
  }

  private async removeSession(info: LostSession) {
    try {
      await this.messages.archive.close();
    } catch (error) {
      this.reportError(error);
    }
    try {
      if (!this.auth.remove) {
        await this.auth.close?.();
        throw new Error(
          "The session is over, but its auth store has no `remove()` to delete it",
        );
      }
      await this.auth.remove();
      this.logger?.log("[SESSION] removed", info);
      this.emit("session-removed", info);
    } catch (error) {
      this.reportError(error);
    }
  }

  private clearReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
  }

  /** nobody paired in time, or it failed; with `BetterReconnect` there are new QRs */
  abandonPairing(code: number, reason: string) {
    if (this.config.features.has("BetterReconnect")) {
      this.drop(code, reason);
    } else {
      this.close(code, reason);
    }
  }

  /** called once logged in */
  onReady() {
    this.finishCleaning();
    if (!this.config.features.has("BetterSocket")) {
      return;
    }
    clearTimeout(this.cleanTimer);
    this.cleanTimer = setTimeout(
      () => this.cleanWhenIdle(),
      this.config.cleanSocketMs,
    );
  }

  private cleanWhenIdle() {
    const isIdle =
      !this.sendsRunning &&
      !this.pendingQueries.size &&
      this.messages.isIdle &&
      this.notifications.isIdle &&
      this.appState.syncer.isIdle &&
      this.offline.isIdle;
    if (!isIdle) {
      this.cleanTimer = setTimeout(() => this.cleanWhenIdle(), CLEAN_RETRY_MS);
      return;
    }
    this.logger?.log("[CLEAN] starting over");
    const { promise, resolve } = Promise.withResolvers<void>();
    this.cleaning = { done: promise, finish: resolve, isClosing: true };
    this.drop(1000, CLEAN_REASON);
  }

  private finishCleaning() {
    const { cleaning } = this;
    this.cleaning = undefined;
    cleaning?.finish();
  }

  /** frees what can be read again from the store */
  private releaseCaches() {
    this.lidMapping.release();
    this.groups.release();
    this.devices.release();
    this.auth.clearCache?.();
  }

  async end() {
    this.stopReconnecting();
    if (this.connectionState !== "idle" && this.connectionState !== "closed") {
      const closed = new Promise<void>((resolve) => {
        this.once("close", () => resolve());
      });
      this.close();
      await closed;
    }
    if (this.removal) {
      await this.removal;
      return;
    }
    await this.messages.archive.close();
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
    if (!ws) {
      return;
    }
    if (ws.readyState <= WebSocket.OPEN) {
      ws.close(code, reason);
    }
    this.closeTimer ??= setTimeout(() => {
      if (this.ws !== ws) {
        return;
      }
      ws.terminate();
      this.onClosed(code ?? 1006, reason ?? "");
    }, CLOSE_TIMEOUT_MS);
  }

  private onClosed(code: number, reason: string) {
    if (this.connectionState === "closed") {
      return;
    }
    clearTimeout(this.closeTimer);
    this.closeTimer = undefined;
    clearTimeout(this.stableTimer);
    clearTimeout(this.cleanTimer);
    this.pairing.stop();
    this.keepAlive.stop();
    this.offline.stop();
    this.lidLookup.stop();
    this.appState.syncer.stop();
    this.devices.disconnect();
    this.groups.disconnect();
    this.messages.receipts.forgetPrivacy();
    this.mediaConn.reset();
    this.ws = null;
    this.noise = null;
    this.wire = null;
    this.pendingQueries.failAll(new Error(`Connection closed (${code})`));

    const willReconnect = this.config.reconnect && this.shouldReconnect;
    const isCleaning = willReconnect && this.cleaning?.isClosing;
    if (isCleaning && this.cleaning) {
      this.cleaning.isClosing = false;
      this.releaseCaches();
    } else {
      // also if a restart couldn't connect: what waits for it fails as usual
      this.finishCleaning();
    }
    if (this.lostSession) {
      this.removal = this.removeSession(this.lostSession);
    }
    this.setState("closed");
    try {
      this.emit("close", { code, reason, willReconnect });
    } catch (error) {
      // a listener that fails must not leave us disconnected
      this.reportError(error);
    }
    if (willReconnect && this.shouldReconnect && this.state === "closed") {
      this.scheduleReconnect(isCleaning ? 0 : this.backoff.next());
    }
  }

  private scheduleReconnect(delay: number) {
    this.logger?.log("[RECONNECT] in", delay, "ms");
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect().catch((error: unknown) =>
        this.logger?.warn("[RECONNECT]", toError(error).message),
      );
    }, delay);
  }

  private setState(state: State) {
    if (this.connectionState === state) {
      return;
    }
    this.connectionState = state;
    this.emit("state", state);
  }

  private buildClientHello(routingInfo?: Uint8Array) {
    const { creds } = this.auth;
    this.noise = new NoiseHandshake(
      creds.noiseKey,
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
        this.logger?.debugLog("[RECV]", node);
        this.offline.note(node);
        this.emit("node", node);
        if (this.pendingQueries.settle(node)) {
          continue;
        }
        if (!this.nodes.dispatch(node)) {
          this.logger?.debugLog("[UNHANDLED]", node.tag, node.attrs);
        }
      }
      return;
    }

    this.frames.push(chunk);
    const serverHello = this.frames.next();
    if (!serverHello || !this.noise || !this.ws) {
      return;
    }

    const clientFinish =
      this.noise.readServerHelloAndBuildClientFinish(serverHello);
    this.ws.send(encodeFrame(clientFinish));
    this.wire = this.noise.finishSocket();
    this.noise = null;
    this.setState("open");
    this.shouldReconnect = true;
    this.stableTimer = setTimeout(() => this.backoff.reset(), STABLE_AFTER_MS);
    this.keepAlive.start();
    this.emit("open");

    const rest = this.frames.rest();
    if (rest.length) {
      this.onData(rest);
    }
  }

  private createLogger() {
    const { features, logger, logLevel } = this.config;
    const isDebug = features.has("DebugLogger");
    if (!isDebug && !logger && !logLevel) {
      return null;
    }
    return new Logger(logLevel ?? (isDebug ? "debug" : "info"), logger);
  }

  private createLidMapping() {
    return new LidMapping(this.auth.keys, {
      onConflict: (pn, source) => {
        this.logger?.warn("[LID-MAPPING] conflict for", pn, "from", source);
        this.lidLookup.schedule(pn);
      },
      onIdentityChange: (pn, oldLid, newLid) => {
        this.logger?.warn("[LID-MAPPING]", pn, "moved", oldLid, "->", newLid);
        this.devices
          .invalidate([pn, oldLid, newLid])
          .catch((error: unknown) => this.reportError(error));
        this.sending.keyHolders
          .replaceFor([pn, oldLid])
          .catch((error: unknown) => this.reportError(error));
      },
      onUpdate: (updates) => {
        // a bit tricky to show the source
        const source = updates[0]?.source ?? "nowhere";
        this.logger?.log(
          "[LID-MAPPING] learned",
          updates.length,
          `pairs from ${source}`,
        );
        try {
          this.emit("lid-mapping", updates);
        } catch (error) {
          this.reportError(error);
        }
      },
      onError: (source, error) =>
        this.logger?.warn("[LID-MAPPING] not stored", source, error.message),
    });
  }

  private ping() {
    this.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "w:p" },
      content: [{ tag: "ping", attrs: {} }],
    }).catch((error: unknown) =>
      this.logger?.warn("[KEEPALIVE]", toError(error).message),
    );
  }
}
