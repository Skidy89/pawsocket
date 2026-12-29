import {
  jidDecode,
  KeyedMutex,
  unixTimestampSeconds,
  type SavedSenderKeyState,
} from "../../utils";
import type { Socket } from "../socket";
import {
  asRotationReason,
  hasNewIdentity,
  type RotationReason,
  type SenderKeyState,
} from "./sender-key-rotation";

const INDEX = "groups";
const VERSION = 2;

const toSaved = (state: SenderKeyState): SavedSenderKeyState => ({
  v: VERSION,
  keyId: state.keyId,
  ts: state.ts,
  rotate: state.rotate,
  holders: Object.fromEntries(state.holders),
});

const fromSaved = (saved: unknown): SenderKeyState | undefined => {
  if (
    typeof saved !== "object" ||
    saved === null ||
    !("v" in saved) ||
    saved.v !== VERSION
  ) {
    return undefined;
  }
  const holders = new Map<string, string | false>();
  if (
    "holders" in saved &&
    typeof saved.holders === "object" &&
    saved.holders !== null
  ) {
    for (const device of Object.keys(saved.holders)) {
      const identity: unknown = Reflect.get(saved.holders, device);
      if (typeof identity === "string" || identity === false) {
        holders.set(device, identity);
      }
    }
  }
  return {
    keyId:
      "keyId" in saved && typeof saved.keyId === "number" ? saved.keyId : null,
    ts: "ts" in saved && typeof saved.ts === "number" ? saved.ts : 0,
    rotate: "rotate" in saved ? asRotationReason(saved.rotate) : undefined,
    holders,
  };
};

export class SenderKeyHolders {
  private readonly groups = new Map<string, SenderKeyState>();
  private readonly unsaved = new Set<string>();
  private readonly writes = new KeyedMutex();
  private loading: Promise<void> | undefined;

  constructor(private readonly sock: Socket) {}

  async get(group: string): Promise<SenderKeyState | undefined> {
    await this.load();
    return this.groups.get(group);
  }

  async reset(group: string) {
    await this.load();
    this.groups.set(group, {
      keyId: null,
      ts: unixTimestampSeconds(),
      rotate: undefined,
      holders: new Map(),
    });
    await this.write([group]);
  }

  useKey(group: string, keyId: number | undefined): boolean {
    const state = this.groups.get(group);
    if (!state || keyId === undefined || state.keyId === keyId) {
      return false;
    }
    const isUnexpected = state.keyId !== null;
    if (isUnexpected) {
      this.sock.logger?.warn(
        "[SENDER-KEY] key changed under its record in",
        group,
        "sender-key-id-mismatch",
      );
      state.holders.clear();
      state.ts = unixTimestampSeconds();
    }
    state.keyId = keyId;
    this.unsaved.add(group);
    return isUnexpected;
  }

  add(group: string, identities: ReadonlyMap<string, string>) {
    const state = this.groups.get(group);
    if (!state) {
      return;
    }
    for (const [device, identity] of identities) {
      state.holders.set(device, identity);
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

    const holders = this.groups.get(group)?.holders;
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
    for (const [group, state] of this.groups) {
      if (
        !state.rotate &&
        [...state.holders.keys()].some((jid) => names.has(jidDecode(jid)?.user))
      ) {
        changed.push(group);
      }
    }
    await this.requestRotation(changed, "sender-key-rotation-requested");
  }

  async seeIdentity(devices: readonly string[], identityKey: Uint8Array) {
    await this.load();
    const changed: string[] = [];
    for (const [group, state] of this.groups) {
      if (
        !state.rotate &&
        devices.some((device) =>
          hasNewIdentity(state.holders.get(device), identityKey),
        )
      ) {
        changed.push(group);
      }
    }
    await this.requestRotation(changed, "sender-key-identity-changed");
  }

  private async requestRotation(groups: string[], reason: RotationReason) {
    if (!groups.length) {
      return;
    }
    for (const group of groups) {
      const state = this.groups.get(group);
      if (state) {
        state.rotate = reason;
      }
    }
    this.sock.logger?.log(
      "[SENDER-KEY] new key on next message for",
      groups.length,
      "groups:",
      reason,
    );
    await this.tryWrite(groups);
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
    for (const [group, record] of saved) {
      const state = fromSaved(record);
      if (state) {
        this.groups.set(group, state);
      }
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
      const records = new Map<
        string,
        Record<string, boolean> | SavedSenderKeyState | null
      >([[INDEX, index]]);
      for (const group of groups) {
        const state = this.groups.get(group);
        records.set(group, state ? toSaved(state) : null);
        this.unsaved.delete(group);
      }
      await this.sock.auth.keys.set({
        "sender-key-holders": Object.fromEntries(records),
      });
    });
  }
}
