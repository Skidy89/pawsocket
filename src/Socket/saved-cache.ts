import { randomUUIDv7 } from "bun";
import { LRUCache } from "lru-cache";
import { KeyedMutex, type SavedRecord } from "../utils";

const EPOCH_ID = "epoch";

export interface CacheStorage<V> {
  read(ids: string[]): Promise<Map<string, SavedRecord<V>>>;
  write(records: ReadonlyMap<string, SavedRecord<V> | null>): Promise<void>;
}

export interface SavedCacheOptions<V> {
  max: number;
  storage: CacheStorage<V> | undefined;
  onError: (error: unknown) => void;
}

export class SavedCache<V extends object> {
  private readonly memory: LRUCache<string, V>;
  private readonly checked = new Set<string>();
  private readonly unsaved = new Map<string, number>();
  private readonly writes = new KeyedMutex();
  private epoch: Promise<string> | undefined;
  private version = 0;
  private isConfirmed = false;

  constructor(private readonly options: SavedCacheOptions<V>) {
    this.memory = new LRUCache<string, V>({
      maxSize: options.max,
      sizeCalculation: () => 1,
    });
  }

  confirm() {
    this.isConfirmed = true;
  }

  disconnect() {
    this.isConfirmed = false;
    this.checked.clear();
    if (!this.options.storage) {
      this.memory.clear();
    }
  }

  /** frees the memory of what can be read again from the storage */
  release() {
    if (this.unsaved.size) {
      return;
    }
    this.version++;
    this.memory.clear();
  }

  isTrusted(id: string) {
    return this.isConfirmed || this.checked.has(id);
  }

  peek(id: string): V | undefined {
    return this.memory.get(id);
  }

  async getMany(ids: readonly string[]): Promise<Map<string, V>> {
    const found = new Map<string, V>();
    const missing: string[] = [];
    for (const id of ids) {
      const value = this.memory.get(id);
      if (value) {
        found.set(id, value);
      } else if (!this.unsaved.has(id)) {
        missing.push(id);
      }
    }
    const { storage, onError } = this.options;
    if (!storage || !missing.length) {
      return found;
    }

    const { version } = this;
    try {
      const epoch = await this.loadEpoch(storage);
      const stored = await storage.read(missing);
      for (const id of missing) {
        const current = this.memory.get(id);
        const record = stored.get(id);
        if (current) {
          found.set(id, current);
        } else if (
          version === this.version &&
          record?.value &&
          record.epoch === epoch
        ) {
          this.memory.set(id, record.value);
          found.set(id, record.value);
        }
      }
    } catch (error) {
      onError(error);
    }
    return found;
  }

  setFresh(id: string, value: V) {
    this.checked.add(id);
    this.set(id, value);
  }

  set(id: string, value: V) {
    this.memory.set(id, value);
    this.markUnsaved(id);
  }

  delete(id: string) {
    this.memory.delete(id);
    this.checked.delete(id);
    this.markUnsaved(id);
  }

  async flush(): Promise<void> {
    const { storage, onError } = this.options;
    if (!storage || !this.unsaved.size) {
      return;
    }
    return this.writes.run("write", async () => {
      try {
        await this.save(storage);
      } catch (error) {
        onError(error);
      }
    });
  }

  async clear() {
    const epoch = randomUUIDv7();
    this.version++;
    this.memory.clear();
    this.checked.clear();
    this.epoch = Promise.resolve(epoch);
    const { storage } = this.options;
    if (!storage) {
      return;
    }
    await this.writes.run("write", async () =>
      storage.write(new Map([[EPOCH_ID, { epoch, value: undefined }]])),
    );
  }

  private markUnsaved(id: string) {
    this.version++;
    if (this.options.storage) {
      this.unsaved.set(id, this.version);
    }
  }

  private async save(storage: CacheStorage<V>) {
    const epoch = await this.loadEpoch(storage);
    const saving = new Map(this.unsaved);
    if (!saving.size) {
      return;
    }
    const records = new Map<string, SavedRecord<V> | null>();
    for (const id of saving.keys()) {
      const value = this.memory.peek(id);
      records.set(id, value ? { epoch, value } : null);
    }
    await storage.write(records);
    for (const [id, version] of saving) {
      if (this.unsaved.get(id) === version) {
        this.unsaved.delete(id);
      }
    }
  }

  private async loadEpoch(storage: CacheStorage<V>): Promise<string> {
    if (this.epoch) {
      return this.epoch;
    }
    const read = async () => {
      const stored = await storage.read([EPOCH_ID]);
      return stored.get(EPOCH_ID)?.epoch ?? "";
    };
    const loading = read().catch((error: unknown) => {
      if (this.epoch === loading) {
        this.epoch = undefined;
      }
      throw error;
    });
    this.epoch = loading;
    return loading;
  }
}
