import { isLidJid, jidDecode } from "../../utils";
import type { LidMapping } from "../lid";

/** the address a device's keys are stored under: `user.device`, `user_1.device` for a LID */
export const signalAddress = (jid: string) => {
  const decoded = jidDecode(jid);
  if (!decoded) {
    throw new Error(`Invalid JID "${jid}"`);
  }
  return `${decoded.user}${isLidJid(jid) ? "_1" : ""}.${decoded.device}`;
};

export interface DeviceAddress {
  /** where the device's keys belong now */
  current: string;
  /** where they were before we knew its LID; whatever is there has to be moved */
  previous: string | undefined;
}

/**
 * Finds a device's address. The same device writes to us by phone number or by
 * LID, but has one set of keys: as in WhatsApp Web, they live under its LID as
 * soon as we know it.
 */
export const resolveAddress = async (
  jid: string,
  lidMapping: LidMapping,
): Promise<DeviceAddress> => {
  const address = signalAddress(jid);
  if (!isLidJid(jid)) {
    const lid = await lidMapping.getLid(jid);
    return lid
      ? { current: signalAddress(lid), previous: address }
      : { current: address, previous: undefined };
  }
  const pn = await lidMapping.getPn(jid);
  if (!pn) {
    return { current: address, previous: undefined };
  }
  // an earlier LID of the number has no claim on the number's keys
  const currentLid = await lidMapping.getLid(pn);
  const isCurrent = !!currentLid && signalAddress(currentLid) === address;
  return {
    current: address,
    previous: isCurrent ? signalAddress(pn) : undefined,
  };
};

/** {@link resolveAddress} for many, in the same order, with one read for all */
export const resolveAddresses = async (
  jids: readonly string[],
  lidMapping: LidMapping,
): Promise<DeviceAddress[]> => {
  await lidMapping.preload(jids);
  const pending = jids.map(async (jid) => resolveAddress(jid, lidMapping));
  const addresses: DeviceAddress[] = [];
  for (const address of await Promise.all(pending)) {
    addresses.push({ current: address.current, previous: address.previous });
  }
  return addresses;
};
