import { randomBytes } from "node:crypto";
import type { BinaryNode } from "@skidy89/signal-protocol";
import * as proto from "../../../WAProto";
import { hkdf, hmacSign } from "../../crypto";
import { BinaryReader } from "../../utils";
import { normalizeMessageContent } from "./content";

const VERSION = "2";
const KEY_LENGTH = 32;
const TOKEN_LENGTH = 16;
const SECRET_LENGTH = 32;
const WIRE_BYTES = 2;

type Fields = Map<number, Fields | null>;

const fields = (
  whole: readonly number[],
  nested: readonly (readonly [number, Fields])[] = [],
): Fields =>
  new Map<number, Fields | null>([
    ...whole.map((field) => [field, null] as const),
    ...nested,
  ]);

const MESSAGE: Fields = new Map();
const WRAPPER = fields([], [[1, MESSAGE]]);
const CONTEXT = fields([21, 22]);
const PAIR = fields([1, 2]);
const POLL = fields(
  [2],
  [
    [3, PAIR],
    [5, CONTEXT],
    [8, PAIR],
  ],
);
const VIDEO = fields([2, 6, 7, 13, 20], [[17, CONTEXT]]);
const AUDIO = fields([2, 7, 9, 21], [[17, CONTEXT]]);
const NAMED = fields(
  [1],
  [
    [2, fields([1])],
    [3, CONTEXT],
  ],
);

const REPORTED: readonly (readonly [number, Fields | null])[] = [
  [1, null],
  [3, fields([2, 3, 8, 11, 25], [[17, CONTEXT]])],
  [4, fields([1, 16], [[17, CONTEXT]])],
  [5, fields([3, 4, 5, 16], [[17, CONTEXT]])],
  [6, fields([1, 30], [[17, CONTEXT]])],
  [7, fields([2, 7, 10, 20], [[17, CONTEXT]])],
  [8, AUDIO],
  [9, VIDEO],
  [12, fields([1, 2, 15], [[14, MESSAGE]])],
  [18, fields([6, 16], [[17, CONTEXT]])],
  [
    26,
    fields(
      [4, 5, 8, 13],
      [
        [17, CONTEXT],
        [26, AUDIO],
      ],
    ),
  ],
  [28, fields([1, 2, 4, 5, 6], [[7, CONTEXT]])],
  [37, WRAPPER],
  [49, POLL],
  [53, WRAPPER],
  [55, WRAPPER],
  [58, WRAPPER],
  [59, WRAPPER],
  [60, POLL],
  [64, POLL],
  [66, VIDEO],
  [74, WRAPPER],
  [87, WRAPPER],
  [88, NAMED],
  [92, WRAPPER],
  [93, WRAPPER],
  [103, WRAPPER],
  [111, POLL],
  [115, NAMED],
  [119, POLL],
  [121, fields([], [[2, PAIR]])],
  [122, null],
  [129, fields([], [[5, CONTEXT]])],
  [134, WRAPPER],
];
for (const [field, covered] of REPORTED) {
  MESSAGE.set(field, covered);
}

const varint = (value: number) => {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  bytes.push(rest);
  return Uint8Array.from(bytes);
};

const extract = (data: Uint8Array, covered: Fields): Buffer => {
  const reader = new BinaryReader(data);
  const parts: { field: number; bytes: Uint8Array }[] = [];
  while (reader.pos < reader.len) {
    const start = reader.pos;
    const tag = reader.uint32();
    const field = tag >>> 3;
    const wireType = tag & 7;
    const nested = covered.get(field);
    if (nested && wireType === WIRE_BYTES) {
      const bytes = extract(reader.bytes(), nested);
      if (bytes.length) {
        parts.push({
          field,
          bytes: Buffer.concat([varint(tag), varint(bytes.length), bytes]),
        });
      }
      continue;
    }
    reader.skip(wireType, field);
    if (nested === null) {
      parts.push({ field, bytes: data.subarray(start, reader.pos) });
    }
  }
  parts.sort((a, b) => a.field - b.field);
  return Buffer.concat(parts.map(({ bytes }) => bytes));
};

/** the parts of an encoded message that its reporting token covers */
export const reportingContent = (message: Uint8Array): Buffer =>
  extract(message, MESSAGE);

const { REVOKE, GROUP_MEMBER_LABEL_CHANGE, MESSAGE_UNSCHEDULE } =
  proto.Message_ProtocolMessage_Type;

export const canHaveReportingToken = (message: proto.Message): boolean => {
  const content = normalizeMessageContent(message);
  if (
    !content ||
    content.reactionMessage ||
    content.encReactionMessage ||
    content.encEventResponseMessage ||
    content.pollUpdateMessage ||
    content.pinInChatMessage
  ) {
    return false;
  }
  const { protocolMessage } = content;
  if (!protocolMessage) {
    return true;
  }
  const type = protocolMessage.type ?? REVOKE;
  return (
    type !== REVOKE &&
    type !== GROUP_MEMBER_LABEL_CHANGE &&
    type !== MESSAGE_UNSCHEDULE
  );
};

export const editedIdOf = (message: proto.Message): string | undefined => {
  const protocol = normalizeMessageContent(message)?.protocolMessage;
  return protocol?.editedMessage ? protocol.key?.id : undefined;
};

export const withMessageSecret = (
  message: proto.Message,
  secret: Uint8Array = randomBytes(SECRET_LENGTH),
): proto.Message => {
  const copy = proto.Message.decode(proto.Message.encode(message).finish());
  copy.messageContextInfo ??= {};
  copy.messageContextInfo.messageSecret = Buffer.from(secret);
  return copy;
};

export interface ReportedMessage {
  id: string;
  chat: string;
  sender: string;
  secret: Uint8Array;
  content: Uint8Array;
}

export const buildReportingNode = ({
  id,
  chat,
  sender,
  secret,
  content,
}: ReportedMessage): BinaryNode | undefined => {
  const covered = reportingContent(content);
  if (!covered.length) {
    return undefined;
  }
  const key = hkdf(secret, KEY_LENGTH, {
    info: `${id}${sender}${chat}Report Token`,
  });
  const token = hmacSign(covered, key).subarray(0, TOKEN_LENGTH);
  return {
    tag: "reporting",
    attrs: {},
    content: [
      { tag: "reporting_token", attrs: { v: VERSION }, content: token },
    ],
  };
};
