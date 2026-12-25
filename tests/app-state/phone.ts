import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import Long from "long";
import { proto } from "../../src/defaults";
import { getBinaryContent, getChild, getChildren } from "../../src/utils";

const { SET, REMOVE } = proto.SyncdMutation_SyncdOperation;

const hkdf = (key: Buffer, info: string, length: number) =>
  Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), info, length));

const hmac = (key: Buffer, ...parts: Buffer[]) =>
  createHmac("sha256", key).update(Buffer.concat(parts)).digest();

const be64 = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
};

export interface Key {
  id: Buffer;
  data: Buffer;
}

export const newKey = (epoch: number, device = 0): Key => {
  const id = Buffer.alloc(6);
  id.writeUInt16BE(device, 0);
  id.writeUInt32BE(epoch, 2);
  return { id, data: randomBytes(32) };
};

const expand = ({ data }: Key) => {
  const all = hkdf(data, "WhatsApp Mutation Keys", 160);
  const part = (n: number) => all.subarray(n * 32, n * 32 + 32);
  return {
    index: part(0),
    cipher: part(1),
    value: part(2),
    snapshot: part(3),
    patch: part(4),
  };
};

const valueMacOf = (
  key: Key,
  operation: proto.SyncdMutation_SyncdOperation | undefined,
  content: Buffer,
) => {
  const length = Buffer.alloc(8);
  length[7] = 1 + key.id.length;
  return createHmac("sha512", expand(key).value)
    .update(Buffer.from([operation === SET ? 1 : 2]))
    .update(key.id)
    .update(content)
    .update(length)
    .digest()
    .subarray(0, 32);
};

const addTo = (hash: Buffer, mac: Buffer, sign: 1 | -1) => {
  const expanded = hkdf(mac, "WhatsApp Patch Integrity", 128);
  const out = Buffer.alloc(128);
  for (let i = 0; i < 128; i += 2) {
    out.writeUInt16LE(
      (hash.readUInt16LE(i) + sign * expanded.readUInt16LE(i) + 65536) % 65536,
      i,
    );
  }
  return out;
};

export interface Change {
  index: string[];
  value?: proto.SyncActionValue;
  /** removes it, as it was set with `key` */
  remove?: boolean;
  key?: Key;
}

/**
 * The server and the phone in one, for one collection. Its crypto is written
 * from WhatsApp Web's sources with `node:crypto`, apart from the library's.
 */
export class Phone {
  version = 0;
  hash: Buffer = Buffer.alloc(128);
  readonly entries = new Map<string, proto.SyncdRecord>();
  readonly patches: { version: number; bytes: Buffer }[] = [];
  readonly files = new Map<string, Uint8Array>();
  readonly keys = new Map<string, Key>();
  requests: BinaryNode[] = [];
  /** patches per answer */
  pageSize = Infinity;
  /** runs before the next upload is looked at */
  beforeUpload: (() => void) | undefined;

  constructor(
    readonly collection: string,
    public key: Key,
  ) {
    this.use(key);
  }

  use(key: Key) {
    this.keys.set(key.id.toString("hex"), key);
    this.key = key;
  }

  get share(): proto.Message_AppStateSyncKeyShare {
    return {
      keys: Array.from(this.keys.values(), ({ id, data }) => ({
        keyId: { keyId: id },
        keyData: {
          keyData: data,
          fingerprint: { rawId: 1, currentIndex: 0, deviceIndexes: [0, 1] },
          timestamp: Long.fromNumber(Date.now()),
        },
      })),
    };
  }

  private encrypt({ index, value, remove, key = this.key }: Change) {
    const operation = remove ? REMOVE : SET;
    const { cipher, index: indexKey } = expand(key);
    const indexBytes = Buffer.from(JSON.stringify(index));
    const iv = randomBytes(16);
    const aes = createCipheriv("aes-256-cbc", cipher, iv);
    const content = Buffer.concat([
      iv,
      aes.update(
        proto.SyncActionData.encode({
          index: indexBytes,
          value: value ?? {},
          version: 1,
          padding: Buffer.alloc(0),
        }).finish(),
      ),
      aes.final(),
    ]);
    return {
      operation,
      record: {
        index: { blob: hmac(indexKey, indexBytes) },
        value: {
          blob: Buffer.concat([content, valueMacOf(key, operation, content)]),
        },
        keyId: { id: key.id },
      },
    };
  }

  private apply(mutations: readonly proto.SyncdMutation[]) {
    let { hash } = this;
    for (const { operation, record } of mutations) {
      const mac = record!.index!.blob!.toString("base64");
      const old = this.entries.get(mac);
      if (old) {
        hash = addTo(hash, old.value!.blob!.subarray(-32), -1);
      }
      if (operation === REMOVE) {
        if (!old) {
          throw new Error("Removes what isn't there");
        }
        this.entries.delete(mac);
      } else {
        hash = addTo(hash, record!.value!.blob!.subarray(-32), 1);
        this.entries.set(mac, record!);
      }
    }
    this.hash = hash;
    this.version++;
  }

  private snapshotMac(key: Key) {
    return hmac(
      expand(key).snapshot,
      this.hash,
      be64(this.version),
      Buffer.from(this.collection),
    );
  }

  private patchMac(
    key: Key,
    snapshotMac: Buffer,
    mutations: readonly proto.SyncdMutation[],
  ) {
    return hmac(
      expand(key).patch,
      snapshotMac,
      ...mutations.map(({ record }) => record!.value!.blob!.subarray(-32)),
      be64(this.version),
      Buffer.from(this.collection),
    );
  }

  /** another device changes something */
  change(
    changes: Change[],
    {
      external = false,
      tamper,
    }: { external?: boolean; tamper?: (patch: proto.SyncdPatch) => void } = {},
  ) {
    const mutations = changes.map((change) => this.encrypt(change));
    this.apply(mutations);
    const snapshotMac = this.snapshotMac(this.key);
    const patch: proto.SyncdPatch = {
      version: { version: Long.fromNumber(this.version) },
      mutations: external ? undefined : mutations,
      externalMutations: external
        ? this.file(proto.SyncdMutations.encode({ mutations }).finish())
        : undefined,
      snapshotMac,
      patchMac: this.patchMac(this.key, snapshotMac, mutations),
      keyId: { id: this.key.id },
    };
    tamper?.(patch);
    this.add(patch);
  }

  private add(patch: proto.SyncdPatch) {
    this.patches.push({
      version: this.version,
      bytes: Buffer.from(proto.SyncdPatch.encode(patch).finish()),
    });
  }

  private file(bytes: Uint8Array): proto.ExternalBlobReference {
    const directPath = `/file/${this.files.size}`;
    this.files.set(directPath, bytes);
    return { directPath };
  }

  private snapshot() {
    return this.file(
      proto.SyncdSnapshot.encode({
        version: { version: Long.fromNumber(this.version) },
        records: [...this.entries.values()],
        mac: this.snapshotMac(this.key),
        keyId: { id: this.key.id },
      }).finish(),
    );
  }

  /** everything that is set now, read as another device would */
  read() {
    return Array.from(this.entries.values(), (record) => {
      const key = this.keys.get(record.keyId!.id!.toString("hex"))!;
      const blob = record.value!.blob!;
      const content = blob.subarray(0, -32);
      expectSame(blob.subarray(-32), valueMacOf(key, SET, content));
      const { cipher, index } = expand(key);
      const aes = createDecipheriv(
        "aes-256-cbc",
        cipher,
        content.subarray(0, 16),
      );
      const data = proto.SyncActionData.decode(
        Buffer.concat([aes.update(content.subarray(16)), aes.final()]),
      );
      expectSame(record.index!.blob!, hmac(index, data.index!));
      return {
        index: JSON.parse(data.index!.toString()) as string[],
        value: data.value!,
      };
    });
  }

  private takeUpload(bytes: Buffer) {
    const patch = proto.SyncdPatch.decode(bytes);
    const mutations = patch.mutations ?? [];
    this.apply(mutations);
    const key = this.keys.get(patch.keyId!.id!.toString("hex"))!;
    expectSame(patch.snapshotMac!, this.snapshotMac(key));
    expectSame(
      patch.patchMac!,
      this.patchMac(key, patch.snapshotMac!, mutations),
    );
    patch.version = { version: Long.fromNumber(this.version) };
    this.add(patch);
  }

  answer(request: BinaryNode): BinaryNode {
    const sync = getChild(request, "sync");
    return {
      tag: "iq",
      attrs: { type: "result" },
      content: [
        {
          tag: "sync",
          attrs: {},
          content: getChildren(sync, "collection").map((node) =>
            node.attrs["name"] === this.collection
              ? this.answerCollection(node)
              : { tag: "collection", attrs: { name: node.attrs["name"]! } },
          ),
        },
      ],
    };
  }

  private answerCollection(node: BinaryNode): BinaryNode {
    this.requests.push(node);
    const name = this.collection;
    const upload = getBinaryContent(getChild(node, "patch"));
    if (upload) {
      this.beforeUpload?.();
      this.beforeUpload = undefined;
    }
    const from = Number(node.attrs["version"]);
    if (upload && from === this.version) {
      this.takeUpload(upload);
      return {
        tag: "collection",
        attrs: { name, version: String(this.version) },
      };
    }
    const attrs: Record<string, string> = {
      name,
      version: String(this.version),
    };
    const content: BinaryNode[] = [];
    if (upload) {
      attrs["type"] = "error";
      content.push({ tag: "error", attrs: { code: "409", text: "conflict" } });
    }
    if (node.attrs["return_snapshot"] === "true" && this.version) {
      content.push({
        tag: "snapshot",
        attrs: {},
        content: proto.ExternalBlobReference.encode(this.snapshot()).finish(),
      });
    } else {
      const newer = this.patches.filter(({ version }) => version > from);
      const page = newer.slice(0, this.pageSize);
      if (page.length < newer.length) {
        attrs["has_more_patches"] = "true";
      }
      if (page.length) {
        content.push({
          tag: "patches",
          attrs: {},
          content: page.map(({ bytes }) => ({
            tag: "patch",
            attrs: {},
            content: bytes,
          })),
        });
      }
    }
    return { tag: "collection", attrs, content };
  }
}

const expectSame = (actual: Buffer, expected: Buffer) => {
  if (!actual.equals(expected)) {
    throw new Error("Wrong MAC");
  }
};
