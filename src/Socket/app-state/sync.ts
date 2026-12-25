import type { BinaryNode } from "@skidy89/signal-protocol";
import * as proto from "../../../WAProto";
import {
  downloadMedia,
  getBinaryContent,
  getChild,
  getChildren,
  jidDecode,
  KeyedMutex,
  longToNumber,
  S_WHATSAPP_NET,
  TimeMs,
  toError,
} from "../../utils";
import { pairFrom, type LidPnPair, type LidPnSource } from "../lid";
import { normalizeMessageContent } from "../messages/content";
import type { IncomingMessage } from "../messages/types";
import type { Socket } from "../socket";
import { Backoff } from "../transport/backoff";
import { toChange, type AppStateChange } from "./changes";
import {
  APP_STATE_COLLECTIONS,
  isAppStateCollection,
  type AppStateCollection,
} from "./collections";
import type { EncryptedMutation, Mutation } from "./crypto";
import {
  AppStateError,
  AppStateServerError,
  MissingAppStateKeyError,
} from "./errors";
import {
  applyPatch,
  applySnapshot,
  buildPatch,
  findEntry,
  type OutgoingStep,
  type Step,
} from "./patches";
import { AppStateStore, newVersion } from "./store";

/** a collection that still has more after this many answers is left for the next sync */
const MAX_ROUNDS = 100;
/** how long after logging in our phone may take to share its keys before we ask */
const KEY_SHARE_WAIT_MS = 15_000;
const CONFLICT = 409;
const { REMOVE } = proto.SyncdMutation_SyncdOperation;
const { APP_STATE_SYNC_KEY_REQUEST, APP_STATE_SYNC_KEY_SHARE } =
  proto.Message_ProtocolMessage_Type;

type Changes = Map<AppStateCollection, Mutation[]>;

interface Run {
  left: Set<AppStateCollection>;
  /** what we still have to upload */
  pending: Changes;
  failed: Map<AppStateCollection, Error>;
  restarted: Set<AppStateCollection>;
}

const errorOf = (name: AppStateCollection, node: BinaryNode) => {
  if (node.attrs["type"] !== "error") {
    return undefined;
  }
  const { code, text } = getChild(node, "error")?.attrs ?? {};
  return new AppStateServerError(name, Number(code) || 0, text);
};

const patchesOf = (node: BinaryNode) =>
  getChildren(getChild(node, "patches"), "patch")
    .map((child) => {
      const bytes = getBinaryContent(child);
      if (!bytes) {
        throw new AppStateError("App state patch without content");
      }
      const patch = proto.SyncdPatch.decode(bytes);
      return { patch, version: longToNumber(patch.version?.version) };
    })
    .toSorted((a, b) => a.version - b.version);

/** leaves out what was removed only to be set again with another key */
const withoutMoves = (mutations: readonly EncryptedMutation[]) => {
  const set = new Set<string>();
  for (const { operation, index } of mutations) {
    if (operation !== REMOVE) {
      set.add(JSON.stringify(index));
    }
  }
  return mutations.filter(
    ({ operation, index }) =>
      operation !== REMOVE || !set.has(JSON.stringify(index)),
  );
};

/** Keeps the collections in step with our other devices. */
export class AppStateSync {
  readonly store: AppStateStore;
  private readonly locks = new KeyedMutex();
  /** to be synced in the background by a run that hasn't started */
  private readonly queued = new Set<AppStateCollection>();
  /** waiting for a key */
  private readonly blocked = new Set<AppStateCollection>();
  /** keys we asked for on this connection */
  private readonly requested = new Set<string>();
  private readonly backoff = new Backoff(TimeMs.Hour);
  private keyTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly sock: Socket) {
    this.store = new AppStateStore(sock);
  }

  get isIdle() {
    return this.locks.isIdle;
  }

  /** once logged in: gets what changed while we were away */
  async start() {
    const keyIds = await this.store.keyIds();
    if (keyIds.length) {
      this.schedule(APP_STATE_COLLECTIONS);
      return;
    }
    // a phone that just linked us is about to share them
    clearTimeout(this.keyTimer);
    if (this.sock.state !== "open") {
      return;
    }
    this.keyTimer = setTimeout(
      () => this.schedule(APP_STATE_COLLECTIONS),
      KEY_SHARE_WAIT_MS,
    );
  }

  stop() {
    clearTimeout(this.keyTimer);
    clearTimeout(this.retryTimer);
    this.requested.clear();
    this.backoff.reset();
  }

  /** resolves once these are up to date, or rejects with the first that failed */
  async sync(names: readonly AppStateCollection[] = APP_STATE_COLLECTIONS) {
    return this.locks.run("sync", async () =>
      this.runOrThrow(names, new Map()),
    );
  }

  /** resolves once the server has taken the changes */
  async push(changes: Changes) {
    return this.locks.run("sync", async () =>
      this.runOrThrow([...changes.keys()], changes),
    );
  }

  /** the value an index has, as far as we are synced */
  async read(
    name: AppStateCollection,
    index: readonly string[],
  ): Promise<proto.SyncActionValue | undefined> {
    const current = await this.store.version(name);
    if (!current) {
      return undefined;
    }
    const keys = await this.store.allKeys();
    const found = await findEntry(this.store, name, current, keys, index);
    return (
      found &&
      proto.SyncActionValue.decode(Buffer.from(found.entry.value, "base64"))
    );
  }

  /** the server has these versions now */
  async announced(collections: readonly { name: string; version: number }[]) {
    const behind: AppStateCollection[] = [];
    for (const { name, version } of collections) {
      if (!isAppStateCollection(name)) {
        continue;
      }
      const current = await this.store.version(name);
      if (current && current.version >= version) {
        continue;
      }
      behind.push(name);
    }
    this.schedule(behind);
  }

  /** takes the keys our phone shares, and answers our other devices who ask for them */
  async receive({ key, message }: IncomingMessage) {
    const protocol = normalizeMessageContent(message)?.protocolMessage;
    if (!protocol || !key.fromMe) {
      return;
    }
    if (protocol.type === APP_STATE_SYNC_KEY_SHARE) {
      await this.addKeys(protocol.appStateSyncKeyShare?.keys ?? []);
    } else if (protocol.type === APP_STATE_SYNC_KEY_REQUEST) {
      this.shareKeys(
        key.senderJid,
        protocol.appStateSyncKeyRequest?.keyIds ?? [],
      ).catch((error: unknown) => this.sock.reportError(error));
    }
  }

  private async addKeys(keys: readonly proto.Message_AppStateSyncKey[]) {
    const added = await this.store.addKeys(keys);
    if (!added) {
      return;
    }
    this.sock.logger?.log("[APP-STATE] got", added, "keys");
    clearTimeout(this.keyTimer);
    const { length } = await this.store.keyIds();
    this.schedule(length === added ? APP_STATE_COLLECTIONS : [...this.blocked]);
  }

  private async shareKeys(
    device: string,
    asked: readonly proto.Message_AppStateSyncKeyId[],
  ) {
    try {
      const ids = asked.flatMap(({ keyId }) =>
        keyId?.length ? [keyId.toString("hex")] : [],
      );
      if (!ids.length) {
        return;
      }
      const found = await this.store.readKeys(ids);
      await this.sock.sending.sendPeer([device], {
        protocolMessage: {
          type: APP_STATE_SYNC_KEY_SHARE,
          appStateSyncKeyShare: {
            // without `keyData` it says that we don't have it either
            keys: ids.map((id) => ({
              keyId: { keyId: Buffer.from(id, "hex") },
              keyData: found.get(id),
            })),
          },
        },
      });
    } catch (error) {
      this.sock.logger?.warn(
        "[APP-STATE] keys not shared with",
        device,
        toError(error).message,
      );
    }
  }

  private async requestKeys({ keyIds }: MissingAppStateKeyError) {
    const missing = keyIds.filter((id) => !this.requested.has(id));
    if (!missing.length) {
      return;
    }
    for (const id of missing) {
      this.requested.add(id);
    }
    const { sending } = this.sock;
    try {
      await sending.sendPeer(await sending.ownDevices(), {
        protocolMessage: {
          type: APP_STATE_SYNC_KEY_REQUEST,
          appStateSyncKeyRequest: {
            keyIds: missing.map((id) => ({ keyId: Buffer.from(id, "hex") })),
          },
        },
      });
    } catch (error) {
      for (const id of missing) {
        this.requested.delete(id);
      }
      this.sock.logger?.warn(
        "[APP-STATE] keys not asked for",
        toError(error).message,
      );
    }
  }

  /** syncs in the background; what is asked for before it starts goes along */
  private schedule(names: readonly AppStateCollection[]) {
    const isScheduled = this.queued.size > 0;
    for (const name of names) {
      this.queued.add(name);
    }
    if (isScheduled || !this.queued.size) {
      return;
    }
    this.locks
      .run("sync", async () => {
        const queued = [...this.queued];
        this.queued.clear();
        // once closed, logging in again syncs everything
        if (this.sock.state !== "open") {
          return;
        }
        this.handleFailures(await this.run(queued, new Map()));
      })
      .catch((error: unknown) => this.sock.reportError(error));
  }

  private handleFailures(failed: ReadonlyMap<AppStateCollection, Error>) {
    if (!failed.size) {
      this.backoff.reset();
      return;
    }
    const retryable: AppStateCollection[] = [];
    for (const [name, error] of failed) {
      this.sock.logger?.warn("[APP-STATE]", name, error.message);
      if (error instanceof MissingAppStateKeyError) {
        continue;
      }
      if (error instanceof AppStateServerError && error.isFatal) {
        continue;
      }
      if (error instanceof AppStateError) {
        this.sock.reportError(error);
      } else {
        retryable.push(name);
      }
    }
    if (!retryable.length || this.sock.state !== "open") {
      return;
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(
      () => this.schedule(retryable),
      this.backoff.next(),
    );
  }

  private async runOrThrow(
    names: readonly AppStateCollection[],
    pending: Changes,
  ) {
    const failed = await this.run(names, pending);
    for (const error of failed.values()) {
      throw error;
    }
  }

  /** asks for the collections until there is no more; resolves with those that failed */
  private async run(names: readonly AppStateCollection[], pending: Changes) {
    const run: Run = {
      left: new Set(names),
      pending,
      failed: new Map(),
      restarted: new Set(),
    };
    for (let round = 0; round < MAX_ROUNDS && run.left.size; round++) {
      // each round starts from what the one before stored
      await this.runOnce(run);
    }
    for (const name of run.left) {
      run.failed.set(name, new Error(`${name} didn't finish syncing`));
    }
    return run.failed;
  }

  private async runOnce(run: Run) {
    const uploads = new Map<AppStateCollection, OutgoingStep>();
    const nodes: BinaryNode[] = [];
    for (const name of run.left) {
      const node = await this.buildRequest(name, run.pending, uploads).catch(
        (error: unknown) => {
          this.fail(run, name, error);
          return undefined;
        },
      );
      if (node) {
        nodes.push(node);
      } else {
        run.left.delete(name);
      }
    }
    if (!nodes.length) {
      return;
    }

    const answers = new Map<string | undefined, BinaryNode>();
    const response = await this.sock
      .query({
        tag: "iq",
        attrs: {
          to: S_WHATSAPP_NET,
          type: "set",
          xmlns: "w:sync:app:state",
        },
        content: [{ tag: "sync", attrs: {}, content: nodes }],
      })
      .catch((error: unknown) => {
        for (const name of run.left) {
          this.fail(run, name, error);
        }
        return undefined;
      });
    if (!response) {
      return;
    }
    for (const node of getChildren(getChild(response, "sync"))) {
      answers.set(node.attrs["name"], node);
    }
    for (const name of run.left) {
      try {
        const answer = answers.get(name);
        if (!answer) {
          throw new Error(`The server left out ${name}`);
        }
        const isDone = await this.take(name, answer, run, uploads.get(name));
        if (isDone) {
          run.left.delete(name);
        }
      } catch (error) {
        await this.recover(run, name, error);
      }
    }
  }

  private fail(run: Run, name: AppStateCollection, error: unknown) {
    run.left.delete(name);
    run.failed.set(name, toError(error));
  }

  /** what doesn't add up is fetched anew, once; for what we can't read we ask for keys */
  private async recover(run: Run, name: AppStateCollection, error: unknown) {
    if (error instanceof MissingAppStateKeyError) {
      this.blocked.add(name);
      this.requestKeys(error).catch((requestError: unknown) =>
        this.sock.reportError(requestError),
      );
    } else if (error instanceof AppStateError && !run.restarted.has(name)) {
      this.sock.logger?.warn("[APP-STATE] starting over:", error.message);
      run.restarted.add(name);
      await this.store
        .forget(name)
        .catch((storeError: unknown) => this.fail(run, name, storeError));
      return;
    }
    this.fail(run, name, error);
  }

  /** `undefined` if there is nothing to upload after all */
  private async buildRequest(
    name: AppStateCollection,
    pending: Changes,
    uploads: Map<AppStateCollection, OutgoingStep>,
  ): Promise<BinaryNode | undefined> {
    const current = await this.store.version(name);
    const changes = pending.get(name);
    let content: BinaryNode[] | undefined;
    // without a version we first have to know what there is
    if (current && changes) {
      const device = jidDecode(this.sock.auth.creds.me?.id)?.device ?? 0;
      const step = await buildPatch(this.store, name, current, changes, device);
      if (!step) {
        return undefined;
      }
      uploads.set(name, step);
      content = [{ tag: "patch", attrs: {}, content: step.patch }];
    }
    const version = current?.version ?? 0;
    return {
      tag: "collection",
      attrs: {
        name,
        version: String(version),
        return_snapshot: String(version === 0),
      },
      content,
    };
  }

  /** resolves with whether the collection is done */
  private async take(
    name: AppStateCollection,
    node: BinaryNode,
    run: Run,
    upload: OutgoingStep | undefined,
  ): Promise<boolean> {
    const error = errorOf(name, node);
    if (error && error.code !== CONFLICT) {
      throw error;
    }
    const hasMore = node.attrs["has_more_patches"] !== undefined;
    if (upload && !error) {
      await this.store.save(name, upload.version, upload.entries);
      run.pending.delete(name);
      return !hasMore;
    }

    const before = await this.store.version(name);
    let current = before;
    const snapshot = await this.readSnapshot(node);
    if (snapshot) {
      const step = await applySnapshot(this.store, name, snapshot);
      await this.commit(name, step, true);
      current = step.version;
    }
    for (const { patch, version } of patchesOf(node)) {
      current ??= newVersion();
      if (version <= current.version) {
        continue;
      }
      // a patch starts from what the one before left
      patch.mutations = await this.readMutations(patch);
      const step = await applyPatch(this.store, name, current, patch);
      await this.commit(name, step, false);
      current = step.version;
    }
    // without anything new, asking again would only give the same answer
    if (current === before) {
      if (error) {
        throw error;
      }
      // it is empty, which we have to remember to be able to add to it
      if (!current) {
        await this.store.save(name, newVersion(), new Map());
      }
    }
    this.blocked.delete(name);
    return !hasMore && !run.pending.has(name);
  }

  private async readSnapshot(node: BinaryNode) {
    const bytes = getBinaryContent(getChild(node, "snapshot"));
    if (!bytes?.length) {
      return undefined;
    }
    return proto.SyncdSnapshot.decode(
      await this.download(proto.ExternalBlobReference.decode(bytes)),
    );
  }

  /** a patch with many changes has them in a file */
  private async readMutations(patch: proto.SyncdPatch) {
    if (!patch.externalMutations) {
      return patch.mutations;
    }
    const bytes = await this.download(patch.externalMutations);
    return proto.SyncdMutations.decode(bytes).mutations;
  }

  private async download(reference: proto.ExternalBlobReference) {
    return downloadMedia(reference, "md-app-state", this.sock.config.proxy);
  }

  private async commit(
    name: AppStateCollection,
    { version, entries, mutations }: Step,
    isSnapshot: boolean,
  ) {
    await this.store.save(name, version, entries);
    const changes = withoutMoves(mutations).map(toChange);
    await this.learn(changes);
    this.sock.logger?.log(
      "[APP-STATE]",
      name,
      "at version",
      version.version,
      "changes:",
      changes.length,
    );
    if (!changes.length) {
      return;
    }
    try {
      this.sock.emit("app-state", { collection: name, isSnapshot, changes });
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  /** what the socket itself has a use for */
  private async learn(changes: readonly AppStateChange[]) {
    const contacts: LidPnPair[] = [];
    const chats: LidPnPair[] = [];
    let salt: Buffer | undefined;
    let pushName: string | undefined;
    for (const { action, index, value, isRemoval } of changes) {
      if (isRemoval) {
        continue;
      }
      if (action.type === "contact") {
        const pair = pairFrom(action.lid, action.jid);
        if (pair) {
          contacts.push(pair);
        }
      } else if (action.type === "push-name") {
        pushName = action.name;
      } else if (index[0] === "pnForLidChat") {
        const pair = pairFrom(index[1], value.pnForLidChatAction?.pnJid);
        if (pair) {
          chats.push(pair);
        }
      } else if (index[0] === "nct_salt_sync") {
        salt = value.nctSaltSyncAction?.salt;
      }
    }
    try {
      await this.learnPairs(contacts, "contact-sync");
      await this.learnPairs(chats, "pn-for-lid-chat-sync");
      if (salt?.length) {
        await this.sock.tcTokens.storeNctSalt(salt);
      }
      if (pushName) {
        await this.setOwnName(pushName);
      }
    } catch (error) {
      this.sock.reportError(error);
    }
  }

  private async learnPairs(pairs: readonly LidPnPair[], source: LidPnSource) {
    if (pairs.length) {
      await this.sock.lidMapping.learnMany(pairs, source);
    }
  }

  async setOwnName(name: string) {
    const { me } = this.sock.auth.creds;
    if (!me || me.name === name) {
      return;
    }
    await this.sock.updateCreds({ me: { id: me.id, name, lid: me.lid } });
  }
}
