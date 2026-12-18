const FIRST_MS = 1_000;
const MAX_MS = 15 * 60_000;
const JITTER = 0.1;

export class Backoff {
  private current = FIRST_MS;
  private following = FIRST_MS;

  next() {
    const delay = this.current;
    this.current = this.following;
    this.following = Math.min(delay + this.following, MAX_MS);
    return Math.round(delay * (1 + JITTER * (2 * Math.random() - 1)));
  }

  reset() {
    this.current = this.following = FIRST_MS;
  }
}
