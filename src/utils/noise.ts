export const NOISE_WA_HEADER = Buffer.from([87, 65, 6, 3]);

const MAX_FRAME_LENGTH = 0xffffff;

export const buildIntroHeader = (routingInfo?: Uint8Array) => {
  if (!routingInfo?.length) return NOISE_WA_HEADER;
  if (routingInfo.length > MAX_FRAME_LENGTH) {
    throw new Error(`Routing info too large: ${routingInfo.length} bytes`);
  }
  const header = Buffer.alloc(7 + routingInfo.length + NOISE_WA_HEADER.length);
  header.write("ED", 0, "latin1");
  header[2] = 0;
  header[3] = 1;
  header.writeUIntBE(routingInfo.length, 4, 3);
  header.set(routingInfo, 7);
  header.set(NOISE_WA_HEADER, 7 + routingInfo.length);
  return header;
};

export const encodeFrame = (data: Uint8Array, header?: Uint8Array) => {
  if (data.length > MAX_FRAME_LENGTH) {
    throw new Error(`Frame too large: ${data.length} bytes`);
  }
  header ??= Buffer.alloc(0);
  const frame = Buffer.alloc(header.length + 3 + data.length);
  frame.set(header, 0);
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
