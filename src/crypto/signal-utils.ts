import { generateSignalPubKey } from "./curve";
import type { SignalIdentity } from "../utils";
import { proto } from "../defaults";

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
  account: proto.ADVSignedDeviceIdentity,
  includeSignatureKey: boolean,
) => {
  const { accountSignatureKey } = account;
  return proto.ADVSignedDeviceIdentity.encode({
    details: account.details,
    accountSignatureKey:
      includeSignatureKey && accountSignatureKey?.length
        ? accountSignatureKey
        : undefined,
    accountSignature: account.accountSignature,
    deviceSignature: account.deviceSignature,
  }).finish();
};
