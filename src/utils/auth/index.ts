import type { ResolvedConfig } from "../../config";
import { withBatchedWrites } from "./batched-writes";
import { withCachedKeys } from "./cached-keys";
import type { AuthState } from "./login";
import { makeMemoryAuthState } from "./memory";
import { makeSqliteAuthState } from "./sqlite";

export * from "./codec";
export * from "./login";
export { makeMemoryAuthState } from "./memory";
export { makeSqliteAuthState } from "./sqlite";
export { withBatchedWrites } from "./batched-writes";
export { withCachedKeys } from "./cached-keys";

/** builds the auth store the config asks for, with its features applied */
export const resolveAuthState = (config: ResolvedConfig): AuthState => {
  const store =
    config.auth ??
    (config.authType === "sqlite"
      ? makeSqliteAuthState(config.authPath)
      : config.authType === "memory"
        ? makeMemoryAuthState()
        : typeof config.customAuth === "function"
          ? config.customAuth(config.authPath)
          : makeMemoryAuthState());
  const base = config.features.has("BatchedWrites")
    ? withBatchedWrites(store)
    : store;

  if (!config.features.has("CachedKeys")) {
    return base;
  }
  const keys = withCachedKeys(base.keys, config.keyCacheSize);
  return {
    creds: base.creds,
    keys,
    clearCache: () => keys.clear(),
    saveCreds: async () => base.saveCreds(),
    close: async () => base.close?.(),
  };
};
