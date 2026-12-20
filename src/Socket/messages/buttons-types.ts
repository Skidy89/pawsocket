import type {
  ContextInfo,
  Message_ButtonsMessage_HeaderType,
  Message_DocumentMessage,
  Message_ImageMessage,
  Message_LocationMessage,
  Message_VideoMessage,
} from "../../../WAProto";
import type { NoneOf } from "./interactive-types";

export interface ReplyButton {
  buttonId: string;
  buttonText: { displayText: string };
}

type HeaderType = typeof Message_ButtonsMessage_HeaderType;

interface ButtonsHeaderContent {
  text: string;
  documentMessage: Message_DocumentMessage;
  imageMessage: Message_ImageMessage;
  videoMessage: Message_VideoMessage;
  locationMessage: Message_LocationMessage;
}

type ButtonsHeaderOf<
  Type extends keyof HeaderType,
  Key extends keyof ButtonsHeaderContent,
> = { headerType: HeaderType[Type] } & {
  [K in Key]: ButtonsHeaderContent[K];
} & NoneOf<Omit<ButtonsHeaderContent, Key>>;

export type ButtonsHeader =
  | ({ headerType: HeaderType["EMPTY"] } & NoneOf<ButtonsHeaderContent>)
  | ButtonsHeaderOf<"TEXT", "text">
  | ButtonsHeaderOf<"DOCUMENT", "documentMessage">
  | ButtonsHeaderOf<"IMAGE", "imageMessage">
  | ButtonsHeaderOf<"VIDEO", "videoMessage">
  | ButtonsHeaderOf<"LOCATION", "locationMessage">;

export type ButtonsMessagePayload = {
  contentText: string;
  footerText?: string;
  contextInfo?: ContextInfo;
  buttons: ReplyButton[];
} & ButtonsHeader;
