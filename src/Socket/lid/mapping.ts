import { LRUCache } from "lru-cache";
import {
  HOSTED_LID_SERVER,
  HOSTED_SERVER,
  jidDecode,
  jidEncode,
  KeyedMutex,
  LID_SERVER,
  S_WHATSAPP_NET,
  toError,
  type SignalKeyStore,
} from "../../utils";

export type LidPnSource =
  | "blocklist-active"
  | "blocklist-inactive"
  | "contact-notification"
  | "contact-sync"
  | "create-or-replace-display-names"
  | "device-notification"
  | "history-msg-handler"
  | "history-sync-chunk"
  | "history-sync-worker"
  | "migration-sync-latest"
  | "migration-sync-old"
  | "newsletter-followers"
  | "own-account"
  | "peer-lid-message"
  | "peer-pn-message"
  | "pn-for-lid-chat-sync"
  | "pn-sharing-fetch"
  | "process-phone-number-mapping"
  | "query-privacy-disallowed-list"
  | "recipient-latest-lid"
  | "report-to-admin"
  | "status-receipt"
  | "usync"
  | "voip-lid";

export interface LidPnPair {
  lid: string;
  pn: string;
  /** an earlier LID of this number: stored, but never as its current one */
  old?: boolean;
}

export interface LidPnUpdate {
  lid: string;
  pn: string;
  source: LidPnSource;
}
/** pairs read from one stanza, with the place they came from */
export interface Extracted {
  source: LidPnSource;
  pairs: LidPnPair[];
}

type WritePolicy =
  "new" | "new-or-refresh" | "new-or-conflict" | "unless-current";

const policyOf = (source: LidPnSource): WritePolicy => {
  switch (source) {
    case "usync":
    case "pn-sharing-fetch":
    case "own-account":
      return "new-or-conflict";
    case "peer-pn-message":
    case "peer-lid-message":
      return "new";
    case "recipient-latest-lid":
    case "migration-sync-latest":
    case "migration-sync-old":
    case "blocklist-active":
    case "blocklist-inactive":
      return "unless-current";
    case "contact-notification":
    case "contact-sync":
    case "create-or-replace-display-names":
    case "device-notification":
    case "history-msg-handler":
    case "history-sync-chunk":
    case "history-sync-worker":
    case "newsletter-followers":
    case "pn-for-lid-chat-sync":
    case "process-phone-number-mapping":
    case "query-privacy-disallowed-list":
    case "report-to-admin":
    case "status-receipt":
    case "voip-lid":
    default:
      return "new-or-refresh";
  }
};

const canWrite = (
  policy: WritePolicy,
  isNew: boolean,
  isCurrent: boolean,
): boolean => {
  switch (policy) {
    case "new":
    case "new-or-refresh":
      return isNew;
    case "new-or-conflict":
      return isNew || !isCurrent;
    case "unless-current":
    default:
      return !isCurrent;
  }
};

const MAX_CACHED_USERS = 20_000;
const NOT_STORED = "";

const lidKey = (user: string) => `lid:${user}`;
const pnKey = (user: string) => `pn:${user}`;
const LID_SERVERS = new Set([LID_SERVER, HOSTED_LID_SERVER]);
const PN_SERVERS = new Set([S_WHATSAPP_NET, "c.us", HOSTED_SERVER]);
const ALWAYS_OLD = new Set<LidPnSource>([
  "migration-sync-old",
  "blocklist-inactive",
]);
const NO_IDENTITY_CHANGE = new Set<LidPnSource>([
  "history-msg-handler",
  "history-sync-chunk",
  "history-sync-worker",
  "blocklist-active",
  "blocklist-inactive",
]);

export const lidUser = (jid: string | undefined) => {
  const decoded = jidDecode(jid);
  return decoded?.user && LID_SERVERS.has(decoded.server)
    ? decoded.user
    : undefined;
};
export const pnUser = (jid: string | undefined) => {
  const decoded = jidDecode(jid);
  return decoded?.user && PN_SERVERS.has(decoded.server)
    ? decoded.user
    : undefined;
};

const isHosted = (server: string | undefined) =>
  server === HOSTED_SERVER || server === HOSTED_LID_SERVER;

const toLidDevice = (user: string, jid: string) => {
  const { server, device } = jidDecode(jid) ?? {};
  return jidEncode(
    user,
    isHosted(server) ? HOSTED_LID_SERVER : LID_SERVER,
    device,
  );
};

/** the device of `jid`, under the phone number `user` */
const toPnDevice = (user: string, jid: string) => {
  const { server, device } = jidDecode(jid) ?? {};
  return jidEncode(
    user,
    isHosted(server) ? HOSTED_SERVER : S_WHATSAPP_NET,
    device,
  );
};

export interface LidMappingOptions {
  onConflict?: (pn: string, source: LidPnSource) => void;
  onIdentityChange?: (pn: string, oldLid: string, newLid: string) => void;
  onUpdate?: (updates: LidPnUpdate[]) => void;
  onError?: (source: LidPnSource, error: Error) => void;
}

interface UserPair {
  lid: string;
  pn: string;
  old: boolean;
}

const toUserPairs = (pairs: readonly LidPnPair[], source: LidPnSource) => {
  const alwaysOld = ALWAYS_OLD.has(source);
  const users: UserPair[] = [];
  for (const { lid, pn, old } of pairs) {
    const lidPart = lidUser(lid);
    const pnPart = pnUser(pn);
    if (lidPart && pnPart) {
      users.push({ lid: lidPart, pn: pnPart, old: !!old || alwaysOld });
    }
  }
  return users;
};

export class LidMapping {
  private readonly lock = new KeyedMutex();
  private readonly cache = new LRUCache<string, string>({
    maxSize: MAX_CACHED_USERS,
    sizeCalculation: () => 1,
  });
  private version = 0;

  constructor(
    private readonly keys: SignalKeyStore,
    private readonly opts: LidMappingOptions,
  ) {}

  release() {
    this.version++;
    this.cache.clear();
  }

  async learnMany(
    pairs: readonly LidPnPair[],
    source: LidPnSource,
  ): Promise<LidPnUpdate[]> {
    const users = toUserPairs(pairs, source);
    if (users.every((pair) => this.isKnown(pair))) {
      return [];
    }
    return this.lock.run("write", async () => this.write(users, source));
  }

  async learn(lid: string, pn: string, source: LidPnSource) {
    const updates = await this.learnMany([{ lid, pn }], source);
    return updates.length > 0;
  }

  async learnExtracted(extracted: readonly Extracted[]) {
    if (!extracted.length) {
      return;
    }
    await Promise.all(
      extracted.map(async ({ source, pairs }) => {
        try {
          await this.learnMany(pairs, source);
        } catch (error) {
          this.opts.onError?.(source, toError(error));
        }
      }),
    );
  }

  async getLid(pn: string): Promise<string | undefined> {
    const user = pnUser(pn);
    if (!user) {
      return undefined;
    }
    const lid = await this.read(pnKey(user));
    return lid ? toLidDevice(lid, pn) : undefined;
  }

  async getPn(lid: string): Promise<string | undefined> {
    const user = lidUser(lid);
    if (!user) {
      return undefined;
    }
    const pn = await this.read(lidKey(user));
    return pn ? toPnDevice(pn, lid) : undefined;
  }

  async getAlternate(jid: string): Promise<string | undefined> {
    return lidUser(jid) ? this.getPn(jid) : this.getLid(jid);
  }

  async getPns(lids: readonly string[]): Promise<Map<string, string>> {
    const ids: string[] = [];
    for (const lid of lids) {
      const user = lidUser(lid);
      if (user) {
        ids.push(lidKey(user));
      }
    }
    const stored = await this.fetch(ids);
    const out = new Map<string, string>();
    for (const lid of lids) {
      const user = lidUser(lid);
      const pn = user ? stored.get(lidKey(user)) : undefined;
      if (pn) {
        out.set(lid, toPnDevice(pn, lid));
      }
    }
    return out;
  }

  async preload(jids: readonly string[]) {
    const ids = new Set<string>();
    for (const jid of jids) {
      const lid = lidUser(jid);
      const pn = lid ? undefined : pnUser(jid);
      if (lid) {
        ids.add(lidKey(lid));
      } else if (pn) {
        ids.add(pnKey(pn));
      }
    }
    const stored = await this.fetch([...ids]);
    const numbers = new Set<string>();
    for (const [id, user] of stored) {
      if (id.startsWith("lid:")) {
        numbers.add(pnKey(user));
      }
    }
    await this.fetch([...numbers]);
  }

  private isKnown({ lid, pn }: UserPair) {
    return this.cache.get(pnKey(pn)) === lid && !!this.cache.get(lidKey(lid));
  }

  private async read(id: string) {
    const cached = this.cache.get(id);
    if (cached !== undefined) {
      return cached || undefined;
    }
    return (await this.fetch([id])).get(id);
  }

  private async fetch(ids: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const missing: string[] = [];
    for (const id of ids) {
      const cached = this.cache.get(id);
      if (cached === undefined) {
        missing.push(id);
      } else if (cached !== NOT_STORED) {
        found.set(id, cached);
      }
    }
    if (!missing.length) {
      return found;
    }
    const { version } = this;
    const stored = await this.keys.get("lid-mapping", missing);
    for (const id of missing) {
      const user = stored.get(id);
      if (user) {
        found.set(id, user);
      }
      if (version === this.version) {
        this.cache.set(id, user ?? NOT_STORED);
      }
    }
    return found;
  }

  private async store(changed: ReadonlyMap<string, string | null>) {
    try {
      await this.keys.set({ "lid-mapping": Object.fromEntries(changed) });
    } catch (error) {
      this.version++;
      for (const id of changed.keys()) {
        this.cache.delete(id);
      }
      throw error;
    }
    this.version++;
    for (const [id, user] of changed) {
      this.cache.set(id, user ?? NOT_STORED);
    }
  }

  private async load(pairs: readonly UserPair[]) {
    const ids = new Set<string>();
    for (const { lid, pn } of pairs) {
      ids.add(lidKey(lid));
      ids.add(pnKey(pn));
    }
    const stored = await this.fetch([...ids]);
    const entries = new Map<string, string | null>(stored);

    const previous = new Set<string>();
    for (const { lid } of pairs) {
      const pn = entries.get(lidKey(lid));
      if (pn && !ids.has(pnKey(pn))) {
        previous.add(pnKey(pn));
      }
    }
    if (previous.size) {
      const more = await this.fetch([...previous]);
      for (const [id, user] of more) {
        entries.set(id, user);
      }
    }
    return entries;
  }

  private async write(pairs: readonly UserPair[], source: LidPnSource) {
    const policy = policyOf(source);
    const entries = await this.load(pairs);
    const changed = new Map<string, string | null>();
    const set = (id: string, user: string | null) => {
      entries.set(id, user);
      changed.set(id, user);
    };
    const updates: LidPnUpdate[] = [];

    for (const { lid, pn, old } of pairs) {
      const currentLid = entries.get(pnKey(pn));
      const previousPn = entries.get(lidKey(lid));
      const isNew = !previousPn;
      const isCurrent = currentLid === lid;

      if (!canWrite(policy, isNew, isCurrent)) {
        if (policy === "new-or-refresh" && !isCurrent) {
          this.opts.onConflict?.(jidEncode(pn, S_WHATSAPP_NET), source);
        }
        continue;
      }
      const becomesCurrent = !old || !currentLid;
      if (!becomesCurrent && previousPn === pn) {
        continue;
      }

      set(lidKey(lid), pn);
      if (
        previousPn &&
        previousPn !== pn &&
        entries.get(pnKey(previousPn)) === lid
      ) {
        set(pnKey(previousPn), null);
      }
      if (becomesCurrent) {
        set(pnKey(pn), lid);
        if (currentLid && !isCurrent && !NO_IDENTITY_CHANGE.has(source)) {
          this.opts.onIdentityChange?.(
            jidEncode(pn, S_WHATSAPP_NET),
            jidEncode(currentLid, LID_SERVER),
            jidEncode(lid, LID_SERVER),
          );
        }
      }
      updates.push({
        lid: jidEncode(lid, LID_SERVER),
        pn: jidEncode(pn, S_WHATSAPP_NET),
        source,
      });
    }

    if (updates.length) {
      await this.store(changed);
      this.opts.onUpdate?.(updates);
    }
    return updates;
  }
}
