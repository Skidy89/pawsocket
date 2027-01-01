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

const noSession = (messages: readonly Ciphertext[]) => ({
  record: undefined,
  result: messages.map(({ context }) => ({
    error: new DecryptError(`${context}: no session`, RetryReason.NoSession),
  })),
});

/** what the native call gave for one record, as an update of it */
const toUpdate = (
  messages: readonly Ciphertext[],
  batch: DecryptBatchOut | undefined,
): RecordUpdate<BatchResult[]> => {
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
};

/**
 * Decrypts the messages of many records with one native call; each record's
 * messages in order, and a bad one doesn't stop the rest. Updates are in the
 * order of `records`.
 */
export const decryptWithRecords = async (
  native: NativeDecrypt,
  records: readonly (Buffer | null)[],
  messages: readonly (readonly Ciphertext[])[],
): Promise<RecordUpdate<BatchResult[]>[]> => {
  const inputs: DecryptBatchIn[] = [];
  for (const [index, record] of records.entries()) {
    if (record) {
      const msgs = (messages[index] ?? []).map(({ ciphertext }) =>
        asBuffer(ciphertext),
      );
      inputs.push({ record, msgs });
    }
  }
  let outputs: DecryptBatchOut[] = [];
  let failure: string | undefined;
  if (inputs.length) {
    try {
      outputs = await native(inputs);
    } catch (error) {
      failure = toError(error).message;
    }
  }
  let next = 0;
  return records.map((record, index) => {
    const own = messages[index] ?? [];
    if (!record) {
      return noSession(own);
    }
    const output = outputs[next++];
    if (failure !== undefined) {
      return {
        record: undefined,
        result: own.map(({ context }) => ({
          error: toDecryptError(failure ?? "", context),
        })),
      };
    }
    return toUpdate(own, output);
  });
};

/** Decrypts messages of one record in order; a bad one doesn't stop the rest. */
export const decryptWithRecord = async (
  native: NativeDecrypt,
  record: Buffer | null,
  messages: readonly Ciphertext[],
): Promise<RecordUpdate<BatchResult[]>> => {
  const [update] = await decryptWithRecords(native, [record], [messages]);
  return update ?? noSession(messages);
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
 * Decrypts a burst: one store read, one native call and one store write for
 * all its records. Messages that share a record must be in arrival order.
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
  if (batches.length) {
    try {
      const decrypted = await records.updateMany(
        batches.map(({ address }) => address),
        async (stored) =>
          decryptWithRecords(
            native,
            stored,
            batches.map(({ messages: own }) =>
              own.map(({ message }) => message),
            ),
          ),
      );
      for (const [position, { messages: own }] of batches.entries()) {
        for (const [index, result] of (decrypted[position] ?? []).entries()) {
          const item = own.at(index);
          if (item) {
            results.set(item.index, result);
          }
        }
      }
    } catch (error) {
      for (const { messages: own } of batches) {
        for (const { index } of own) {
          results.set(index, { error: toError(error) });
        }
      }
    }
  }
  return messages.map(
    ({ context }, index) =>
      results.get(index) ?? { error: toDecryptError("no result", context) },
  );
};
