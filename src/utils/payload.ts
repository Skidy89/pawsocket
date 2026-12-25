import Long from "long";

import { KEY_BUNDLE_TYPE, md5 } from "../crypto";
import { encodeBigEndian } from "./utils";
import type { Browser, ResolvedConfig } from "../config";
import type { AuthCreds } from "./auth";
import { proto } from "../defaults";

export enum CompanionWebClientType {
  UNKNOWN = 0,
  CHROME = 1,
  EDGE = 2,
  FIREFOX = 3,
  IE = 4,
  OPERA = 5,
  SAFARI = 6,
  ELECTRON = 7,
  UWP = 8,
  OTHER_WEB_CLIENT = 9,
}

const BROWSER_TO_COMPANION_WEB_CLIENT: Record<string, CompanionWebClientType> =
  {
    Chrome: CompanionWebClientType.CHROME,
    Edge: CompanionWebClientType.EDGE,
    Firefox: CompanionWebClientType.FIREFOX,
    IE: CompanionWebClientType.IE,
    Opera: CompanionWebClientType.OPERA,
    Safari: CompanionWebClientType.SAFARI,
  };

export const getCompanionWebClientType = ([
  os,
  browserName,
]: Browser): CompanionWebClientType => {
  if (browserName === "Desktop") {
    return os === "Windows"
      ? CompanionWebClientType.UWP
      : CompanionWebClientType.ELECTRON;
  }

  return (
    BROWSER_TO_COMPANION_WEB_CLIENT[browserName] ??
    CompanionWebClientType.OTHER_WEB_CLIENT
  );
};

const userAgent = (config: ResolvedConfig): proto.ClientPayload_UserAgent => ({
  platform: proto.ClientPayload_UserAgent_Platform.WEB,
  appVersion: {
    primary: config.version[0],
    secondary: config.version[1],
    tertiary: config.version[2],
  },
  mcc: "000",
  mnc: "000",
  osVersion: "0.1",
  device: "Desktop",
  osBuildNumber: "0.1",
  releaseChannel: proto.ClientPayload_UserAgent_ReleaseChannel.RELEASE,
  localeLanguageIso6391: "en",
  localeCountryIso31661Alpha2: "US",
});

const webInfo = (): proto.ClientPayload_WebInfo => ({
  webSubPlatform: proto.ClientPayload_WebInfo_WebSubPlatform.WEB_BROWSER,
});

const isPlatformKey = (
  key: string,
): key is keyof typeof proto.DeviceProps_PlatformType =>
  Object.hasOwn(proto.DeviceProps_PlatformType, key);

const platformType = (browser: string) => {
  const key = browser.toUpperCase();
  return isPlatformKey(key)
    ? proto.DeviceProps_PlatformType[key]
    : proto.DeviceProps_PlatformType.DESKTOP;
};

const browserVersion = (
  version: string,
): proto.DeviceProps_AppVersion | undefined => {
  if (!/^\d+(\.\d+)*$/.test(version)) {
    return undefined;
  }
  const [primary, secondary, tertiary] = version.split(".").map(Number);
  return { primary, secondary, tertiary };
};

const registrationPayload = (
  creds: AuthCreds,
  config: ResolvedConfig,
): proto.ClientPayload => {
  const deviceProps = Buffer.from(
    proto.DeviceProps.encode({
      os: config.browser[0],
      version: browserVersion(config.browser[2]),
      platformType: platformType(config.browser[1]),
      requireFullSync: config.defaultSyncType === "full",
    }).finish(),
  );

  return {
    connectType: proto.ClientPayload_ConnectType.WIFI_UNKNOWN,
    connectReason: proto.ClientPayload_ConnectReason.USER_ACTIVATED,
    userAgent: userAgent(config),
    webInfo: webInfo(),
    passive: false,
    pull: false,
    devicePairingData: {
      buildHash: md5(Buffer.from(config.version.join("."))),
      deviceProps,
      eRegid: encodeBigEndian(creds.registrationId),
      eKeytype: KEY_BUNDLE_TYPE,
      eIdent: creds.signedIdentityKey.pubKey,
      eSkeyId: encodeBigEndian(creds.signedPreKey.keyId, 3),
      eSkeyVal: creds.signedPreKey.keyPair.pubKey,
      eSkeySig: creds.signedPreKey.signature,
    },
  };
};

const loginPayload = (
  me: NonNullable<AuthCreds["me"]>,
  config: ResolvedConfig,
): proto.ClientPayload => {
  const [userPart = ""] = me.id.split("@");
  const [user = "", device = "0"] = userPart.split(":");
  if (!/^\d+$/.test(user)) {
    throw new Error(`Cannot log in: malformed creds.me.id "${me.id}"`);
  }
  return {
    connectType: proto.ClientPayload_ConnectType.WIFI_UNKNOWN,
    connectReason: proto.ClientPayload_ConnectReason.USER_ACTIVATED,
    userAgent: userAgent(config),
    webInfo: webInfo(),
    passive: true,
    pull: true,
    username: Long.fromString(user, true),
    device: Number(device),
    lidDbMigrated: false,
  };
};

export const buildClientPayload = (
  creds: AuthCreds,
  config: ResolvedConfig,
) => {
  const payload = creds.me?.id
    ? loginPayload(creds.me, config)
    : registrationPayload(creds, config);
  return Buffer.from(proto.ClientPayload.encode(payload).finish());
};

export const getCompanionPlatformId = (browser: Browser): string => {
  return getCompanionWebClientType(browser).toString();
};
