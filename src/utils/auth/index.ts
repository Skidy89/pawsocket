import type { ResolvedConfig } from "../../config";
import { withCachedKeys } from "./cached-keys";
import type { AuthState } from "./login";
import { makeMemoryAuthState } from "./memory";
import { makeSqliteAuthState } from "./sqlite";

export * from "./login";
export { makeMemoryAuthState } from "./memory";
export { makeSqliteAuthState } from "./sqlite";
export { withCachedKeys } from "./cached-keys";

/** builds the auth store the config asks for, with its features applied */
export const resolveAuthState = (config: ResolvedConfig): AuthState => {
  const base =
    config.auth ??
    (config.authType === "sqlite"
      ? makeSqliteAuthState(config.authPath)
      : makeMemoryAuthState());

  if (!config.features.has("CachedKeys")) return base;
  return { ...base, keys: withCachedKeys(base.keys, config.keyCacheSize) };
};
