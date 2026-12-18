import { generateSignalPubKey } from "./curve";
import { proto } from "../../WAProto";
import type { SignalIdentity } from "../utils";

export const createSignalIdentity = (
  wid: string,
  accountSignatureKey: Uint8Array,
): SignalIdentity => {
  return {
    identifier: { name: wid, deviceId: 0 },
    identifierKey: generateSignalPubKey(accountSignatureKey),
  };
};
export const encodeSignedDeviceIdentity = (
  account: proto.ADVSignedDeviceIdentity.$Properties,
  includeSignatureKey: boolean,
) => {
  account = { ...account };
  if (!includeSignatureKey || !account.accountSignatureKey?.length) {
    account.accountSignatureKey = null;
  }

  return proto.ADVSignedDeviceIdentity.encode(account).finish();
};
