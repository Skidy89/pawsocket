const FIRST_MS = 1_000;
const DEFAULT_MAX_MS = 15 * 60_000;
const JITTER = 0.1;

export class Backoff {
  private current = FIRST_MS;
  private following = FIRST_MS;

  constructor(private readonly maxMs = DEFAULT_MAX_MS) {}

  next() {
    const delay = this.current;
    this.current = this.following;
    this.following = Math.min(delay + this.following, this.maxMs);
    return Math.round(delay * (1 + JITTER * (2 * Math.random() - 1)));
  }

  reset() {
    this.current = this.following = FIRST_MS;
  }
}
