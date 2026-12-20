/** the data of a collection can't be right; only starting it over may help */
export class AppStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppStateError";
  }
}

/** something was encrypted with keys that our other devices haven't shared yet */
export class MissingAppStateKeyError extends Error {
  constructor(
    readonly collection: string,
    /** as hex */
    readonly keyIds: readonly string[],
  ) {
    super(`Missing app state keys for ${collection}: ${keyIds.join(", ")}`);
    this.name = "MissingAppStateKeyError";
  }
}

/** the server didn't take a collection */
export class AppStateServerError extends Error {
  readonly isFatal: boolean;

  constructor(
    readonly collection: string,
    readonly code: number,
    text: string | undefined,
  ) {
    super(
      `App state sync of ${collection} failed: ${code}${text ? ` ${text}` : ""}`,
    );
    this.name = "AppStateServerError";
    this.isFatal = code === 400 || code === 404;
  }
}
