import type { BinaryNode } from "@skidy89/signal-protocol";
import * as proto from "../../../WAProto";
import { aesDecryptGCM, hkdf } from "../../crypto";
import { getChild, isBotJid, jidNormalizedUser } from "../../utils";
import type { Socket } from "../socket";
import type { MessageArchive } from "./archive";
import type { MessageSource } from "./decrypt";
import type { BotInfo } from "./types";

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export type BotDecryptResult =
  | { status: "decrypted"; plaintext: Buffer }
  | { status: "deferred"; targetId: string }
  | { status: "refused" }
  | { status: "invalid" };

export const parseBotInfo = (node: BinaryNode): BotInfo | undefined => {
  const bot = getChild(node, "bot");
  const meta = getChild(node, "meta");
  if (!bot && !meta?.attrs["target_id"]) {
    return undefined;
  }
  const sentAt = bot?.attrs["sender_timestamp_ms"];
  return {
    editType: bot?.attrs["edit"],
    editTargetId: bot?.attrs["edit_target_id"],
    senderTimestampMs: sentAt ? Number(sentAt) : undefined,
    targetId: meta?.attrs["target_id"],
    targetSenderJid: meta?.attrs["target_sender_jid"],
    targetChatJid: meta?.attrs["target_chat_jid"],
  };
};

const unique = (values: readonly (string | undefined)[]) => [
  ...new Set(values.filter((value): value is string => !!value)),
];

const stanzaIds = (id: string, { editType, editTargetId }: BotInfo) =>
  editType === "inner" || editType === "last"
    ? unique([editTargetId, id])
    : unique([id, editTargetId]);

const parseEncrypted = (ciphertext: Uint8Array) => {
  try {
    const { encIv, encPayload } = proto.MessageSecretMessage.decode(ciphertext);
    return encIv?.length === IV_LENGTH &&
      encPayload &&
      encPayload.length >= TAG_LENGTH
      ? { encIv, encPayload }
      : undefined;
  } catch {
    return undefined;
  }
};

const tryDecrypt = (
  secret: Buffer,
  stanzaId: string,
  targetSender: string,
  author: string,
  { encIv, encPayload }: { encIv: Uint8Array; encPayload: Uint8Array },
) => {
  const key = hkdf(secret, KEY_LENGTH, {
    info: `${stanzaId}${targetSender}${author}`,
  });
  const additionalData = Buffer.from(`${stanzaId}\0${author}`);
  try {
    return aesDecryptGCM(encPayload, key, encIv, additionalData);
  } catch {
    return undefined;
  }
};

export class BotDecryptor {
  constructor(
    private readonly sock: Socket,
    private readonly archive: MessageArchive,
  ) {}

  async decrypt(
    node: BinaryNode,
    { id, sender }: MessageSource,
    ciphertext: Uint8Array,
  ): Promise<BotDecryptResult> {
    const bot = parseBotInfo(node);
    const encrypted = parseEncrypted(ciphertext);
    if (!bot?.targetId || !encrypted) {
      return { status: "invalid" };
    }

    const secrets = await this.archive.botSecrets(bot.targetId);
    if (!secrets.length) {
      return { status: "deferred", targetId: bot.targetId };
    }
    const [targetSenders, authors] = await Promise.all([
      this.targetSenders(sender, bot.targetSenderJid),
      this.addressesOf([sender, getChild(node, "meta")?.attrs["from"]]),
    ]);
    const ids = stanzaIds(id, bot);
    for (const secret of secrets) {
      for (const stanzaId of ids) {
        for (const author of authors) {
          for (const target of targetSenders) {
            const plaintext = tryDecrypt(
              secret,
              stanzaId,
              target,
              author,
              encrypted,
            );
            if (plaintext) {
              return { status: "decrypted", plaintext };
            }
          }
        }
      }
    }
    return { status: "refused" };
  }

  private async targetSenders(sender: string, target: string | undefined) {
    if (target) {
      return this.addressesOf([target]);
    }
    const { me } = this.sock.auth.creds;
    return this.addressesOf(
      isBotJid(sender) ? [me?.lid, me?.id] : [me?.id, me?.lid],
    );
  }

  private async addressesOf(jids: readonly (string | undefined)[]) {
    const users = unique(jids).map(jidNormalizedUser);
    const alternates = await Promise.all(
      users.map(async (jid) => this.sock.lidMapping.getAlternate(jid)),
    );
    return unique([...users, ...alternates]);
  }
}
