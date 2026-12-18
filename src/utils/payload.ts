import { createHash } from "crypto";
import { proto } from "../../WAProto";
import type { Browser, ResolvedConfig } from "../config";
import { KEY_BUNDLE_TYPE } from "../crypto";
import type { AuthCreds } from "./auth";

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
    BROWSER_TO_COMPANION_WEB_CLIENT[browserName] ||
    CompanionWebClientType.OTHER_WEB_CLIENT
  );
};

const encodeBigEndian = (value: number, bytes = 4) => {
  const buf = Buffer.alloc(bytes);
  buf.writeUIntBE(value, 0, bytes);
  return buf;
};

const userAgent = (config: ResolvedConfig): proto.ClientPayload.IUserAgent => ({
  platform: proto.ClientPayload.UserAgent.Platform.WEB,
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
  releaseChannel: proto.ClientPayload.UserAgent.ReleaseChannel.RELEASE,
  localeLanguageIso6391: "en",
  localeCountryIso31661Alpha2: "US",
});

const basePayload = (
  config: ResolvedConfig,
): proto.ClientPayload.$Properties => ({
  connectType: proto.ClientPayload.ConnectType.WIFI_UNKNOWN,
  connectReason: proto.ClientPayload.ConnectReason.USER_ACTIVATED,
  userAgent: userAgent(config),
  webInfo: {
    webSubPlatform: proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER,
  },
});

const platformType = (browser: string) => {
  const key =
    browser.toUpperCase() as keyof typeof proto.DeviceProps.PlatformType;
  return (
    proto.DeviceProps.PlatformType[key] ??
    proto.DeviceProps.PlatformType.DESKTOP
  );
};

const registrationPayload = (
  creds: AuthCreds,
  config: ResolvedConfig,
): proto.ClientPayload.$Properties => {
  const deviceProps = proto.DeviceProps.encode({
    os: config.browser[0],
    platformType: platformType(config.browser[1]),
    requireFullSync: false,
  }).finish();

  return {
    ...basePayload(config),
    passive: false,
    pull: false,
    devicePairingData: {
      buildHash: createHash("md5").update(config.version.join(".")).digest(),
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
): proto.ClientPayload.$Properties => {
  const [userPart = ""] = me.id.split("@");
  const [user = "", device = "0"] = userPart.split(":");
  if (!/^\d+$/.test(user)) {
    throw new Error(`Cannot log in: malformed creds.me.id "${me.id}"`);
  }
  return {
    ...basePayload(config),
    passive: true,
    pull: true,
    username: Number(user),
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
