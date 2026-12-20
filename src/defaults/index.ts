import type { Conversation, WebMessageInfo } from "../../WAProto";

export const WA_ORIGIN = "https://web.whatsapp.com";

export const WA_ADV_ACCOUNT_SIG_PREFIX = Buffer.from([6, 0]);
export const WA_ADV_DEVICE_SIG_PREFIX = Buffer.from([6, 1]);
export const WA_ADV_HOSTED_ACCOUNT_SIG_PREFIX = Buffer.from([6, 5]);
export const WA_ADV_HOSTED_DEVICE_SIG_PREFIX = Buffer.from([6, 6]);

export * as proto from "../../WAProto";

export type WAMessage = WebMessageInfo;

export interface Contact {
  id: string;
  name?: string;
  username?: string;
  lid?: string;
  phoneNumber?: string;
  notify?: string;
  user?: string;
  verifiedName?: string;
  status?: string;
}

export type Chat = Conversation & {
  lastMessageRecvTimestamp?: number;
};
