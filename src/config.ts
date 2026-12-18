import type { AuthState } from "./utils/auth";
import { WALatestVersion } from "./WAVersion";

/**
 * Optional behaviours you can switch on by name.
 *
 * - `CachedKeys`: keeps recently used signal keys in memory (LRU) in front of
 *   the auth store, so hot keys don't hit disk on every read.
 * - `DebugLogger`: logs debug information to the console.
 */
export type Feature = "CachedKeys" | "DebugLogger" | "OptimalCache";

/** Where the credentials and signal keys are kept. */
export type AuthType = "memory" | "sqlite";

/** `[os, browser, browserVersion]`, as shown in "Linked devices" on the phone. */
export type Browser = [os: string, browser: string, version: string];

/** WhatsApp Web version `[primary, secondary, tertiary]`. */
export type WAVersion = [number, number, number];

export interface SocketConfig {
  /**
   * Where to keep the session.
   * - `"memory"` (default): lost when the process exits.
   * - `"sqlite"`: kept in the file at `authPath`.
   */
  authType?: AuthType;
  /** SQLite file used when `authType` is `"sqlite"`. Default `"./pawsocket.db"`. */
  authPath?: string;
  /** Bring your own store. When given, `authType` and `authPath` are ignored. */
  auth?: AuthState;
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
  /** How long `query()` waits for the server's reply. Default 60000. */
  queryTimeoutMs?: number;
}

export interface ResolvedConfig {
  authType: AuthType;
  authPath: string;
  auth?: AuthState;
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
  queryTimeoutMs: number;
}

export const DEFAULT_CONFIG = {
  authType: "memory",
  authPath: "./pawsocket.db",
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
  queryTimeoutMs: 60_000,
} satisfies Omit<ResolvedConfig, "features" | "auth"> & { features: Feature[] };

const AUTH_TYPES: readonly AuthType[] = ["memory", "sqlite"];
const FEATURES: readonly Feature[] = ["CachedKeys", "DebugLogger"];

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

  const waWebSocketUrls = [
    config.waWebSocketUrl ?? DEFAULT_CONFIG.waWebSocketUrls,
  ].flat();
  if (!waWebSocketUrls.length) throw new Error("No WebSocket URL given");
  for (const url of waWebSocketUrls) {
    if (new URL(url).protocol !== "wss:") {
      throw new Error("Invalid WebSocket URL protocol. Expected 'wss:'");
    }
  }

  return {
    authType,
    authPath: config.authPath ?? DEFAULT_CONFIG.authPath,
    auth: config.auth,
    features: new Set(features),
    keyCacheSize: config.keyCacheSize ?? DEFAULT_CONFIG.keyCacheSize,
    browser: config.browser ?? (DEFAULT_CONFIG.browser as Browser),
    version: config.version ?? (DEFAULT_CONFIG.version as WAVersion),
    waWebSocketUrls,
    connectTimeoutMs:
      config.connectTimeoutMs ?? DEFAULT_CONFIG.connectTimeoutMs,
    qrFirstTimeoutMs:
      config.qrFirstTimeoutMs ?? DEFAULT_CONFIG.qrFirstTimeoutMs,
    qrTimeoutMs: config.qrTimeoutMs ?? DEFAULT_CONFIG.qrTimeoutMs,
    keepAliveMs: config.keepAliveMs ?? DEFAULT_CONFIG.keepAliveMs,
    deadSocketMs: config.deadSocketMs ?? DEFAULT_CONFIG.deadSocketMs,
    reconnect: config.reconnect ?? DEFAULT_CONFIG.reconnect,
    queryTimeoutMs: config.queryTimeoutMs ?? DEFAULT_CONFIG.queryTimeoutMs,
  };
};
