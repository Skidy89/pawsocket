import type { BinaryNode } from "@skidy89/signal-protocol";
import type * as proto from "../../../WAProto";
import {
  getChild,
  getChildren,
  isGroupJid,
  isUserJid,
  jidNormalizedUser,
  KeyedMutex,
  toError,
} from "../../utils";
import { History } from "../history";
import { fromMessage, isMe, learnMigration } from "../lid";
import type { Socket } from "../socket";
import { MessageArchive, toWAMessage } from "./archive";
import { BotDecryptor, parseBotInfo } from "./bot";
import { normalizeMessageContent } from "./content";
import {
  batchKey,
  MessageDecryptor,
  type DecryptResult,
  type MessageSource,
  type ReceivedMessage,
} from "./decrypt";
import {
  isGroupRootKeyMessage,
  parseGroupRootKeyMessage,
} from "./group-root-key";
import { isIgnoredMessage } from "./ignored";
import { BotOrphans } from "./orphans";
import { Receipts } from "./receipts";
import {
  isBroadcastMessage,
  isGroupMessage,
  isPrivateMessage,
  type IncomingMessage,
} from "./types";

/** the `error` of an ack that refuses a message */
const NACK_INVALID_PROTOBUF = 491;
const NACK_MISSING_MESSAGE_SECRET = 495;

const NACKABLE_TYPES = new Set(["text", "media", "medianotify", "poll"]);

/** the server only takes a refusal for these; the rest is acked even when unreadable */
const canNack = (node: BinaryNode) => {
  const type = node.attrs["type"] ?? "";
  const isHidden = getChildren(node, "enc").some(
    (enc) => enc.attrs["decrypt-fail"] === "hide",
  );
  if (!isHidden) {
    return NACKABLE_TYPES.has(type);
  }
  return (
    type === "reaction" ||
    (type === "poll" && getChild(node, "meta")?.attrs["polltype"] === "vote")
  );
};

/** a message that was dealt with, but not handed out nor answered yet */
interface Prepared {
  node: BinaryNode;
  result: DecryptResult;
  /** undefined when there is nothing to hand out */
  incoming: IncomingMessage | undefined;
}

/** splits messages, without reordering them, into runs that can be decrypted together */
const toRuns = (messages: readonly ReceivedMessage[]) => {
  const runs: ReceivedMessage[][] = [];
  let lastKey: string | undefined;
  for (const message of messages) {
    const key = batchKey(message);
    const run = runs.at(-1);
    if (run && key !== undefined && key === lastKey) {
      run.push(message);
    } else {
      runs.push([message]);
    }
    lastKey = key;
  }
  return runs;
};

/**
 * Receives private, group, broadcast and status messages: decrypts them, emits
 * `message`, and gives the server exactly one answer for each.
 */
export class Messages {
  /** one message at a time per sender: a message can carry the key the next one needs */
  private readonly locks = new KeyedMutex();
  /** by sender: what arrived while earlier messages of theirs were being handled */
  private readonly waiting = new Map<string, ReceivedMessage[]>();
  private readonly history: History;
  private readonly decryptor: MessageDecryptor;
  readonly receipts: Receipts;
  private readonly orphans = new BotOrphans();
  readonly archive: MessageArchive;

  constructor(private readonly sock: Socket) {
    this.history = new History(sock);
    this.archive = new MessageArchive(sock, (id) => this.replay(id));
    this.decryptor = new MessageDecryptor(
      sock,
      new BotDecryptor(sock, this.archive),
    );
    this.receipts = new Receipts(sock);
  }

  get isIdle() {
    return this.locks.isIdle;
  }

  register() {
    this.sock.onNode({ tag: ["message", "status"] }, async (node) => {
      const isReadable =
        isPrivateMessage(node) ||
        isGroupMessage(node) ||
        isBroadcastMessage(node);
      if (isReadable) {
        return this.receive(node);
      }
      this.sock.sendAck(node);
      return undefined;
    });
  }

  /**
   * An unexpected error, such as a store that can't be written, is reported without
   * an answer: the server then delivers the message again later.
   */
  private async receive(node: BinaryNode) {
    const { id, from, participant } = node.attrs;
    if (!id || !from) {
      return;
    }
    if (
      !this.sock.auth.creds.me ||
      getChild(node, "unavailable") ||
      isIgnoredMessage(this.sock, node)
    ) {
      await this.sock.lidMapping.learnExtracted(
        fromMessage(node, this.sock.auth.creds.me),
      );
      this.sock.sendAck(node);
      return;
    }
    const sender = participant ?? from;
    const message = { node, source: { id, from, sender } };
    const burst = this.waiting.get(sender);
    if (burst) {
      burst.push(message);
      return;
    }
    this.waiting.set(sender, [message]);
    await this.locks.run(sender, async () => this.handleWaiting(sender));
  }

  /**
   * Handles everything a sender sent since their last turn. The more behind we
   * are, as with the offline backlog, the more each native call decrypts.
   */
  private async handleWaiting(sender: string) {
    const burst = this.waiting.get(sender) ?? [];
    this.waiting.delete(sender);
    for (const run of toRuns(burst)) {
      // in order: a message can carry the key the next one needs
      await this.handleRun(run);
    }
  }

  private async handleRun(run: readonly ReceivedMessage[]) {
    const [first, ...others] = run;
    if (!first) {
      return;
    }
    if (!others.length) {
      await this.settle(first, async () =>
        this.handle(first.node, first.source),
      );
      return;
    }
    const { me } = this.sock.auth.creds;
    await this.sock.lidMapping.learnExtracted(
      run.flatMap(({ node }) => fromMessage(node, me)),
    );
    const results = await this.decryptor.decryptBatch(run);
    const prepared: Prepared[] = [];
    for (const [index, { node, source }] of run.entries()) {
      try {
        const result = results[index];
        if (!result || result instanceof Error) {
          throw result ?? new Error("Message without a result");
        }
        prepared.push(await this.prepare(node, source, result));
      } catch (error) {
        this.sock.reportError(error);
      }
    }
    // one write for the whole run
    await this.archive.add(
      prepared.flatMap(({ incoming }) =>
        incoming ? [toWAMessage(incoming)] : [],
      ),
    );
    for (const { node, result, incoming } of prepared) {
      if (incoming) {
        this.handOut(incoming);
      }
      await this.answer(node, result);
    }
  }

  /** answers a message once handled; one that failed must not stop those after it */
  private async settle(
    { node }: ReceivedMessage,
    task: () => Promise<DecryptResult>,
  ) {
    try {
      await this.answer(node, await task());
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  private async handle(
    node: BinaryNode,
    source: MessageSource,
  ): Promise<DecryptResult> {
    await this.sock.lidMapping.learnExtracted(
      fromMessage(node, this.sock.auth.creds.me),
    );
    return this.finish(
      node,
      source,
      await this.decryptor.decrypt(node, source),
    );
  }

  private async finish(
    node: BinaryNode,
    source: MessageSource,
    result: DecryptResult,
  ): Promise<DecryptResult> {
    const prepared = await this.prepare(node, source, result);
    const { incoming } = prepared;
    if (incoming) {
      await this.archive.add([toWAMessage(incoming)]);
      this.handOut(incoming);
    }
    return prepared.result;
  }

  /** all there is to do before the message is stored */
  private async prepare(
    node: BinaryNode,
    source: MessageSource,
    result: DecryptResult,
  ): Promise<Prepared> {
    if (result.status === "deferred") {
      await this.defer(node, result.targetId);
    }
    if (result.status !== "decrypted") {
      return { node, result, incoming: undefined };
    }
    const incoming = await this.toIncoming(node, source, result.message);
    if (!incoming) {
      return { node, result: { status: "invalid" }, incoming: undefined };
    }
    if (isGroupJid(source.from) && isGroupRootKeyMessage(incoming.message)) {
      this.emitGroupRootKey(incoming);
      return { node, result, incoming: undefined };
    }
    await this.learnMigration(incoming);
    await this.sock.appState.syncer.receive(incoming);
    return { node, result, incoming };
  }

  private handOut(incoming: IncomingMessage) {
    this.emitMessage(incoming);
    this.history.handle(incoming);
  }

  async publish(incoming: IncomingMessage) {
    await this.archive.add([toWAMessage(incoming)]);
    this.emitMessage(incoming);
  }

  private emitMessage(incoming: IncomingMessage) {
    try {
      this.sock.emit("message", incoming);
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  /** never shown in the chat nor stored with the messages: it holds group keys */
  private emitGroupRootKey({ key, message, timestamp }: IncomingMessage) {
    const content = parseGroupRootKeyMessage(message);
    if (content?.type === "share" && !content.entries.length) {
      this.sock.logger?.warn(
        "[MESSAGE] group root key share without a valid key",
        key.id,
      );
      return;
    }
    if (!content) {
      return;
    }
    try {
      this.sock.emit("group-root-key", {
        id: key.id,
        group: key.remoteJid,
        sender: key.senderJid,
        senderAlt: key.senderAlt,
        fromMe: key.fromMe,
        timestamp,
        content,
      });
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  private async learnMigration({ key, message }: IncomingMessage) {
    const mapping =
      normalizeMessageContent(message)?.protocolMessage
        ?.lidMigrationMappingSyncMessage;
    if (!mapping || !key.fromMe) {
      return;
    }
    try {
      await learnMigration(this.sock.lidMapping, mapping);
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  private async defer(node: BinaryNode, targetId: string) {
    this.orphans.add(targetId, node);
    const secrets = await this.archive.botSecrets(targetId);
    if (secrets.length) {
      this.replay(targetId);
    }
  }

  private replay(targetId: string) {
    for (const node of this.orphans.take(targetId)) {
      const { id, from, participant } = node.attrs;
      if (!id || !from) {
        continue;
      }
      const source = { id, from, sender: participant ?? from };
      this.locks
        .run(source.sender, async () => this.handle(node, source))
        .catch((error: unknown) => this.sock.reportError(error));
    }
  }

  private async answer(node: BinaryNode, result: DecryptResult) {
    try {
      switch (result.status) {
        case "decrypted":
        case "duplicate":
          await this.receipts.sendDelivery(node);
          break;
        case "retry":
          await this.receipts.sendRetry(node, result.count + 1, result.reason);
          break;
        case "invalid":
          this.sock.sendAck(
            node,
            canNack(node) ? NACK_INVALID_PROTOBUF : undefined,
          );
          break;
        case "refused":
          this.sock.sendAck(
            node,
            canNack(node) ? NACK_MISSING_MESSAGE_SECRET : undefined,
          );
          break;
        case "deferred":
        case "unsupported":
        case "mismatch":
          this.sock.sendAck(node);
          break;
      }
    } catch (error) {
      this.sock.logger?.warn(
        "[MESSAGE] not answered",
        node.attrs["id"],
        toError(error).message,
      );
    }
  }

  private async toIncoming(
    node: BinaryNode,
    { id, from, sender }: MessageSource,
    decrypted: proto.Message,
  ): Promise<IncomingMessage | undefined> {
    const { recipient, notify, t, category } = node.attrs;
    const fromMe = isMe(sender, this.sock.auth.creds.me);
    let message = decrypted;
    let chat = fromMe && recipient ? recipient : from;

    const sent = decrypted.deviceSentMessage;
    if (sent) {
      // only our own devices may say where a message was sent
      if (!fromMe || !sent.message) {
        this.sock.logger?.warn("[MESSAGE] bad device-sent message", id, sender);
        return undefined;
      }
      message = sent.message;
      if (decrypted.messageContextInfo) {
        message.messageContextInfo = decrypted.messageContextInfo;
      }
      if (isUserJid(from) && sent.destinationJid) {
        chat = sent.destinationJid;
      }
    }

    const isUserChat = isUserJid(chat);
    const remoteJid = isUserChat ? jidNormalizedUser(chat) : chat;
    const { lidMapping } = this.sock;
    const alt = await lidMapping.getAlternate(sender);
    return {
      key: {
        id,
        remoteJid,
        remoteJidAlt: isUserChat
          ? await lidMapping.getAlternate(remoteJid)
          : undefined,
        fromMe,
        senderJid: jidNormalizedUser(sender),
        senderAlt: jidNormalizedUser(alt ?? sender),
      },
      message,
      pushName: notify,
      timestamp: Number(t ?? 0),
      category,
      bot: parseBotInfo(node),
      stanza: node,
    };
  }
}
