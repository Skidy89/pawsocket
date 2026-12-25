import { sha256 } from "../crypto";
import {
  jidDecode,
  jidNormalizedUser,
  TimeMs,
  unixTimestampSeconds,
  type DeviceList,
} from "../utils";
import { SavedCache } from "./saved-cache";
import type { Socket } from "./socket";

const MAX_CACHED_USERS = 5_000;
const DAY_SECONDS = TimeMs.Day / 1000;
const REFRESH_AFTER_SECONDS = 28 * DAY_SECONDS;

type DeviceLookup = Promise<Map<string, DeviceList>>;

export const hashDevices = (jids: Iterable<string>) => {
  const names = Array.from(jids, (jid) => {
    const { user = "", device = 0, server = "" } = jidDecode(jid) ?? {};
    return `${user}.0:${device}@${server}`;
  }).toSorted();
  const hash = sha256(Buffer.from(names.join("")));
  return `2:${hash.subarray(0, 6).toString("base64")}`;
};

const needsRefresh = (
  { devices, ts, expectedTs, checkedAt }: DeviceList,
  now: number,
) => {
  if (now - checkedAt < DAY_SECONDS) {
    return false;
  }
  if (expectedTs !== undefined && expectedTs > (ts ?? 0)) {
    return true;
  }
  const since =
    devices.length > 1 ? Math.min(ts ?? checkedAt, checkedAt) : checkedAt;
  return now - since >= REFRESH_AFTER_SECONDS;
};

export class DeviceLists {
  private readonly cache: SavedCache<DeviceList> | undefined;
  private readonly pending = new Map<string, DeviceLookup>();

  constructor(private readonly sock: Socket) {
    const { keys } = sock.auth;
    this.cache = sock.config.features.has("OptimalCache")
      ? new SavedCache<DeviceList>({
          max: MAX_CACHED_USERS,
          storage: {
            read: async (ids) => keys.get("device-list", ids),
            write: async (records) =>
              keys.set({ "device-list": Object.fromEntries(records) }),
          },
          onError: (error) => sock.reportError(error),
        })
      : undefined;
  }

  async get(jids: readonly string[]): Promise<Map<string, readonly string[]>> {
    const users = [...new Set(jids.map(jidNormalizedUser))];
    const known =
      (await this.cache?.getMany(users)) ?? new Map<string, DeviceList>();
    const now = unixTimestampSeconds();
    const lists = new Map<string, readonly string[]>();
    const waiting = new Map<string, DeviceLookup>();
    const missing: string[] = [];
    for (const user of users) {
      const list = known.get(user);
      if (list && this.cache?.isTrusted(user) && !needsRefresh(list, now)) {
        lists.set(user, list.devices);
        continue;
      }
      const lookup = this.pending.get(user);
      if (lookup) {
        waiting.set(user, lookup);
      } else {
        missing.push(user);
      }
    }
    if (missing.length) {
      const lookup = this.lookUp(missing, known);
      for (const user of missing) {
        waiting.set(user, lookup);
      }
    }
    await Promise.all(new Set(waiting.values()));
    await Promise.all(
      Array.from(waiting, async ([user, lookup]) => {
        const list = (await lookup).get(user);
        if (list) {
          lists.set(user, list.devices);
        }
      }),
    );
    return lists;
  }

  async invalidate(jids: readonly string[]) {
    for (const jid of jids) {
      this.forget(jidNormalizedUser(jid));
    }
    await this.cache?.flush();
  }

  /** asks for these users' lists again, in full, if they are kept at all */
  async refresh(jids: readonly string[]) {
    await this.invalidate(jids);
    if (this.cache) {
      await this.get(jids);
    }
  }

  async remove(
    jids: readonly string[],
    devices: readonly string[],
    ts: number | undefined,
  ) {
    const users = jids.map(jidNormalizedUser);
    for (const user of users) {
      this.pending.delete(user);
    }
    const { cache } = this;
    if (!cache) {
      return;
    }
    const known = await cache.getMany(users);
    const removed = new Set(devices.map((jid) => jidDecode(jid)?.device ?? 0));
    for (const user of users) {
      const list = cache.peek(user) ?? known.get(user);
      const canEdit =
        list &&
        ts !== undefined &&
        ts >= (list.ts ?? 0) &&
        removed.size > 0 &&
        !removed.has(0);
      if (!canEdit) {
        this.forget(user);
        continue;
      }
      cache.set(user, {
        devices: list.devices.filter(
          (jid) => !removed.has(jidDecode(jid)?.device ?? 0),
        ),
        ts: list.ts,
        expectedTs: list.expectedTs,
        checkedAt: list.checkedAt,
      });
    }
    await cache.flush();
  }

  confirm() {
    this.cache?.confirm();
  }

  release() {
    this.cache?.release();
  }

  disconnect() {
    this.pending.clear();
    this.cache?.disconnect();
  }

  private forget(user: string) {
    this.pending.delete(user);
    this.cache?.delete(user);
  }

  private async lookUp(
    users: readonly string[],
    known: ReadonlyMap<string, DeviceList>,
  ): DeviceLookup {
    const lookup: DeviceLookup = this.fetch(users, known)
      .then(async (lists) => {
        for (const [user, list] of lists) {
          if (this.pending.get(user) === lookup && list.devices.length) {
            this.cache?.setFresh(user, list);
          }
        }
        await this.cache?.flush();
        return lists;
      })
      .finally(() => {
        for (const user of users) {
          if (this.pending.get(user) === lookup) {
            this.pending.delete(user);
          }
        }
      });
    for (const user of users) {
      this.pending.set(user, lookup);
    }
    return lookup;
  }

  private async fetch(
    users: readonly string[],
    known: ReadonlyMap<string, DeviceList>,
  ): DeviceLookup {
    const lists = await this.sock.usync.getDeviceLists(
      users.map((id) => {
        const list = known.get(id);
        return {
          id,
          deviceHash: list && hashDevices(list.devices),
          ts: list?.ts,
          expectedTs: list?.expectedTs,
        };
      }),
    );
    const unanswered = users.filter((id) => known.has(id) && !lists.has(id));
    if (unanswered.length) {
      const full = await this.sock.usync.getDeviceLists(
        unanswered.map((id) => ({ id })),
      );
      for (const [id, list] of full) {
        lists.set(id, list);
      }
    }
    return lists;
  }
}
