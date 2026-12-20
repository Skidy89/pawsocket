import type { BinaryNode } from "@skidy89/signal-protocol";
import * as proto from "../../../WAProto";
import {
  getBinaryContent,
  getChild,
  getChildren,
  toError,
  unpadRandomMax16,
} from "../../utils";
import { DecryptError, type BatchResult, type RetryReason } from "../signal";
import type { Socket } from "../socket";
import type { BotDecryptor } from "./bot";

/** `msg` and `pkmsg` use the one-to-one session, `skmsg` the group sender key */
type EncType = "msg" | "pkmsg" | "skmsg";

const isEncType = (type: string | undefined): type is EncType =>
  type === "msg" || type === "pkmsg" || type === "skmsg";

export type DecryptResult =
  | { status: "decrypted"; message: proto.Message }
  /** nothing in it that we can read, such as a bot reply or a view-once for the phone only */
  | { status: "unsupported" }
  /** we already had it */
  | { status: "duplicate" }
  /** the sender has to encrypt it again; `count` is how often they did so far */
  | { status: "retry"; count: number; reason: RetryReason | undefined }
  /** decrypted, but not a valid message: asking again wouldn't help */
  | { status: "invalid" }
  | { status: "deferred"; targetId: string }
  | { status: "refused" };

export interface MessageSource {
  id: string;
  /** the group, broadcast or user JID the stanza came from */
  from: string;
  /** the device that encrypted it */
  sender: string;
}

export interface ReceivedMessage {
  node: BinaryNode;
  source: MessageSource;
}

export const batchKey = ({ node, source }: ReceivedMessage) => {
  const [enc, ...others] = getChildren(node, "enc");
  if (!enc || others.length || !getBinaryContent(enc)) return undefined;
  switch (enc.attrs["type"]) {
    case "msg":
      return `msg ${source.sender}`;
    case "skmsg":
      return `skmsg ${source.from} ${source.sender}`;
    default:
      return undefined;
  }
};

export class MessageDecryptor {
  constructor(
    private readonly sock: Socket,
    private readonly bots: BotDecryptor,
  ) {}

  async decrypt(
    node: BinaryNode,
    source: MessageSource,
  ): Promise<DecryptResult> {
    const encs = getChildren(node, "enc");
    const hasGroupContent = encs.some((enc) => enc.attrs["type"] === "skmsg");
    let content: DecryptResult | undefined;
    let failure: DecryptResult | undefined;

    for (const enc of encs) {
      const type = enc.attrs["type"];
      const ciphertext = getBinaryContent(enc);
      if (!ciphertext || (type !== "msmsg" && !isEncType(type))) continue;
      const result =
        type === "msmsg"
          ? await this.decryptBot(node, ciphertext, source)
          : await this.decryptEnc(enc, type, ciphertext, source);
      if (result.status !== "decrypted") failure = result;
      else if (type === "skmsg" || !hasGroupContent) content = result;
    }
    return content ?? failure ?? { status: "unsupported" };
  }

  async decryptBatch(
    messages: readonly ReceivedMessage[],
  ): Promise<(DecryptResult | Error)[]> {
    const items = messages.map(({ node, source }) => {
      const enc = getChild(node, "enc");
      const ciphertext = getBinaryContent(enc);
      if (!enc || !ciphertext) throw new Error(`Message ${source.id} is empty`);
      return { enc, ciphertext, source };
    });
    const type = items[0]?.enc.attrs["type"] === "skmsg" ? "skmsg" : "msg";
    const decrypted: BatchResult[] =
      type === "skmsg"
        ? await this.sock.senderKeys.decryptBatch(
            items.map(({ ciphertext, source: { from, sender } }) => ({
              group: from,
              sender,
              ciphertext,
            })),
          )
        : await this.sock.sessions.decryptBatch(
            items.map(({ ciphertext, source: { sender } }) => ({
              jid: sender,
              ciphertext,
            })),
          );
    return Promise.all(
      items.map(async ({ enc, source }, index) => {
        const { plaintext, error } = decrypted[index] ?? {};
        if (plaintext) return this.parseContent(plaintext, type, source);
        return error instanceof DecryptError
          ? this.toFailure(error, enc, source)
          : (error ?? new Error(`Message ${source.id} was not decrypted`));
      }),
    );
  }

  private async decryptBot(
    node: BinaryNode,
    ciphertext: Uint8Array,
    source: MessageSource,
  ): Promise<DecryptResult> {
    const result = await this.bots.decrypt(node, source, ciphertext);
    if (result.status !== "decrypted") {
      this.sock.logger?.warn("[MESSAGE] bot reply", source.id, result.status);
      return result;
    }
    try {
      const message = proto.Message.decode(result.plaintext);
      return { status: "decrypted", message };
    } catch (error) {
      this.sock.logger?.warn(
        "[MESSAGE] invalid bot reply",
        source.id,
        toError(error).message,
      );
      return { status: "invalid" };
    }
  }

  private async decryptEnc(
    enc: BinaryNode,
    type: EncType,
    ciphertext: Uint8Array,
    source: MessageSource,
  ): Promise<DecryptResult> {
    const { from, sender } = source;
    let plaintext: Uint8Array;
    try {
      plaintext =
        type === "skmsg"
          ? await this.sock.senderKeys.decrypt(from, sender, ciphertext)
          : await this.sock.sessions.decrypt(sender, type, ciphertext);
    } catch (error) {
      if (!(error instanceof DecryptError)) throw error;
      return this.toFailure(error, enc, source);
    }
    return this.parseContent(plaintext, type, source);
  }

  private toFailure(
    error: DecryptError,
    enc: BinaryNode,
    { id }: MessageSource,
  ): DecryptResult {
    this.sock.logger?.warn("[MESSAGE] decrypt failed", id, error.message);
    return error.isDuplicate
      ? { status: "duplicate" }
      : {
          status: "retry",
          count: Number(enc.attrs["count"] ?? 0),
          reason: error.reason,
        };
  }

  private async parseContent(
    plaintext: Uint8Array,
    type: EncType,
    source: MessageSource,
  ): Promise<DecryptResult> {
    try {
      const message = proto.Message.decode(unpadRandomMax16(plaintext));
      await this.storeSenderKey(message, source);
      return { status: "decrypted", message };
    } catch (error) {
      this.sock.logger?.warn(
        "[MESSAGE] invalid content",
        source.id,
        type,
        toError(error).message,
      );
      return { status: "invalid" };
    }
  }

  private async storeSenderKey(
    { senderKeyDistributionMessage }: proto.Message,
    { id, sender }: MessageSource,
  ) {
    const group = senderKeyDistributionMessage?.groupId;
    const key =
      senderKeyDistributionMessage?.axolotlSenderKeyDistributionMessage;
    if (!group || !key?.length) return;
    try {
      await this.sock.senderKeys.store(group, sender, key);
    } catch (error) {
      this.sock.logger?.warn(
        "[MESSAGE] sender key not stored",
        id,
        toError(error).message,
      );
    }
  }
}
