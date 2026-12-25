export interface KeepAliveOptions {
  idleMs: number;
  deadMs: number;
  isBusy: () => boolean;
  ping: () => void;
  onDead: () => void;
}

export class KeepAlive {
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private deadTimer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  constructor(private readonly options: KeepAliveOptions) {}

  start() {
    this.stop();
    this.running = true;
    this.scheduleIdle();
  }

  stop() {
    this.running = false;
    clearTimeout(this.idleTimer);
    this.clearDead();
  }

  received() {
    if (!this.running) {
      return;
    }
    this.clearDead();
    this.scheduleIdle();
  }

  expectReply() {
    if (!this.running) {
      return;
    }
    this.deadTimer ??= setTimeout(() => {
      this.stop();
      this.options.onDead();
    }, this.options.deadMs);
  }

  private clearDead() {
    clearTimeout(this.deadTimer);
    this.deadTimer = undefined;
  }

  private scheduleIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(
      () => {
        this.scheduleIdle();
        if (!this.options.isBusy()) {
          this.options.ping();
        }
      },
      this.options.idleMs * (1 + Math.random()),
    );
  }
}
