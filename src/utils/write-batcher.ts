import { setImmediate } from "node:timers/promises";

interface PendingWrite<T> {
  data: T;
  resolve: () => void;
  reject: (error: unknown) => void;
}

export class WriteBatcher<T> {
  private waiting: PendingWrite<T>[] = [];
  private running: Promise<void> | undefined;

  constructor(
    private readonly commit: (items: readonly T[]) => Promise<void>,
  ) {}

  async add(data: T): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ data, resolve, reject });
      this.running ??= this.run();
    });
  }

  async idle() {
    await this.running;
  }

  private async run() {
    while (this.waiting.length) {
      await setImmediate();
      const batch = this.waiting;
      this.waiting = [];
      await this.write(batch);
    }
    this.running = undefined;
  }

  private async write(batch: readonly PendingWrite<T>[]) {
    try {
      await this.commit(batch.map(({ data }) => data));
      for (const { resolve } of batch) {
        resolve();
      }
    } catch (error) {
      const [first, ...others] = batch;
      if (!others.length) {
        // called on its own, so that the item isn't passed along as `this`
        const reject = first?.reject;
        reject?.(error);
        return;
      }
      for (const item of batch) {
        await this.write([item]);
      }
    }
  }
}
