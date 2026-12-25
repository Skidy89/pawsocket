import Long from "long";

const MAX_VARINT_BYTES = 10;
const MAX_GROUP_DEPTH = 100;

const WIRE_VARINT = 0;
const WIRE_64_BIT = 1;
const WIRE_BYTES = 2;
const WIRE_START_GROUP = 3;
const WIRE_END_GROUP = 4;
const WIRE_32_BIT = 5;

const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });

export class BinaryReader {
  pos = 0;
  readonly len: number;
  private readonly buf: Buffer;
  private readonly view: DataView;

  constructor(buf: Uint8Array) {
    this.buf = Buffer.isBuffer(buf)
      ? buf
      : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    this.len = buf.length;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  uint32(): number {
    return this.varint32() >>> 0;
  }

  int32(): number {
    return this.varint32();
  }

  bool(): boolean {
    const byte = this.byteAt(this.pos);
    if (byte < 0x80) {
      this.pos++;
      return byte !== 0;
    }
    return !this.varint64(true).isZero();
  }

  uint64(): Long {
    return this.varint64(true);
  }

  int64(): Long {
    return this.varint64(false);
  }

  fixed32(): number {
    return this.view.getUint32(this.advance(4), true);
  }

  sfixed32(): number {
    return this.view.getInt32(this.advance(4), true);
  }

  fixed64(): Long {
    return new Long(this.sfixed32(), this.sfixed32(), true);
  }

  sfixed64(): Long {
    return new Long(this.sfixed32(), this.sfixed32(), false);
  }

  float(): number {
    return this.view.getFloat32(this.advance(4), true);
  }

  double(): number {
    return this.view.getFloat64(this.advance(8), true);
  }

  /** a view into the input, not a copy, like protobufjs gives */
  bytes(): Buffer {
    const start = this.advance(this.uint32());
    return this.buf.subarray(start, this.pos);
  }

  string(): string {
    return utf8.decode(this.bytes());
  }

  skip(wireType: number, fieldNo?: number, depth = MAX_GROUP_DEPTH): void {
    switch (wireType) {
      case WIRE_VARINT:
        this.varint64(true);
        break;
      case WIRE_64_BIT:
        this.advance(8);
        break;
      case WIRE_BYTES:
        this.advance(this.uint32());
        break;
      case WIRE_START_GROUP:
        this.skipGroup(fieldNo, depth);
        break;
      case WIRE_32_BIT:
        this.advance(4);
        break;
      default:
        throw new Error(`cant skip wire type ${wireType}`);
    }
  }

  private skipGroup(fieldNo: number | undefined, depth: number) {
    if (depth <= 0) {
      throw new Error("maximum recursion depth reached");
    }
    for (;;) {
      const tag = this.uint32();
      const field = tag >>> 3;
      if (field === 0) {
        throw new Error("illegal tag: field no 0");
      }
      if ((tag & 7) === WIRE_END_GROUP) {
        if (fieldNo !== undefined && field !== fieldNo) {
          throw new Error("invalid end group tag");
        }
        return;
      }
      this.skip(tag & 7, field, depth - 1);
    }
  }

  private varint32(): number {
    const start = this.pos;
    let { pos } = this;
    let byte = this.byteAt(pos++);
    let value = byte & 0x7f;
    while (byte > 0x7f) {
      const index = pos - start;
      if (index >= MAX_VARINT_BYTES) {
        throw new Error("invalid varint");
      }
      byte = this.byteAt(pos++);
      if (index < 5) {
        value |= (byte & 0x7f) << (index * 7);
      }
    }
    this.pos = pos;
    return value;
  }

  private varint64(unsigned: boolean): Long {
    let low = 0;
    let high = 0;
    for (let index = 0; index < MAX_VARINT_BYTES; index++) {
      const byte = this.byteAt(this.pos++);
      const bits = byte & 0x7f;
      const shift = index * 7;
      if (shift < 32) {
        low |= bits << shift;
      }
      // the fifth byte has bits for both halves
      if (index === 4) {
        high |= bits >>> 4;
      } else if (shift > 32) {
        high |= bits << (shift - 32);
      }
      if (byte < 0x80) {
        return new Long(low, high, unsigned);
      }
    }
    throw new Error("invalid varint");
  }

  private byteAt(pos: number): number {
    return this.buf[pos] ?? this.fail();
  }

  private advance(count: number): number {
    const start = this.pos;
    this.pos = start + count;
    if (this.pos > this.len) {
      this.fail();
    }
    return start;
  }

  private fail(): never {
    throw new RangeError("premature EOF");
  }
}
