import { inspect } from "node:util";

export class Logger {
  constructor(private readonly debug = false) {}

  private write(level: string, color: number, ...args: unknown[]) {
    if (!this.debug) return;

    const timestamp = new Date().toISOString().slice(11, 23);

    const message = args
      .map((value) =>
        inspect(value, {
          colors: true,
          depth: 5,
          compact: true,
          breakLength: Infinity,
          maxArrayLength: Infinity,
          maxStringLength: Infinity,
        }),
      )
      .join(" ");

    console.log(
      `\x1b[90m[${timestamp}]\x1b[0m \x1b[${color}m${level.padEnd(5)}\x1b[0m ${message}`,
    );
  }

  log(...args: unknown[]) {
    this.write("INFO", 36, ...args);
  }

  warn(...args: unknown[]) {
    this.write("WARN", 33, ...args);
  }

  error(...args: unknown[]) {
    this.write("ERROR", 31, ...args);
  }

  debugLog(...args: unknown[]) {
    this.write("DEBUG", 90, ...args);
  }
}
