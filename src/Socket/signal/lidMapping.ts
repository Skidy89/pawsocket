import {
  HOSTED_LID_SERVER,
  HOSTED_SERVER,
  jidDecode,
  jidEncode,
  KeyedMutex,
  LID_SERVER,
  S_WHATSAPP_NET,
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
  // phoneNumberCreatedAt = 0
  old?: boolean;
}
export interface LidPnUpdate {
  lid: string;
  pn: string;
  source: LidPnSource;
}
type WritePolicy = "if-new" | "if-new-or-conflict" | "unless-current";

const POLICY: Partial<Record<LidPnSource, WritePolicy>> = {
  usync: "if-new-or-conflict",
  "pn-sharing-fetch": "if-new-or-conflict",
  "peer-pn-message": "if-new",
  "peer-lid-message": "if-new",
  "recipient-latest-lid": "unless-current",
  "migration-sync-latest": "unless-current",
  "migration-sync-old": "unless-current",
  "blocklist-active": "unless-current",
  "blocklist-inactive": "unless-current",
};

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

export class LidMappingd {
  onConflict?: (pn: string, source: LidPnSource) => void;
  onIdentityChange?: (pn: string, oldLid: string, newLid: string) => void;
  onUpdate?: (updates: LidPnUpdate[]) => void;
  OnSuccess?: (source: LidPnSource, pairs: LidPnPair[]) => void;
}

export class LidMapping {
  private readonly lock = new KeyedMutex();
  constructor(
    private readonly keys: SignalKeyStore,
    private readonly opts: LidMappingd,
  ) {}
  async learnMany(pairs: LidPnPair[], source: LidPnSource) {
    if (!pairs.length) return Promise.resolve<LidPnUpdate[]>([]);
    const d = await this.lock.run("lid-mapping", () =>
      this.write(pairs, source),
    );
    this.opts.OnSuccess?.(source, pairs);
    return d;
  }
  async learn(lid: string, pn: string, source: LidPnSource) {
    const d = await this.learnMany([{ lid, pn }], source);
    if (!Array.isArray(d) || !d.length) return undefined;
    return d.length > 0;
  }
  async getLid(pn: string) {
    const user = pnUser(pn);
    if (!user) return undefined;
    const lid = await this.read(pnKey(user));
    return lid ? jidEncode(lid, LID_SERVER, jidDecode(pn)?.device) : undefined;
  }
  async getPn(lid: string) {
    const user = lidUser(lid);
    if (!user) return undefined;
    const pn = await this.read(lidKey(user));
    return pn
      ? jidEncode(pn, S_WHATSAPP_NET, jidDecode(lid)?.device)
      : undefined;
  }
  async getPns(lids: readonly string[]) {
    const users = lids.map(lidUser);
    const stored = await this.keys.get(
      "lid-mapping",
      users.filter((user): user is string => !!user).map(lidKey),
    );
    const out: Record<string, string> = {};
    lids.forEach((lid, i) => {
      const user = users[i];
      const pn = user ? stored[lidKey(user)] : undefined;
      if (pn) out[lid] = jidEncode(pn, S_WHATSAPP_NET, jidDecode(lid)?.device);
    });
    return out;
  }

  private async read(id: string) {
    return (await this.keys.get("lid-mapping", [id]))[id];
  }
  private async write(pairs: readonly LidPnPair[], source: LidPnSource) {
    const policy = POLICY[source] ?? "if-new";
    const normalizedPairs = pairs.flatMap(({ lid, pn, old }) => {
      const l = lidUser(lid);
      const p = pnUser(pn);
      return l && p
        ? [{ lid: l, pn: p, old: !!old || ALWAYS_OLD.has(source) }]
        : [];
    });
    if (!Array.isArray(normalizedPairs) || !normalizedPairs.length) return [];
    const stored = await this.keys.get("lid-mapping", [
      ...normalizedPairs.map(({ lid }) => lidKey(lid)),
      ...normalizedPairs.map(({ pn }) => pnKey(pn)),
    ]);
    // is this lid old?
    const previous = normalizedPairs
      .map(({ lid }) => stored[lidKey(lid)])
      .filter((pn): pn is string => !!pn && !(pnKey(pn) in stored));
    if (previous.length) {
      Object.assign(
        stored,
        await this.keys.get("lid-mapping", previous.map(pnKey)),
      );
    }
    const data: Record<string, string | null> = {};
    const get = (id: string) =>
      id in data ? (data[id] ?? undefined) : stored[id];
    const updates: LidPnUpdate[] = [];
    for (const { lid, pn, old } of normalizedPairs) {
      const knowpn = get(pnKey(pn));
      const knownLid = get(lidKey(lid));
      const isNew = !knowpn;
      const isCurrent = knowpn === lid;
      const isConflict = !isNew && !isCurrent;
      const isAllowed =
        policy === "if-new-or-conflict"
          ? isNew || isConflict
          : policy === "unless-current"
            ? !isCurrent
            : isNew;
      if (!isAllowed) {
        if (policy === "if-new" && isConflict && knowpn !== pn) {
          this.opts.onConflict?.(pn, source);
        }
        continue;
      }
      data[lidKey(lid)] = pn;
      if (knowpn && knowpn !== pn && get(pnKey(knowpn)) === lid) {
        data[pnKey(knowpn)] = null;
      }
      if (!old || !knownLid) {
        data[pnKey(pn)] = lid;
        if (knownLid && knownLid !== lid && !NO_IDENTITY_CHANGE.has(source)) {
          this.opts.onIdentityChange?.(
            jidEncode(pn, S_WHATSAPP_NET),
            jidEncode(knownLid, LID_SERVER),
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
      await this.keys.set({ "lid-mapping": data });
      this.opts.onUpdate?.(updates);
    }
    return updates;
  }
}
