import type { DecryptBatchIn, DecryptBatchOut } from "@skidy89/signal-protocol";
import { asBuffer, toError } from "../../utils";
import type { DeviceAddress } from "./address";
import { DecryptError, RetryReason, toDecryptError } from "./errors";
import type { RecordUpdate, SignalRecords } from "./records";

/** a {@link DecryptError} is the message's fault; any other error, such as a failed store, is ours */
export type BatchResult =
  | { plaintext: Buffer; error?: undefined }
  | { plaintext?: undefined; error: Error };

export interface Ciphertext {
  /** names the message's kind and origin in errors; the same for all that share a record */
  context: string;
  ciphertext: Uint8Array;
}

type NativeDecrypt = (records: DecryptBatchIn[]) => Promise<DecryptBatchOut[]>;

/** Decrypts messages of one record in order; a bad one doesn't stop the rest. */
export const decryptWithRecord = async (
  native: NativeDecrypt,
  record: Buffer | null,
  messages: readonly Ciphertext[],
): Promise<RecordUpdate<BatchResult[]>> => {
  const failAll = (toFailure: (context: string) => Error) => ({
    record: undefined,
    result: messages.map(({ context }) => ({ error: toFailure(context) })),
  });
  if (!record) {
    return failAll(
      (context) =>
        new DecryptError(`${context}: no session`, RetryReason.NoSession),
    );
  }
  try {
    const msgs = messages.map(({ ciphertext }) => asBuffer(ciphertext));
    const [batch] = await native([{ record, msgs }]);
    const newRecord = batch?.newRecord;
    return {
      record: newRecord,
      result: messages.map(({ context }, index) => {
        const { plaintext, error } = batch?.results[index] ?? {};
        // without the new record the ratchet would stay behind
        return plaintext && newRecord
          ? { plaintext }
          : { error: toDecryptError(error ?? "no result", context) };
      }),
    };
  } catch (error) {
    const text = toError(error).message;
    return failAll((context) => toDecryptError(text, context));
  }
};

/** one message with its own record update: throws instead of returning the error */
export const decryptSingle = async (
  native: NativeDecrypt,
  record: Buffer | null,
  message: Ciphertext,
): Promise<RecordUpdate<Buffer>> => {
  const update = await decryptWithRecord(native, record, [message]);
  const [decrypted] = update.result;
  if (!decrypted?.plaintext) {
    throw decrypted?.error ?? toDecryptError("no result", message.context);
  }
  return { record: update.record, result: decrypted.plaintext };
};

interface RecordBatch<M> {
  address: DeviceAddress;
  messages: { index: number; message: M }[];
}

/** a number and its LID are the same device, so they end up in the same batch */
const groupByRecord = async <M extends Ciphertext>(
  messages: readonly M[],
  resolve: (message: M) => Promise<DeviceAddress>,
  results: Map<number, BatchResult>,
): Promise<RecordBatch<M>[]> => {
  const byContext = new Map(
    messages.map((message) => [message.context, message]),
  );
  const addresses = new Map<string, DeviceAddress | Error>();
  await Promise.all(
    [...byContext].map(async ([context, message]) => {
      try {
        addresses.set(context, await resolve(message));
      } catch (error) {
        addresses.set(context, toError(error));
      }
    }),
  );
  const batches = new Map<string, RecordBatch<M>>();
  for (const [index, message] of messages.entries()) {
    const address = addresses.get(message.context);
    if (!address || address instanceof Error) {
      if (address) {
        results.set(index, { error: address });
      }
      continue;
    }
    const batch = batches.get(address.current) ?? { address, messages: [] };
    batch.messages.push({ index, message });
    batches.set(address.current, batch);
  }
  return [...batches.values()];
};

/**
 * Decrypts a burst: one native call and one store write per record, with the
 * records in parallel. Messages that share a record must be in arrival order.
 * Results are in the order of `messages`; it never rejects, because the other
 * messages can't be decrypted a second time.
 */
export const decryptBatch = async <M extends Ciphertext>(
  records: SignalRecords,
  native: NativeDecrypt,
  messages: readonly M[],
  resolve: (message: M) => Promise<DeviceAddress>,
): Promise<BatchResult[]> => {
  const results = new Map<number, BatchResult>();
  const batches = await groupByRecord(messages, resolve, results);
  await Promise.all(
    batches.map(async ({ address, messages: own }) => {
      try {
        const decrypted = await records.update(address, async (record) =>
          decryptWithRecord(
            native,
            record,
            own.map(({ message }) => message),
          ),
        );
        for (const [position, result] of decrypted.entries()) {
          const item = own.at(position);
          if (item) {
            results.set(item.index, result);
          }
        }
      } catch (error) {
        for (const { index } of own) {
          results.set(index, { error: toError(error) });
        }
      }
    }),
  );
  return messages.map(
    ({ context }, index) =>
      results.get(index) ?? { error: toDecryptError("no result", context) },
  );
};
