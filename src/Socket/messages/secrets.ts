import { hkdf } from "../../crypto";
import type { WAMessage } from "../../defaults";

const MAX_SECRETS = 5000;
const SECRET_LENGTH = 32;
const BOT_MESSAGE_INFO = "Bot Message";

interface Secret {
  bytes: Buffer;
  /** the bot's secret still has to be derived from it */
  isSource: boolean;
}

const secretsOf = ({ message, messageSecret }: WAMessage): Secret[] => {
  const context = message?.messageContextInfo;
  const secrets: Secret[] = [];
  const secret = messageSecret?.length ? messageSecret : context?.messageSecret;
  if (secret?.length) {
    secrets.push({ bytes: Buffer.from(secret), isSource: true });
  }
  if (context?.botMessageSecret?.length) {
    secrets.push({
      bytes: Buffer.from(context.botMessageSecret),
      isSource: false,
    });
  }
  return secrets;
};

const toBotSecret = ({ bytes, isSource }: Secret) =>
  isSource ? hkdf(bytes, SECRET_LENGTH, { info: BOT_MESSAGE_INFO }) : bytes;

/**
 * What it takes to read a bot's reply, by the message it replies to. Nearly
 * every message has a secret and few get such a reply, so the key is only
 * derived when one asks for it.
 */
export class BotSecrets {
  private readonly byId = new Map<string, Secret[]>();

  remember(message: WAMessage) {
    const id = message.key?.id;
    const secrets = secretsOf(message);
    if (!id || !secrets.length) {
      return;
    }
    const known = this.byId.get(id) ?? [];
    const added = secrets.filter(
      ({ bytes, isSource }) =>
        !known.some(
          (other) => other.isSource === isSource && other.bytes.equals(bytes),
        ),
    );
    this.byId.delete(id);
    this.byId.set(id, [...known, ...added]);
    if (this.byId.size <= MAX_SECRETS) {
      return;
    }
    const oldest = this.byId.keys().next();
    if (!oldest.done) {
      this.byId.delete(oldest.value);
    }
  }

  get(id: string): readonly Buffer[] {
    return (this.byId.get(id) ?? []).map(toBotSecret);
  }
}
