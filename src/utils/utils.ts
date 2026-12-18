import crypto from "crypto";

export const TimeMs = {
  Minute: 60 * 1000,
  Hour: 60 * 60 * 1000,
  Day: 24 * 60 * 60 * 1000,
  Week: 7 * 24 * 60 * 60 * 1000,
};

export class MessageTagGenerator {
  private epoch = 1;
  private prefix: string;
  constructor() {
    this.prefix = this.generateTagPrefix();
  }
  private generateTagPrefix() {
    const bytes = crypto.randomBytes(4);
    return `${bytes.readUInt16BE()}.${bytes.readUInt16BE(2)}-`;
  }
  public generateMessageTag() {
    return `${this.prefix}${this.epoch++}`;
  }
  public generateUnifiedSessionId(serverTime: number) {
    const offsetMs = 3 * TimeMs.Day;
    const now = Date.now() + serverTime;
    const id = (now + offsetMs) % TimeMs.Week;
    return id.toString();
  }
}

/** JavaScript can throw anything; this makes sure callers always get an Error */
export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export const unixTimestampSeconds = (date = new Date()) =>
  Math.floor(date.getTime() / 1000);

/** `value` as an unsigned big-endian integer of `bytes` bytes */
export const encodeBigEndian = (value: number, bytes = 4) => {
  const buf = Buffer.alloc(bytes);
  buf.writeUIntBE(value, 0, bytes);
  return buf;
};

/** removes the padding WhatsApp adds before encrypting: 1–16 bytes, each holding the pad length */
export const unpadRandomMax16 = (data: Uint8Array) => {
  const padLength = data[data.length - 1];
  if (!padLength || padLength > data.length) {
    throw new Error(`Invalid message padding (${padLength ?? "empty"})`);
  }
  return data.subarray(0, data.length - padLength);
};

export class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.catch(() => {});
    this.tails.set(key, tail);
    tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }
}
