import crypto from "crypto";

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
}

/** JavaScript can throw anything; this makes sure callers always get an Error */
export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));
