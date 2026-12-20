/**
 * Why a ciphertext couldn't be decrypted. The numbers are the ones WhatsApp
 * puts in a retry receipt's `error`, so the sender knows what to send again.
 */
export enum RetryReason {
  NoSession = 1,
  InvalidKeyId = 3,
  InvalidMessage = 4,
  InvalidSignature = 5,
  FutureMessage = 6,
}

export class DecryptError extends Error {
  constructor(
    message: string,
    /** undefined when the cause is unknown; the message can still be asked for again */
    readonly reason: RetryReason | undefined,
    /** we already decrypted this one: the server is delivering it twice */
    readonly isDuplicate = false,
  ) {
    super(message);
    this.name = "DecryptError";
  }
}

/** the server has no keys for a companion device because its user unlinked it */
export class DeletedDeviceError extends Error {
  constructor(jid: string) {
    super(`${jid} was unlinked`);
    this.name = "DeletedDeviceError";
  }
}

/** names the cause of an error thrown by `@skidy89/signal-protocol` */
export const toDecryptError = (text: string, context: string) => {
  const message = `${context}: ${text}`;
  if (
    text.includes("already or never filled") ||
    text.includes("old counter")
  ) {
    return new DecryptError(message, undefined, true);
  }
  if (
    text.includes("No session") ||
    text.includes("No matching sessions") ||
    text.includes("No open session")
  ) {
    return new DecryptError(message, RetryReason.NoSession);
  }
  if (text.includes("Invalid PreKey ID")) {
    return new DecryptError(message, RetryReason.InvalidKeyId);
  }
  if (text.includes("Invalid signature")) {
    return new DecryptError(message, RetryReason.InvalidSignature);
  }
  if (text.includes("into the future")) {
    return new DecryptError(message, RetryReason.FutureMessage);
  }
  if (text.includes("too short") || text.includes("Malformed")) {
    return new DecryptError(message, RetryReason.InvalidMessage);
  }
  return new DecryptError(message, undefined);
};
