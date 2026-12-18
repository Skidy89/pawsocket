export class Logger {
  constructor(private readonly debug = false) {}

  private write(level: string, color: string, ...args: unknown[]) {
    if (!this.debug) return;

    const timestamp = new Date().toLocaleTimeString();

    console.log(
      `%c${timestamp} %c${level}`,
      "color: gray",
      `color: ${color}; font-weight: bold`,
      ...args,
    );
  }

  log(...args: unknown[]) {
    this.write("INFO", "#60a5fa", ...args);
  }

  warn(...args: unknown[]) {
    this.write("WARN", "#facc15", ...args);
  }

  error(...args: unknown[]) {
    this.write("ERROR", "#f87171", ...args);
  }
}
