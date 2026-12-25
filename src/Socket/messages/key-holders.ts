import { jidDecode, KeyedMutex } from "../../utils";
import type { Socket } from "../socket";

type Holders = Map<string, boolean>;

const INDEX = "groups";

export class SenderKeyHolders {
  private readonly groups = new Map<string, Holders>();
  private readonly unsaved = new Set<string>();
  private readonly writes = new KeyedMutex();
  private loading: Promise<void> | undefined;

  constructor(private readonly sock: Socket) {}

  async get(group: string): Promise<ReadonlyMap<string, boolean> | undefined> {
    await this.load();
    return this.groups.get(group);
  }

  async reset(group: string) {
    await this.load();
    this.groups.delete(group);
    await this.write([group]);
    this.groups.set(group, new Map());
  }

  add(group: string, devices: Iterable<string>) {
    const holders = this.groups.get(group);
    if (!holders) {
      return;
    }
    for (const device of devices) {
      holders.set(device, true);
      this.unsaved.add(group);
    }
  }

  async save(group: string) {
    if (this.unsaved.has(group)) {
      await this.tryWrite([group]);
    }
  }

  async forget(group: string) {
    await this.load();
    if (this.groups.delete(group)) {
      await this.tryWrite([group]);
    }
  }

  async shareAgain(group: string, device: string) {
    await this.load();

    const holders = this.groups.get(group);
    if (!holders?.get(device)) {
      return;
    }

    holders.set(device, false);
    await this.tryWrite([group]);
  }

  async replaceFor(users: readonly string[]) {
    await this.load();
    const names = new Set(users.map((jid) => jidDecode(jid)?.user));
    const changed: string[] = [];
    for (const [group, holders] of this.groups) {
      if ([...holders.keys()].some((jid) => names.has(jidDecode(jid)?.user))) {
        this.groups.delete(group);
        changed.push(group);
      }
    }
    await this.tryWrite(changed);
  }

  private async load(): Promise<void> {
    this.loading ??= this.read().catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }

  private async read() {
    const { keys } = this.sock.auth;
    const index = await keys.get("sender-key-holders", [INDEX]);
    const groups = Object.keys(index.get(INDEX) ?? {});
    if (!groups.length) {
      return;
    }
    const saved = await keys.get("sender-key-holders", groups);
    for (const [group, holders] of saved) {
      this.groups.set(group, new Map(Object.entries(holders)));
    }
  }

  private async tryWrite(groups: readonly string[]) {
    if (!groups.length) {
      return;
    }
    try {
      await this.write(groups);
    } catch (error) {
      for (const group of groups) {
        this.unsaved.add(group);
      }
      this.sock.reportError(error);
    }
  }

  private async write(groups: readonly string[]): Promise<void> {
    return this.writes.run(INDEX, async () => {
      const index = Object.fromEntries(
        Array.from(this.groups.keys(), (group) => [group, true]),
      );
      const records = new Map<string, Record<string, boolean> | null>([
        [INDEX, index],
      ]);
      for (const group of groups) {
        const holders = this.groups.get(group);
        records.set(group, holders ? Object.fromEntries(holders) : null);
        this.unsaved.delete(group);
      }
      await this.sock.auth.keys.set({
        "sender-key-holders": Object.fromEntries(records),
      });
    });
  }
}
