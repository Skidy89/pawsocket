import { inspect } from "node:util";

export const logUnhandledError = (error: Error) =>
  console.error("[pawsocket] unhandled error:", error);

export type LogLevel = "debug" | "info" | "warn" | "error";

export const LOG_LEVELS: readonly LogLevel[] = [
  "debug",
  "info",
  "warn",
  "error",
];

export interface LogEntry {
  level: LogLevel;
  message: string;
  data: readonly unknown[];
}

export type LogSink = (entry: LogEntry) => void;

const COLORS: Record<LogLevel, number> = {
  debug: 90,
  info: 36,
  warn: 33,
  error: 31,
};

const inspectValue = (value: unknown) =>
  inspect(value, {
    colors: true,
    depth: 5,
    compact: true,
    breakLength: Infinity,
    maxArrayLength: Infinity,
    maxStringLength: Infinity,
  });

export const consoleSink: LogSink = ({ level, message, data }) => {
  const timestamp = new Date().toISOString().slice(11, 23);
  const text = [message, ...data.map(inspectValue)].join(" ");
  console.log(
    `\x1b[90m[${timestamp}]\x1b[0m \x1b[${COLORS[level]}m${level.toUpperCase().padEnd(5)}\x1b[0m ${text}`,
  );
};

export class Logger {
  private readonly threshold: number;

  constructor(
    level: LogLevel = "debug",
    private readonly sink: LogSink = consoleSink,
  ) {
    this.threshold = LOG_LEVELS.indexOf(level);
  }

  private write(level: LogLevel, message: string, data: readonly unknown[]) {
    if (LOG_LEVELS.indexOf(level) < this.threshold) {
      return;
    }
    try {
      this.sink({ level, message, data });
    } catch (error) {
      console.error("[pawsocket] logger failed:", error);
    }
  }

  log(message: string, ...data: unknown[]) {
    this.write("info", message, data);
  }

  warn(message: string, ...data: unknown[]) {
    this.write("warn", message, data);
  }

  error(message: string, ...data: unknown[]) {
    this.write("error", message, data);
  }

  debugLog(message: string, ...data: unknown[]) {
    this.write("debug", message, data);
  }
}
