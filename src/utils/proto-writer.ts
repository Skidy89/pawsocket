/* eslint-disable no-restricted-syntax */
const INITIAL_BYTES = 8 * 1024;
const MAX_SPARE_BYTES = 256 * 1024;
const MAX_VARINT32_BYTES = 5;
const MAX_VARINT64_BYTES = 10;
const SHORT_TEXT = 64;

const FLOAT32_MAX = 3.402_823_466_385_288_6e38;

const EMPTY = new Uint8Array(0);
const encoder = new TextEncoder();
const int64 = new DataView(new ArrayBuffer(8));

let spare: Uint8Array = EMPTY;

const varint32Size = (value: number) => {
  if (value < 0x80) {
    return 1;
  }
  if (value < 0x40_00) {
    return 2;
  }
  if (value < 0x20_00_00) {
    return 3;
  }
  return value < 0x10_00_00_00 ? 4 : 5;
};

const toNumber = (value: number | string) =>
  typeof value === "string" ? Number(value) : value;

const toUint32 = (value: number) => {
  const number = toNumber(value);
  if (number !== number >>> 0) {
    throw new Error(`invalid uint32: ${value}`);
  }
  return number;
};

const toInt32 = (value: number) => {
  const number = toNumber(value);
  if (number !== (number | 0)) {
    throw new Error(`invalid int32: ${value}`);
  }
  return number;
};

export class BinaryWriter {
  private pos = 0;
  private buf: Uint8Array;
  private readonly forks: number[] = [];

  constructor() {
    this.buf = spare;
    spare = EMPTY;
  }

  finish(): Uint8Array {
    const { buf } = this;
    const written = buf.slice(0, this.pos);
    if (buf.length <= MAX_SPARE_BYTES) {
      spare = buf;
    }
    this.buf = EMPTY;
    this.pos = 0;
    this.forks.length = 0;
    return written;
  }

  fork(): this {
    this.forks.push(this.pos);
    this.reserve(1);
    this.pos += 1;
    return this;
  }

  join(): this {
    const start = this.forks.pop();
    if (start === undefined) {
      throw new Error("invalid state, fork stack empty");
    }
    const length = this.pos - start - 1;
    const prefix = varint32Size(length);
    if (prefix > 1) {
      this.reserve(prefix - 1);
      this.buf.copyWithin(start + prefix, start + 1, this.pos);
    }
    this.pos = start;
    this.varint32(length);
    this.pos += length;
    return this;
  }

  uint32(value: number): this {
    this.varint32(toUint32(value));
    return this;
  }

  int32(value: number): this {
    const int = toInt32(value);
    if (int >= 0) {
      this.varint32(int);
    } else {
      this.varint64(int, -1);
    }
    return this;
  }

  int64(value: string | number): this {
    this.toInt64(value);
    this.varint64(int64.getInt32(0, true), int64.getInt32(4, true));
    return this;
  }

  uint64(value: string | number): this {
    this.toUint64(value);
    this.varint64(int64.getInt32(0, true), int64.getInt32(4, true));
    return this;
  }

  bool(value: boolean): this {
    this.varint32(value ? 1 : 0);
    return this;
  }

  fixed32(value: number): this {
    this.raw32(toUint32(value));
    return this;
  }

  sfixed32(value: number): this {
    this.raw32(toInt32(value));
    return this;
  }

  fixed64(value: string | number): this {
    this.toUint64(value);
    return this.raw64();
  }

  sfixed64(value: string | number): this {
    this.toInt64(value);
    return this.raw64();
  }

  float(value: number): this {
    if (Number.isFinite(value) && Math.abs(value) > FLOAT32_MAX) {
      throw new Error(`invalid float32: ${value}`);
    }
    int64.setFloat32(0, value, true);
    this.raw32(int64.getInt32(0, true));
    return this;
  }

  double(value: number): this {
    int64.setFloat64(0, value, true);
    return this.raw64();
  }

  bytes(value: Uint8Array): this {
    const length = Number(value.byteLength);
    this.uint32(length);
    this.reserve(length);
    this.buf.set(value, this.pos);
    this.pos += length;
    return this;
  }

  string(value: string): this {
    const text = typeof value === "string" ? value : String(value);
    const { length } = text;
    if (length <= SHORT_TEXT && this.ascii(text)) {
      return this;
    }
    this.reserve(MAX_VARINT32_BYTES + length * 3);
    const { buf } = this;
    const start = this.pos;
    const guess = varint32Size(length);
    const written = Number(
      encoder.encodeInto(text, buf.subarray(start + guess)).written,
    );
    const prefix = varint32Size(written);
    if (prefix !== guess) {
      buf.copyWithin(start + prefix, start + guess, start + guess + written);
    }
    this.varint32(written);
    this.pos += written;
    return this;
  }

  private ascii(value: string): boolean {
    const { length } = value;
    this.reserve(length + 1);
    const { buf } = this;
    const start = this.pos + 1;
    for (let i = 0; i < length; i++) {
      const code = value.charCodeAt(i);
      if (code > 0x7f) {
        return false;
      }
      buf[start + i] = code;
    }
    buf[start - 1] = length;
    this.pos = start + length;
    return true;
  }

  private reserve(bytes: number) {
    const needed = this.pos + bytes;
    const { buf } = this;
    if (needed <= buf.length) {
      return;
    }
    const grown = new Uint8Array(
      Math.max(needed, buf.length * 2, INITIAL_BYTES),
    );
    grown.set(buf.subarray(0, this.pos));
    this.buf = grown;
  }

  private varint32(value: number) {
    this.reserve(MAX_VARINT32_BYTES);
    const { buf } = this;
    let { pos } = this;
    let left = value;
    while (left > 0x7f) {
      buf[pos++] = (left & 0x7f) | 0x80;
      left >>>= 7;
    }
    buf[pos++] = left;
    this.pos = pos;
  }

  private varint64(low: number, high: number) {
    this.reserve(MAX_VARINT64_BYTES);
    const { buf } = this;
    let { pos } = this;
    let lo = low >>> 0;
    let hi = high >>> 0;
    while (hi > 0 || lo > 0x7f) {
      buf[pos++] = (lo & 0x7f) | 0x80;
      lo = ((lo >>> 7) | (hi << 25)) >>> 0;
      hi >>>= 7;
    }
    buf[pos++] = lo;
    this.pos = pos;
  }

  private raw32(value: number) {
    this.reserve(4);
    const { buf, pos } = this;
    buf[pos] = value & 0xff;
    buf[pos + 1] = (value >>> 8) & 0xff;
    buf[pos + 2] = (value >>> 16) & 0xff;
    buf[pos + 3] = value >>> 24;
    this.pos = pos + 4;
  }

  private raw64(): this {
    this.raw32(int64.getInt32(0, true));
    this.raw32(int64.getInt32(4, true));
    return this;
  }

  private toInt64(value: string | number) {
    const big = BigInt(value);
    if (big !== BigInt.asIntN(64, big)) {
      throw new Error(`invalid int64: ${value}`);
    }
    int64.setBigInt64(0, big, true);
  }

  private toUint64(value: string | number) {
    const big = BigInt(value);
    if (big !== BigInt.asUintN(64, big)) {
      throw new Error(`invalid uint64: ${value}`);
    }
    int64.setBigUint64(0, big, true);
  }
}
