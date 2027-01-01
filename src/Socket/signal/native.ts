import {
  groupDecryptBatch,
  groupDecryptBatchAsync,
  sessionDecryptWhisperBatch,
  sessionDecryptWhisperBatchAsync,
  sessionEncryptMany,
  sessionEncryptManyAsync,
  type DecryptBatchIn,
  type DecryptBatchOut,
  type EncryptItemIn,
  type EncryptManyItem,
} from "@skidy89/signal-protocol";

/**
 * Encrypting or decrypting one Signal message takes a few microseconds in
 * Rust, but an async napi call spends about 35 µs handing it to the thread
 * pool and back. Up to this many messages the work runs on the calling thread;
 * more go to the pool, so a big fan-out or backlog doesn't hold the event loop.
 */
export const SYNC_MAX_MESSAGES = 64;

const messageCount = (entries: readonly DecryptBatchIn[]) => {
  let count = 0;
  for (const { msgs } of entries) {
    count += msgs.length;
  }
  return count;
};

export const encryptSessions = async (
  items: EncryptItemIn[],
  ourIdentityPub: Buffer,
  ourRegistrationId: number,
): Promise<EncryptManyItem[]> =>
  items.length <= SYNC_MAX_MESSAGES
    ? sessionEncryptMany(items, ourIdentityPub, ourRegistrationId)
    : sessionEncryptManyAsync(items, ourIdentityPub, ourRegistrationId);

export const decryptWhisper = async (
  entries: DecryptBatchIn[],
  ourIdentityPub: Buffer,
): Promise<DecryptBatchOut[]> =>
  messageCount(entries) <= SYNC_MAX_MESSAGES
    ? sessionDecryptWhisperBatch(entries, ourIdentityPub)
    : sessionDecryptWhisperBatchAsync(entries, ourIdentityPub);

export const decryptGroup = async (
  entries: DecryptBatchIn[],
): Promise<DecryptBatchOut[]> =>
  messageCount(entries) <= SYNC_MAX_MESSAGES
    ? groupDecryptBatch(entries)
    : groupDecryptBatchAsync(entries);
