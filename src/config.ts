import path from "node:path";
import type { Message_HistorySyncType } from "../WAProto";
import { LOG_LEVELS, type LogLevel, type LogSink } from "./logger";
import type { AuthState } from "./utils/auth";
import type { MessageStore } from "./utils/messages";
import { WALatestVersion } from "./WAVersion";

/**
 * Optional behaviours you can switch on by name.
 *
 * - `CachedKeys`: keeps recently used signal keys in memory (LRU) in front of
 *   the auth store, so hot keys don't hit disk on every read.
 * - `DebugLogger`: logs debug information to the console.
 * - `OptimalCache`: remembers each user's devices until the server says they
 *   changed, instead of asking for them with every message.
 * - `SaveMessages`: keeps messages in a store.
 * - `BatchedWrites`: stores keys and messages that come at the same time in
 *   one write. Each still waits until it is stored. Best with a store on disk
 *   or over the network.
 * - `EagerOffline`: asks for the next batch of messages we missed as soon as
 *   the last one is complete, instead of waiting for half a second of silence.
 * - `BetterReconnect`: no need to call `connect()` again, only to listen to
 *   events. On top of `reconnect`, it keeps trying when the first connection
 *   fails, gets new QRs when they run out, and never waits over a minute. It
 *   stops when the server refuses us, e.g. once logged out: `close` then has
 *   `willReconnect: false`.
 * - `BetterSocket`: every `cleanSocketMs`, at a moment with nothing going on,
 *   empties the caches in memory and connects again. Messages sent meanwhile
 *   wait for it.
 *
 * `BetterReconnect` and `BetterSocket` together also delete the session when
 * the server ends it for good: logged out, locked or banned
 */
export type Feature =
  | "BatchedWrites"
  | "BetterReconnect"
  | "CachedKeys"
  | "BetterSocket"
  | "DebugLogger"
  | "EagerOffline"
  | "OptimalCache"
  | "SaveMessages";

/** Where the credentials and signal keys are kept. */
export type AuthType = "memory" | "sqlite";

/** `[os, browser, browserVersion]`, as shown in "Linked devices" on the phone. */
export type Browser = [os: string, browser: string, version: string];

/** WhatsApp Web version `[primary, secondary, tertiary]`. */
export type WAVersion = [number, number, number];

export interface HistoryChunk {
  syncType: Message_HistorySyncType | undefined;
  chunkOrder: number | undefined;
  progress: number | undefined;
}

export type ShouldSyncHistory = (chunk: HistoryChunk) => boolean;

export type ShouldIgnoreJid = (
  jid: string,
  alternate: string | undefined,
) => boolean;

export interface SocketConfig {
  /**
   * Names this session, so that several can run side by side. It becomes part
   * of the file names: with `"shop"`, `./pawsocket.db` is `./pawsocket.shop.db`.
   * Letters, digits, `_` and `-`.
   */
  id?: string;
  /**
   * Where to keep the session.
   * - `"memory"` (default): lost when the process exits.
   * - `"sqlite"`: kept in the file at `authPath`.
   * - `"custom"`: your own implementation, see {@link makeSqliteAuthState}, failing will result into login on memory
   */
  authType?: AuthType;
  /** SQLite file used when `authType` is `"sqlite"`. Default `"./pawsocket.db"`. */
  authPath?: string;
  /** Bring your own store. When given, `authType` and `authPath` are ignored. */
  auth?: AuthState;
  messagesPath?: string;
  messageStore?: MessageStore;
  maxMemoryMessages?: number;
  /** Optional features, e.g. `["CachedKeys"]`. */
  features?: Feature[];
  /** Most keys the `CachedKeys` feature holds before evicting the oldest. Default 1000. */
  keyCacheSize?: number;
  /** Default `["Mac OS", "Chrome", "14.4.1"]`. */
  browser?: Browser;
  /** WhatsApp Web version sent in the client payload. */
  version?: WAVersion;
  /**
   * One URL or several; all are opened at once and the first to connect is
   * used. Default: `wss://web.whatsapp.com/ws/chat` on ports 443 and 5222.
   */
  waWebSocketUrl?: string | string[];
  /** Give up if the Noise handshake hasn't finished in this many ms. Default 30000. */
  connectTimeoutMs?: number;
  /** How long the first QR is shown. Default 60000. */
  qrFirstTimeoutMs?: number;
  /** How long each later QR is shown. Default 20000. */
  qrTimeoutMs?: number;
  /** Ping after a random 1–2 times this long with nothing received. Default 15000. */
  keepAliveMs?: number;
  /** Close the socket if a query is sent and nothing at all arrives for this long. Default 20000. */
  deadSocketMs?: number;
  /**
   * Reconnect, with growing delays, when an open connection drops. Not after
   * `close()`, `end()`, or when the server logs us out. Default true.
   */
  reconnect?: boolean;
  /** How often the `BetterSocket` feature starts over. Default 30 minutes. */
  cleanSocketMs?: number;
  /** How long `query()` waits for the server's reply. Default 60000. */
  queryTimeoutMs?: number;
  /** what type of sync to use. default is "partial". */
  defaultSyncType?: "full" | "partial";
  proxy?: string;
  logger?: LogSink;
  logLevel?: LogLevel;
  shouldSyncHistory?: ShouldSyncHistory;
  shouldIgnoreJid?: ShouldIgnoreJid;
  browserDisplay?: string;
}

export interface ResolvedConfig {
  id?: string;
  authType: AuthType;
  authPath: string;
  auth?: AuthState;
  messagesPath: string;
  messageStore?: MessageStore;
  maxMemoryMessages: number;
  features: ReadonlySet<Feature>;
  keyCacheSize: number;
  browser: Browser;
  version: WAVersion;
  waWebSocketUrls: readonly string[];
  connectTimeoutMs: number;
  qrFirstTimeoutMs: number;
  qrTimeoutMs: number;
  keepAliveMs: number;
  deadSocketMs: number;
  reconnect: boolean;
  cleanSocketMs: number;
  queryTimeoutMs: number;
  defaultSyncType: "full" | "partial";
  proxy?: string;
  logger?: LogSink;
  logLevel?: LogLevel;
  shouldSyncHistory?: ShouldSyncHistory;
  shouldIgnoreJid?: ShouldIgnoreJid;
  browserDisplay?: string;
}

export const DEFAULT_CONFIG = {
  authType: "memory",
  authPath: "./pawsocket.db",
  messagesPath: "./pawsocket-messages.db",
  maxMemoryMessages: 10_000,
  features: [] as Feature[],
  keyCacheSize: 1000,
  browser: ["Mac OS", "Chrome", "14.4.1"],
  version: WALatestVersion,
  waWebSocketUrls: [
    "wss://web.whatsapp.com/ws/chat",
    "wss://web.whatsapp.com:5222/ws/chat",
  ],
  connectTimeoutMs: 30_000,
  qrFirstTimeoutMs: 60_000,
  qrTimeoutMs: 20_000,
  keepAliveMs: 15_000,
  deadSocketMs: 20_000,
  reconnect: true,
  cleanSocketMs: 30 * 60_000,
  queryTimeoutMs: 60_000,
  defaultSyncType: "partial",
} satisfies Omit<ResolvedConfig, "features" | "auth"> & { features: Feature[] };

const AUTH_TYPES: readonly AuthType[] = ["memory", "sqlite"];
const FEATURES: readonly Feature[] = [
  "CachedKeys",
  "DebugLogger",
  "SaveMessages",
  "OptimalCache",
  "BatchedWrites",
  "EagerOffline",
  "BetterReconnect",
  "BetterSocket",
];

const MAX_TIMER_MS = 2 ** 30;

const timerMs = (name: string, value: number) => {
  if (!(value > 0 && value <= MAX_TIMER_MS)) {
    throw new Error(
      `Invalid ${name}: ${value}. Use a number of ms from 1 to ${MAX_TIMER_MS}`,
    );
  }
  return value;
};

const atLeast = (name: string, value: number, min: number) => {
  if (!(Number.isInteger(value) && value >= min)) {
    throw new Error(`Invalid ${name}: ${value}. Use an integer from ${min} up`);
  }
  return value;
};

const sessionId = (id: string | undefined) => {
  if (id !== undefined && !/^[\w-]{1,64}$/.test(id)) {
    throw new Error(
      `Invalid id "${id}". Use up to 64 letters, digits, "_" and "-"`,
    );
  }
  return id;
};

/** an id can't have a dot, so no two ids or files end up with the same name */
const pathFor = (file: string, id: string | undefined) => {
  if (id === undefined || file === ":memory:") {
    return file;
  }
  const { dir, name, ext } = path.parse(file);
  return path.join(dir, `${name}.${id}${ext}`);
};

const callback = <T>(name: string, value: T): T => {
  if (value !== undefined && typeof value !== "function") {
    throw new Error(`Invalid ${name}: use a function`);
  }
  return value;
};

const proxyUrl = (proxy: string | undefined) => {
  if (!proxy) {
    return undefined;
  }
  const protocol = URL.parse(proxy)?.protocol;
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error("Invalid proxy. Use an http:// or https:// URL");
  }
  return proxy;
};

const levelOf = (level: LogLevel | undefined) => {
  if (level !== undefined && !LOG_LEVELS.includes(level)) {
    throw new Error(
      `Unknown logLevel "${level}". Use one of: ${LOG_LEVELS.join(", ")}`,
    );
  }
  return level;
};

export const resolveConfig = (config: SocketConfig = {}): ResolvedConfig => {
  const authType = config.authType ?? DEFAULT_CONFIG.authType;
  if (!AUTH_TYPES.includes(authType)) {
    throw new Error(
      `Unknown authType "${authType}". Use one of: ${AUTH_TYPES.join(", ")}`,
    );
  }

  const features = config.features ?? DEFAULT_CONFIG.features;
  for (const feature of features) {
    if (!FEATURES.includes(feature)) {
      throw new Error(
        `Unknown feature "${feature}". Available: ${FEATURES.join(", ")}`,
      );
    }
  }

  const reconnect = config.reconnect ?? DEFAULT_CONFIG.reconnect;
  for (const feature of ["BetterReconnect", "BetterSocket"] as const) {
    if (!reconnect && features.includes(feature)) {
      throw new Error(`The feature "${feature}" needs \`reconnect\``);
    }
  }
  const id = sessionId(config.id);

  const waWebSocketUrls = [
    config.waWebSocketUrl ?? DEFAULT_CONFIG.waWebSocketUrls,
  ].flat();
  if (!waWebSocketUrls.length) {
    throw new Error("No WebSocket URL given");
  }
  for (const url of waWebSocketUrls) {
    if (new URL(url).protocol !== "wss:") {
      throw new Error("Invalid WebSocket URL protocol. Expected 'wss:'");
    }
  }

  return {
    id,
    authType,
    authPath: pathFor(config.authPath ?? DEFAULT_CONFIG.authPath, id),
    auth: config.auth,
    messagesPath: pathFor(
      config.messagesPath ?? DEFAULT_CONFIG.messagesPath,
      id,
    ),
    messageStore: config.messageStore,
    maxMemoryMessages:
      config.maxMemoryMessages === Infinity
        ? Infinity
        : atLeast(
            "maxMemoryMessages",
            config.maxMemoryMessages ?? DEFAULT_CONFIG.maxMemoryMessages,
            0,
          ),
    features: new Set(features),
    keyCacheSize: atLeast(
      "keyCacheSize",
      config.keyCacheSize ?? DEFAULT_CONFIG.keyCacheSize,
      1,
    ),
    browser: config.browser ?? DEFAULT_CONFIG.browser,
    browserDisplay: config.browserDisplay,
    version: config.version ?? DEFAULT_CONFIG.version,
    waWebSocketUrls,
    connectTimeoutMs: timerMs(
      "connectTimeoutMs",
      config.connectTimeoutMs ?? DEFAULT_CONFIG.connectTimeoutMs,
    ),
    qrFirstTimeoutMs: timerMs(
      "qrFirstTimeoutMs",
      config.qrFirstTimeoutMs ?? DEFAULT_CONFIG.qrFirstTimeoutMs,
    ),
    qrTimeoutMs: timerMs(
      "qrTimeoutMs",
      config.qrTimeoutMs ?? DEFAULT_CONFIG.qrTimeoutMs,
    ),
    keepAliveMs: timerMs(
      "keepAliveMs",
      config.keepAliveMs ?? DEFAULT_CONFIG.keepAliveMs,
    ),
    deadSocketMs: timerMs(
      "deadSocketMs",
      config.deadSocketMs ?? DEFAULT_CONFIG.deadSocketMs,
    ),
    reconnect,
    cleanSocketMs: timerMs(
      "cleanSocketMs",
      config.cleanSocketMs ?? DEFAULT_CONFIG.cleanSocketMs,
    ),
    queryTimeoutMs: timerMs(
      "queryTimeoutMs",
      config.queryTimeoutMs ?? DEFAULT_CONFIG.queryTimeoutMs,
    ),
    defaultSyncType: config.defaultSyncType ?? DEFAULT_CONFIG.defaultSyncType,
    proxy: proxyUrl(config.proxy),
    logger: callback("logger", config.logger),
    logLevel: levelOf(config.logLevel),
    shouldSyncHistory: callback("shouldSyncHistory", config.shouldSyncHistory),
    shouldIgnoreJid: callback("shouldIgnoreJid", config.shouldIgnoreJid),
  };
};
