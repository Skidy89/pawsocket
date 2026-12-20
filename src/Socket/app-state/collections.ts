export const APP_STATE_COLLECTIONS = [
  "critical_block",
  "critical_unblock_low",
  "regular_high",
  "regular_low",
  "regular",
] as const;

export type AppStateCollection = (typeof APP_STATE_COLLECTIONS)[number];

export const isAppStateCollection = (
  name: string | undefined,
): name is AppStateCollection =>
  (APP_STATE_COLLECTIONS as readonly (string | undefined)[]).includes(name);
