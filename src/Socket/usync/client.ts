import {
  HOSTED_LID_SERVER,
  HOSTED_SERVER,
  isLidJid,
  isPnJid,
  jidDecode,
  jidEncode,
  jidNormalizedUser,
  toError,
  unixTimestampSeconds,
  type DeviceList,
} from "../../utils";
import type { LidPnPair } from "../lid";
import type { Socket } from "../socket";
import { USyncBackoff } from "./backoff";
import { parseUSyncResult } from "./parse";
import { USyncQuery } from "./query";
import type {
  USyncContext,
  USyncEntry,
  USyncMode,
  USyncProtocolName,
  USyncResult,
  USyncUser,
} from "./types";

const CONTACTS_PER_QUERY = 500;
const CONTACT_SYNC_ATTEMPTS = 3;
const CONTACT_SYNC_MAX_RETRY_MS = 10_000;

const normalizeAll = (jids: readonly string[]) => [
  ...new Set(jids.map(jidNormalizedUser)),
];

const failOn = (errors: USyncResult["errors"], name: USyncProtocolName) => {
  const error = errors.get(name);
  if (error) {
    throw new Error(`USync ${name} failed: ${error.code} ${error.text}`);
  }
};

const toPhone = (phone: string) => `+${phone.replaceAll(/\D/g, "")}`;

const pairsOf = ({ id, lid, pn, business }: USyncEntry): LidPnPair[] => {
  if (isPnJid(id)) {
    return id && lid ? [{ lid, pn: id }] : [];
  }
  const number = pn ?? business?.pn;
  return id && isLidJid(id) && number ? [{ lid: id, pn: number }] : [];
};

const toDeviceJids = (
  id: string,
  devices: USyncEntry["devices"],
  onlyIndexed: boolean,
) => {
  const { user, server } = jidDecode(id) ?? { user: "", server: "" };
  const hosted = isLidJid(id) ? HOSTED_LID_SERVER : HOSTED_SERVER;
  const jids: string[] = [];
  for (const device of devices?.deviceList ?? []) {
    const isIndexed =
      device.id === 0 || device.isHosted || device.keyIndex !== undefined;
    if (onlyIndexed && !isIndexed) {
      continue;
    }
    jids.push(jidEncode(user, device.isHosted ? hosted : server, device.id));
  }
  return jids;
};

export class USync {
  readonly backoff: USyncBackoff;

  constructor(private readonly sock: Socket) {
    this.backoff = new USyncBackoff(() => sock.logger);
  }

  async execute(query: USyncQuery): Promise<USyncResult> {
    const stanza = query.build(
      this.sock.messageTagGenerator.generateMessageTag(),
    );
    await this.backoff.waitFor(query);
    const result = parseUSyncResult(await this.sock.query(stanza));
    this.backoff.record(query, result);

    const pairs = result.list.flatMap(pairsOf);
    if (pairs.length) {
      await this.sock.lidMapping.learnExtracted([{ source: "usync", pairs }]);
    }
    return result;
  }

  async getLids(pns: readonly string[]): Promise<Map<string, string>> {
    const lids = new Map<string, string>();
    const ids = normalizeAll(pns);
    if (!ids.length) {
      return lids;
    }
    const { errors, list } = await this.execute(
      new USyncQuery()
        .withContext("background")
        .withLidProtocol()
        .withUsers(ids),
    );
    failOn(errors, "lid");
    for (const { id, lid } of list) {
      if (id && lid) {
        lids.set(id, lid);
      }
    }
    return lids;
  }

  async getDevices(
    jids: readonly string[],
    context: USyncContext = "message",
    onlyIndexed = false,
  ): Promise<Map<string, string[]>> {
    const devices = new Map<string, string[]>();
    const ids = normalizeAll(jids);
    if (!ids.length) {
      return devices;
    }
    const { errors, list } = await this.execute(
      new USyncQuery()
        .withContext(context)
        .withDeviceProtocol()
        .withLidProtocol()
        .withUsers(ids),
    );
    failOn(errors, "devices");
    for (const entry of list) {
      if (entry.id && entry.devices) {
        devices.set(
          entry.id,
          toDeviceJids(entry.id, entry.devices, onlyIndexed),
        );
      }
    }
    return devices;
  }

  async getDeviceLists(
    users: readonly USyncUser[],
  ): Promise<Map<string, DeviceList>> {
    const lists = new Map<string, DeviceList>();
    if (!users.length) {
      return lists;
    }
    const query = new USyncQuery()
      .withContext("message")
      .withDeviceProtocol()
      .withLidProtocol();
    const hashed = new Set<string>();
    for (const user of users) {
      query.withUser(user);
      if (user.id && user.deviceHash !== undefined) {
        hashed.add(user.id);
      }
    }
    const { errors, list } = await this.execute(query);
    failOn(errors, "devices");
    const checkedAt = unixTimestampSeconds();
    for (const { id, devices } of list) {
      if (!id || !devices) {
        continue;
      }
      if (!devices.deviceList?.length && hashed.has(id)) {
        continue;
      }
      lists.set(id, {
        devices: toDeviceJids(id, devices, true),
        ts: devices.keyIndex?.ts,
        expectedTs: devices.keyIndex?.expectedTs,
        checkedAt,
      });
    }
    return lists;
  }

  async findPhones(phones: readonly string[]): Promise<USyncEntry[]> {
    if (!phones.length) {
      return [];
    }
    const query = new USyncQuery()
      .withContactProtocol("lid")
      .withBusinessProtocol()
      .withDisappearingModeProtocol()
      .withUsernameProtocol();
    for (const phone of phones) {
      query.withUser({ phone: toPhone(phone) });
    }
    return this.findContacts(query);
  }

  async findUsername(
    username: string,
    usernameKey?: string,
  ): Promise<USyncEntry | undefined> {
    const [entry] = await this.findContacts(
      new USyncQuery()
        .withContactProtocol("lid")
        .withBusinessProtocol()
        .withUser({ username, usernameKey }),
    );
    return entry;
  }

  async syncContacts(
    jids: readonly string[],
    mode: USyncMode = "query",
  ): Promise<USyncEntry[]> {
    const ids = normalizeAll(jids);
    const entries: USyncEntry[] = [];
    for (let start = 0; start < ids.length; start += CONTACTS_PER_QUERY) {
      const query = await this.buildContactQuery(
        ids.slice(start, start + CONTACTS_PER_QUERY),
        mode,
      );
      const { list } = await this.executeWithRetry(query);
      for (const entry of list) {
        entries.push(entry);
      }
    }
    return entries;
  }

  private async buildContactQuery(ids: readonly string[], mode: USyncMode) {
    const query = new USyncQuery()
      .withContext("background")
      .withMode(mode)
      .withBusinessProtocol()
      .withTextStatusProtocol()
      .withDeviceProtocol()
      .withDisappearingModeProtocol()
      .withLidProtocol()
      .withUsernameProtocol();
    const lids = await Promise.all(
      ids.map(async (id) => this.sock.lidMapping.getLid(id)),
    );
    for (const [index, id] of ids.entries()) {
      query.withUser({ id, lid: lids[index] });
    }
    return query;
  }

  private async executeWithRetry(
    query: USyncQuery,
    attempt = 1,
  ): Promise<USyncResult> {
    try {
      return await this.execute(query);
    } catch (error) {
      if (attempt >= CONTACT_SYNC_ATTEMPTS || this.sock.state !== "open") {
        throw error;
      }
      this.sock.logger?.warn("[USYNC] retrying", toError(error).message);
      await Bun.sleep(Math.random() * CONTACT_SYNC_MAX_RETRY_MS);
      return this.executeWithRetry(query, attempt + 1);
    }
  }

  private async findContacts(query: USyncQuery) {
    const { errors, list } = await this.execute(query);
    failOn(errors, "contact");
    return list.filter(({ contact }) => contact?.type === "in");
  }
}
