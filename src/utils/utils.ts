import { randomBytes } from "node:crypto";
import type Long from "long";
import { proto } from "../defaults";

export const TimeMs = {
  Minute: 60 * 1000,
  Hour: 60 * 60 * 1000,
  Day: 24 * 60 * 60 * 1000,
  Week: 7 * 24 * 60 * 60 * 1000,
};

export class MessageTagGenerator {
  private epoch = 1;
  private readonly prefix: string;
  constructor() {
    this.prefix = this.generateTagPrefix();
  }
  private generateTagPrefix() {
    const bytes = randomBytes(4);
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
  public generateMessageId() {
    return "3EB0" + randomBytes(18).toString("hex").toUpperCase();
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** JavaScript can throw anything; this makes sure callers always get an Error */
export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export const unixTimestampSeconds = (date = new Date()) =>
  Math.floor(date.getTime() / 1000);

export const longToNumber = (value: Long | undefined) => value?.toNumber() ?? 0;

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

export const padRandomMax16 = (data: Uint8Array) => {
  const padLength = 1 + Math.floor(Math.random() * 16);
  const padded = new Uint8Array(data.length + padLength);
  padded.set(data, 0);
  padded.fill(padLength, data.length);
  return padded;
};

export const encodeWAMessage = (message: proto.Message) =>
  padRandomMax16(proto.Message.encode(message).finish());

const UNLOCKED = Promise.resolve();

/** Runs the tasks of a key one after the other, in the order they were added. */
export class KeyedMutex {
  /** by key, when its last task is done; these never reject */
  private readonly tails = new Map<string, Promise<void>>();

  get isIdle() {
    return this.tails.size === 0;
  }

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(key) ?? UNLOCKED).then(task);
    const release = () => {
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    };
    const tail: Promise<void> = result.then(release, release);
    this.tails.set(key, tail);
    return result;
  }

  /**
   * Holds several keys at once. They are all queued for in the same step, so
   * tasks with keys in common can't end up waiting for each other.
   */
  async runAll<T>(keys: readonly string[], task: () => Promise<T>): Promise<T> {
    const held: Promise<void>[] = [];
    for (const key of keys) {
      const tail = this.tails.get(key);
      if (tail) {
        held.push(tail);
      }
    }
    const ready: Promise<unknown> = held.length ? Promise.all(held) : UNLOCKED;
    const result = ready.then(task);
    const release = () => {
      for (const key of keys) {
        if (this.tails.get(key) === tail) {
          this.tails.delete(key);
        }
      }
    };
    const tail: Promise<void> = result.then(release, release);
    for (const key of keys) {
      this.tails.set(key, tail);
    }
    return result;
  }
}
