export const NOISE_WA_HEADER = Buffer.from([87, 65, 6, 3]);

const MAX_FRAME_LENGTH = 0xffffff;

export const encodeFrame = (data: Uint8Array, withHeader: boolean) => {
  if (data.length > MAX_FRAME_LENGTH) {
    throw new Error(`Frame too large: ${data.length} bytes`);
  }
  const header = withHeader ? NOISE_WA_HEADER : Buffer.alloc(0);
  const frame = Buffer.alloc(header.length + 3 + data.length);
  header.copy(frame, 0);
  frame.writeUIntBE(data.length, header.length, 3);
  frame.set(data, header.length + 3);
  return frame;
};

export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Uint8Array) {
    this.buffer = this.buffer.length
      ? Buffer.concat([this.buffer, chunk])
      : Buffer.from(chunk);
  }

  next(): Buffer | undefined {
    if (this.buffer.length < 3) return undefined;
    const length = this.buffer.readUIntBE(0, 3);
    if (this.buffer.length < 3 + length) return undefined;
    const frame = this.buffer.subarray(3, 3 + length);
    this.buffer = this.buffer.subarray(3 + length);
    return frame;
  }

  rest() {
    return this.buffer;
  }
}
