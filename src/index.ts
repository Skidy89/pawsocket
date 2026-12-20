import type { SocketConfig } from "./config";
import { Socket } from "./Socket";

export const makeSocket = (config: SocketConfig = {}) => new Socket(config);

export * from "./config";
export * from "./crypto";
export type { Chat, Contact, WAMessage } from "./defaults";
export * from "./logger";
export * from "./Socket";
export * from "./utils";
export * from "./WAVersion";
