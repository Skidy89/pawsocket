import type { FeatureName } from "./protocols";

export type USyncProtocolName =
  | "bot"
  | "business"
  | "contact"
  | "devices"
  | "disappearing_mode"
  | "feature"
  | "lid"
  | "picture"
  | "status"
  | "text_status"
  | "username";

export type USyncMode = "query" | "full" | "delta";
export type USyncContext =
  "interactive" | "background" | "message" | "notification" | "voip";

export interface USyncUser {
  id?: string;
  lid?: string;
  pnJid?: string;
  phone?: string;
  username?: string;
  usernameKey?: string;
  contactType?: string;
  personaId?: string;
  deviceHash?: string;
  ts?: number;
  expectedTs?: number;
  tcToken?: Uint8Array;
  commonGid?: string;
}

export interface USyncError {
  code: number;
  text: string;
  backoffMs?: number;
}

export interface USyncContact {
  type: string;
  username?: string;
  isWorkAccount: boolean;
  content?: string;
}

export interface USyncDevice {
  id: number;
  keyIndex?: number;
  isHosted: boolean;
}

export interface USyncKeyIndex {
  ts: number;
  expectedTs?: number;
  signedKeyIndexBytes?: Uint8Array;
}

export interface USyncDevices {
  deviceList?: USyncDevice[];
  keyIndex?: USyncKeyIndex;
}

export interface USyncVerifiedName {
  level?: string;
  serial?: string;
  name?: string;
  isApi: boolean;
  isSmb: boolean;
  privacyMode?: {
    actualActors: number;
    hostStorage: number;
    privacyModeTs: number;
  };
}

export interface USyncBusiness {
  pn?: string;
  verifiedName?: USyncVerifiedName;
  aeaAccountType?: string;
}

export interface USyncDisappearingMode {
  duration: number;
  t: number;
  ephemeralityDisabled: boolean;
}

export interface USyncTextStatus {
  text?: string;
  emoji?: string;
  ephemeralDurationSeconds?: number;
  lastUpdateTime?: string;
}

export interface USyncBotProfile {
  name: string;
  attributes: string;
  description: string;
  category: string;
  isDefault: boolean;
  prompts: { emoji: string; text: string }[];
  personaId: string;
  commands: { name: string; description: string }[];
  commandsDescription: string;
  isMetaCreated?: boolean;
  creatorName?: string;
  creatorProfileUrl?: string;
  posingAsProfessional?: string;
}

export interface USyncEntry {
  id?: string;
  pn?: string;
  bot?: USyncBotProfile;
  business?: USyncBusiness;
  contact?: USyncContact;
  devices?: USyncDevices;
  disappearingMode?: USyncDisappearingMode;
  features?: ReadonlyMap<FeatureName, string>;
  lid?: string;
  pictureId?: number;
  status?: string | null;
  textStatus?: USyncTextStatus;
  username?: string | null;
  errors: Map<USyncProtocolName, USyncError>;
}

export interface USyncResult {
  errors: Map<USyncProtocolName, USyncError>;
  refreshSeconds: Map<USyncProtocolName, number>;
  list: USyncEntry[];
}
