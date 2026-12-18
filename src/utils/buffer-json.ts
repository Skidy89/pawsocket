/**
 * JSON that keeps binary data: Buffers and Uint8Arrays are written as
 * `{ type: "Buffer", data: "<base64>" }` and read back as Buffers.
 */
export const BufferJSON = {
  replacer(_key: string, value: unknown) {
    if (value instanceof Uint8Array) {
      return { type: "Buffer", data: Buffer.from(value).toString("base64") };
    }
    // Buffer#toJSON runs before the replacer and yields { type, data: number[] }
    if (
      value &&
      typeof value === "object" &&
      (value as { type?: unknown }).type === "Buffer" &&
      Array.isArray((value as { data?: unknown }).data)
    ) {
      const bytes = Buffer.from((value as { data: number[] }).data);
      return { type: "Buffer", data: bytes.toString("base64") };
    }
    return value;
  },
  reviver(_key: string, value: unknown) {
    if (
      value &&
      typeof value === "object" &&
      (value as { type?: unknown }).type === "Buffer"
    ) {
      const data = (value as { data?: unknown }).data;
      if (typeof data === "string") return Buffer.from(data, "base64");
      if (Array.isArray(data)) return Buffer.from(data);
    }
    return value;
  },
  stringify: (value: unknown) => JSON.stringify(value, BufferJSON.replacer),
  parse: <T = unknown>(text: string): T => JSON.parse(text, BufferJSON.reviver),
};
