import { inflateSync } from "node:zlib";
import type { BinaryNode } from "@skidy89/signal-protocol";
import { DOUBLE_BYTE_TOKENS, SINGLE_BYTE_TOKENS } from "./tokens";

const LIST_EMPTY = 0;
const DICTIONARY_0 = 236;
const DICTIONARY_3 = 239;
const INTEROP_JID = 245;
const FB_JID = 246;
const AD_JID = 247;
const LIST_8 = 248;
const LIST_16 = 249;
const JID_PAIR = 250;
const HEX_8 = 251;
const BINARY_8 = 252;
const BINARY_20 = 253;
const BINARY_32 = 254;
const NIBBLE_8 = 255;

const PACKED_MAX = 127;
const MAX_JID_LENGTH = 48;
const MAX_DEPTH = 128;
const FLAG_COMPRESSED = 2;
const MAX_INFLATED = 16 << 20;

const PN_SERVER = "s.whatsapp.net";
const KNOWN_SERVERS = new Map([
  [PN_SERVER, PN_SERVER],
  ["c.us", PN_SERVER],
  ["lid", "lid"],
  ["g.us", "g.us"],
  ["broadcast", "broadcast"],
  ["newsletter", "newsletter"],
  ["hosted", "hosted"],
  ["hosted.lid", "hosted.lid"],
  ["msgr", "msgr"],
  ["interop", "interop"],
  ["bot", "bot"],
  ["call", "call"],
]);
/** the servers an AD_JID carries, by its domain byte */
const AD_DOMAINS = new Map([
  [PN_SERVER, 0],
  ["lid", 1],
  ["hosted", 128],
  ["hosted.lid", 129],
]);

/** a single-byte token's index, or (dictionary + 1) << 8 | index */
const TOKENS = new Map<string, number>();
const addTokens = (tokens: readonly string[], base: number) => {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token) {
      TOKENS.set(token, base | index);
    }
  }
};
addTokens(SINGLE_BYTE_TOKENS, 0);
for (let dict = 0; dict < DOUBLE_BYTE_TOKENS.length; dict++) {
  addTokens(DOUBLE_BYTE_TOKENS[dict] ?? [], (dict + 1) << 8);
}

const NIBBLE_CHARS = "0123456789-.";
const HEX_CHARS = "0123456789ABCDEF";

const packedPairs = (chars: string, last: string) => {
  const pairs: string[] = [];
  const at = (nibble: number) => (nibble === 15 ? last : chars.charAt(nibble));
  for (let byte = 0; byte < 256; byte++) {
    const pair = at(byte >> 4) + at(byte & 15);
    pairs.push(pair.length === 2 ? pair : "");
  }
  return pairs;
};
const NIBBLE_PAIRS = packedPairs(NIBBLE_CHARS, "\0");
const HEX_PAIRS = packedPairs(HEX_CHARS, "F");
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** what Rust's `str::parse::<u8>` accepts */
const isU8 = (text: string) => {
  let i = text.charCodeAt(0) === 43 ? 1 : 0;
  if (i === text.length) {
    return false;
  }
  let value = 0;
  for (; i < text.length; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) {
      return false;
    }
    value = value * 10 + digit;
    if (value > 255) {
      return false;
    }
  }
  return true;
};

const toNode = (
  tag: string,
  attrs: Record<string, string>,
  content: BinaryNode["content"],
): BinaryNode => ({ tag, attrs, content });

class Reader {
  private pos = 0;
  private readonly buf: Uint8Array;
  private readonly raw: Buffer;

  constructor(raw: Buffer) {
    this.buf = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    this.raw = raw;
  }

  byte(): number {
    const pos: number = this.pos;
    const value = this.buf[pos];
    this.pos = pos + 1;
    if (value === undefined) {
      throw new Error("Unexpected end of node");
    }
    return value;
  }

  private int(bytes: number): number {
    let value = 0;
    for (let i = 0; i < bytes; i++) {
      value = value * 256 + this.byte();
    }
    return value;
  }

  private bytes(length: number): Buffer {
    const start: number = this.pos;
    const end = start + length;
    if (end > this.buf.length) {
      throw new Error("Unexpected end of node");
    }
    this.pos = end;
    return this.raw.subarray(start, end);
  }

  private text(length: number): string {
    const { buf } = this;
    const start: number = this.pos;
    const end = start + length;
    if (end > buf.length) {
      throw new Error("Unexpected end of node");
    }
    this.pos = end;
    for (let i = start; i < end; i++) {
      if ((buf[i] ?? 0) > 0x7f) {
        return utf8.decode(buf.subarray(start, end));
      }
    }
    return this.raw.toString("latin1", start, end);
  }

  private binaryLength(tag: number): number {
    if (tag === BINARY_8) {
      return this.byte();
    }
    if (tag === BINARY_20) {
      return this.int(3) & 0xfffff;
    }
    return this.int(4);
  }

  private listSize(tag: number): number {
    if (tag === LIST_EMPTY) {
      return 0;
    }
    if (tag === LIST_8) {
      return this.byte();
    }
    if (tag === LIST_16) {
      return this.int(2);
    }
    throw new Error(`Invalid list tag ${tag}`);
  }

  private packed(tag: number): string {
    const head = this.byte();
    const pairs = tag === HEX_8 ? HEX_PAIRS : NIBBLE_PAIRS;
    let out = "";
    for (let left = head & 0x7f; left > 0; left--) {
      const byte = this.byte();
      const pair = pairs[byte];
      if (!pair) {
        throw new Error(`Invalid packed byte ${byte}`);
      }
      out += pair;
    }
    return head & 0x80 ? out.slice(0, -1) : out;
  }

  private jid(user: string | undefined, server: string, device: number) {
    if (!user) {
      return server;
    }
    return device > 0 ? `${user}:${device}@${server}` : `${user}@${server}`;
  }

  /** an attribute value, tag or string body; undefined for LIST_EMPTY */
  string(): string | undefined {
    return this.stringOf(this.byte());
  }

  private stringOf(tag: number): string | undefined {
    if (tag > LIST_EMPTY && tag < DICTIONARY_0) {
      return SINGLE_BYTE_TOKENS[tag];
    }
    if (tag === LIST_EMPTY) {
      return undefined;
    }
    if (tag === BINARY_8 || tag === BINARY_20 || tag === BINARY_32) {
      return this.text(this.binaryLength(tag));
    }
    if (tag === NIBBLE_8 || tag === HEX_8) {
      return this.packed(tag);
    }
    if (tag === JID_PAIR) {
      const user = this.string();
      const server = KNOWN_SERVERS.get(this.string() ?? "");
      if (!server) {
        throw new Error("JID_PAIR with an unknown server");
      }
      return this.jid(user, server, 0);
    }
    if (tag === AD_JID) {
      const domain = this.byte();
      const device = this.byte();
      const user = this.string();
      if (user === undefined) {
        throw new Error("AD_JID without a user");
      }
      return this.jid(user, adServer(domain), device);
    }
    if (tag === INTEROP_JID || tag === FB_JID) {
      const user = this.string();
      if (user === undefined) {
        throw new Error("JID without a user");
      }
      const device = this.int(2);
      const expected = tag === INTEROP_JID ? "interop" : "msgr";
      if (tag === INTEROP_JID) {
        this.int(2);
      }
      if (this.string() !== expected) {
        throw new Error(`Invalid ${expected} JID`);
      }
      return this.jid(user, expected, device);
    }
    if (tag >= DICTIONARY_0 && tag <= DICTIONARY_3) {
      const token = DOUBLE_BYTE_TOKENS[tag - DICTIONARY_0]?.[this.byte()];
      if (token === undefined) {
        throw new Error(`Invalid token ${tag}`);
      }
      return token;
    }
    throw new Error(`Invalid token ${tag}`);
  }

  node(depth = 0): BinaryNode {
    if (depth >= MAX_DEPTH) {
      throw new Error("Node nesting too deep");
    }
    const size = this.listSize(this.byte());
    if (!size) {
      throw new Error("Invalid node");
    }
    const tag = this.string();
    if (tag === undefined) {
      throw new Error("Invalid node");
    }

    const attrs: Record<string, string> = {};
    for (let left = (size - 1) >> 1; left > 0; left--) {
      const key = this.string();
      if (key === undefined) {
        throw new Error("Attribute key is not a string");
      }
      // eslint-disable-next-line no-restricted-syntax -- attrs is the protocol's open map; a Map would cost every reader
      attrs[key] = this.string() ?? "";
    }
    if (size % 2) {
      return toNode(tag, attrs, undefined);
    }

    const contentTag = this.byte();
    if (contentTag === LIST_8 || contentTag === LIST_16) {
      const content: BinaryNode[] = [];
      for (let left = this.listSize(contentTag); left > 0; left--) {
        content.push(this.node(depth + 1));
      }
      return toNode(tag, attrs, content);
    }
    if (
      contentTag === BINARY_8 ||
      contentTag === BINARY_20 ||
      contentTag === BINARY_32
    ) {
      return toNode(tag, attrs, this.bytes(this.binaryLength(contentTag)));
    }
    return toNode(tag, attrs, this.stringOf(contentTag));
  }
}

const adServer = (domain: number) => {
  if (domain === 0) {
    return PN_SERVER;
  }
  if (domain === 1) {
    return "lid";
  }
  if (domain === 129) {
    return "hosted.lid";
  }
  if (domain === 128 || (domain & 129) === 128) {
    return "hosted";
  }
  throw new Error(`Invalid AD_JID domain ${domain}`);
};

/** decodes a decrypted frame: its flag byte, then the node, inflated if the flag says so */
export const decodeBinaryNode = (frame: Uint8Array): BinaryNode => {
  if (!frame.length) {
    throw new Error("Empty frame");
  }
  let body = Buffer.from(frame.buffer, frame.byteOffset + 1, frame.length - 1);
  if ((frame[0] ?? 0) & FLAG_COMPRESSED) {
    body = inflateSync(body, { maxOutputLength: MAX_INFLATED });
  }
  return new Reader(body).node();
};

type AttrValue = string | number | boolean | bigint | null | undefined;

const isAttrs = (value: unknown): value is Record<string, AttrValue> =>
  typeof value === "object" && value !== null;

const isPresent = (value: unknown) => value !== undefined && value !== null;

class Writer {
  private pos = 0;
  private raw: Buffer = Buffer.allocUnsafeSlow(4096);
  private buf: Uint8Array = new Uint8Array(this.raw.buffer);

  reset() {
    this.pos = 0;
  }

  written(): Buffer {
    return this.raw.subarray(0, this.pos);
  }

  private reserve(bytes: number) {
    const needed = this.pos + bytes;
    if (needed <= this.buf.length) {
      return;
    }
    const grown = Buffer.allocUnsafeSlow(Math.max(this.buf.length * 2, needed));
    const buf = new Uint8Array(grown.buffer);
    buf.set(this.buf.subarray(0, this.pos));
    this.raw = grown;
    this.buf = buf;
  }

  byte(value: number) {
    this.reserve(1);
    const pos: number = this.pos;
    // eslint-disable-next-line no-restricted-syntax
    this.buf[pos] = value;
    this.pos = pos + 1;
  }

  private int(value: number, bytes: number) {
    for (let shift = (bytes - 1) * 8; shift >= 0; shift -= 8) {
      this.byte((value >>> shift) & 0xff);
    }
  }

  private binaryLength(length: number) {
    if (length < 256) {
      this.byte(BINARY_8);
      this.byte(length);
    } else if (length < 1 << 20) {
      this.byte(BINARY_20);
      this.int(length, 3);
    } else {
      this.byte(BINARY_32);
      this.int(length, 4);
    }
  }

  bytes(bytes: Uint8Array) {
    this.binaryLength(bytes.length);
    this.reserve(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  private text(text: string, length: number) {
    this.binaryLength(length);
    this.reserve(length);
    this.raw.write(text, this.pos, length, "utf8");
    this.pos += length;
  }

  private packed(text: string, tag: number) {
    this.byte(tag);
    this.byte(((text.length + 1) >> 1) | (text.length % 2 ? 0x80 : 0));
    for (let i = 0; i < text.length; i += 2) {
      const high = nibbleOf(text.charCodeAt(i));
      const low = i + 1 < text.length ? nibbleOf(text.charCodeAt(i + 1)) : 15;
      this.byte((high << 4) | low);
    }
  }

  list(size: number) {
    if (size === 0) {
      this.byte(LIST_EMPTY);
    } else if (size < 256) {
      this.byte(LIST_8);
      this.byte(size);
    } else if (size <= 0xffff) {
      this.byte(LIST_16);
      this.int(size, 2);
    } else {
      throw new Error(`List too long (${size})`);
    }
  }

  string(text: string) {
    if (!text.length) {
      this.byte(BINARY_8);
      this.byte(0);
      return;
    }
    if (text.length > PACKED_MAX) {
      this.text(text, Buffer.byteLength(text));
      return;
    }
    const token = TOKENS.get(text);
    if (token !== undefined) {
      if (token > 0xff) {
        this.byte(DICTIONARY_0 + (token >> 8) - 1);
      }
      this.byte(token & 0xff);
      return;
    }
    if (isNibble(text)) {
      this.packed(text, NIBBLE_8);
      return;
    }
    if (isHex(text)) {
      this.packed(text, HEX_8);
      return;
    }
    const length = Buffer.byteLength(text);
    if (length > PACKED_MAX || length > MAX_JID_LENGTH || !this.jid(text)) {
      this.text(text, length);
    }
  }

  /** writes `text` as a JID if it has an @; mirrors skid-signal's parse_jid_meta */
  private jid(text: string): boolean {
    const at = text.indexOf("@");
    if (at < 0) {
      return false;
    }
    const rawServer = text.slice(at + 1);
    const server = KNOWN_SERVERS.get(rawServer);
    let user = text.slice(0, at);
    let device: number | undefined;
    const colon = user.indexOf(":");
    if (colon >= 0 && isU8(user.slice(colon + 1))) {
      device = Number(user.slice(colon + 1));
      user = user.slice(0, colon);
    }
    const underscore = user.indexOf("_");
    if (underscore >= 0 && isU8(user.slice(underscore + 1))) {
      user = user.slice(0, underscore);
    }
    if (
      server === PN_SERVER ||
      server === "hosted" ||
      server === "hosted.lid"
    ) {
      const dot = user.lastIndexOf(".");
      if (dot >= 0 && isU8(user.slice(dot + 1))) {
        user = user.slice(0, dot);
      }
    }
    const domain = server === undefined ? undefined : AD_DOMAINS.get(server);
    if (device !== undefined && domain !== undefined) {
      this.byte(AD_JID);
      this.byte(domain);
      this.byte(device);
      this.string(user);
    } else {
      this.byte(JID_PAIR);
      if (user) {
        this.string(user);
      } else {
        this.byte(LIST_EMPTY);
      }
      this.string(server ?? rawServer);
    }
    return true;
  }

  node(node: BinaryNode, depth = 0) {
    if (depth >= MAX_DEPTH) {
      throw new Error("Node nesting too deep");
    }
    if (typeof node.tag !== "string") {
      throw new Error("node.tag must be a string");
    }
    const { attrs: given }: { attrs: unknown } = node;
    const attrs = isAttrs(given) ? given : {};
    const pairs: string[] = [];
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (!isPresent(value)) {
        continue;
      }
      pairs.push(key, typeof value === "string" ? value : String(value));
    }
    const { content } = node;
    const hasContent = isPresent(content);
    this.list(1 + pairs.length + (hasContent ? 1 : 0));
    this.string(node.tag);
    for (const text of pairs) {
      this.string(text);
    }
    if (!hasContent) {
      return;
    }
    if (typeof content === "string") {
      this.string(content);
    } else if (Array.isArray(content)) {
      this.list(content.length);
      for (const child of content) {
        this.node(child, depth + 1);
      }
    } else if (content instanceof Uint8Array) {
      this.bytes(content);
    } else {
      throw new Error("node.content must be an array, Uint8Array or string");
    }
  }
}

const nibbleOf = (code: number) => {
  if (code >= 65) {
    return code - 55;
  }
  return code >= 48 ? code - 48 : code - 35;
};

const isNibble = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 48 || code > 57) && code !== 45 && code !== 46) {
      return false;
    }
  }
  return true;
};

const isHex = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 48 || code > 57) && (code < 65 || code > 70)) {
      return false;
    }
  }
  return true;
};

const scratch = new Writer();

/**
 * Encodes a node, with its flag byte, into a buffer that is reused by the next
 * call; for callers that consume it right away, like the Noise socket.
 */
export const encodeBinaryNodeInto = (node: BinaryNode): Buffer => {
  scratch.reset();
  scratch.byte(0);
  scratch.node(node);
  return scratch.written();
};

export const encodeBinaryNode = (node: BinaryNode): Buffer =>
  Buffer.from(encodeBinaryNodeInto(node));
