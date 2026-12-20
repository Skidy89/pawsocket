import type {
  ContextInfo,
  Message,
  Message_AudioMessage,
  Message_ContactMessage,
  Message_DocumentMessage,
  Message_ImageMessage,
  Message_LocationMessage,
  Message_VideoMessage,
} from "../../../WAProto";
import type { WAMessage } from "../../defaults";
import type { MediaStream, StickerMetadata } from "../../utils";
import type { ButtonsMessagePayload } from "./buttons-types";
import type {
  InteractiveButton,
  InteractiveHeader,
  InteractivePayload,
  NativeFlowMessageParams,
} from "./interactive-types";
import type { MessageRef } from "./types";

interface Mentionable {
  mentions?: string[];
}

interface Contextual extends Mentionable {
  contextInfo?: ContextInfo;
}

export interface TextContent extends Contextual {
  text: string;
}

export interface EditContent extends TextContent {
  edit: NonNullable<WAMessage["key"]>;
}

export interface DeleteContent {
  delete: MessageRef;
}

export interface ReactContent {
  react: { key: MessageRef; text: string };
}

export interface LocationContent extends Contextual {
  location: Message_LocationMessage & {
    degreesLatitude: number;
    degreesLongitude: number;
  };
}

export interface ContactsContent extends Contextual {
  contacts: {
    displayName?: string;
    contacts: Message_ContactMessage[];
  };
}

export interface PollContent extends Contextual {
  poll: {
    name: string;
    values: string[];
    selectableCount?: number;
    messageSecret?: Uint8Array;
  };
}

/** a JPEG that is uploaded next to the media; the message only points to it */
export interface MediaThumbnail {
  media: MediaStream;
  width?: number;
  height?: number;
}

/*
 * Except for stickers, nothing is worked out from the media: what the caller
 * leaves out, such as its size or duration, is left out of the message too.
 */

export interface ImageContent
  extends
    Contextual,
    Pick<
      Message_ImageMessage,
      "caption" | "height" | "jpegThumbnail" | "mimetype" | "width"
    > {
  image: MediaStream;
  thumbnail?: MediaThumbnail;
}

export interface VideoContent
  extends
    Contextual,
    Pick<
      Message_VideoMessage,
      | "caption"
      | "gifPlayback"
      | "height"
      | "jpegThumbnail"
      | "mimetype"
      | "seconds"
      | "width"
    > {
  video: MediaStream;
  /** send it as a round video note */
  ptv?: boolean;
  thumbnail?: MediaThumbnail;
}

export interface AudioContent
  extends
    Contextual,
    Pick<Message_AudioMessage, "ptt" | "seconds" | "waveform"> {
  /** for a voice message (`ptt`) it has to be OGG with Opus */
  audio: MediaStream;
  mimetype: string;
}

export interface DocumentContent
  extends
    Contextual,
    Pick<
      Message_DocumentMessage,
      "caption" | "fileName" | "jpegThumbnail" | "pageCount"
    > {
  document: MediaStream;
  mimetype: string;
  thumbnail?: MediaThumbnail;
}

interface StickerDetails {
  emojis?: string[];
  /** what it shows, for who can't see it */
  accessibilityLabel?: string;
  /** the sticker is a Lottie (`.was`) file */
  isLottie?: boolean;
  /** M4A or OGG with Opus, up to 30 seconds and 1 MB */
  sound?: MediaStream;
  /** written into the file, over what it already says */
  metadata?: Omit<StickerMetadata, "sound-sha256">;
}

export interface StickerContent extends Contextual, StickerDetails {
  /** a WebP; another image is converted to one */
  sticker: MediaStream;
}

export interface PackSticker extends StickerDetails {
  /** a WebP; another image is converted to one */
  data: MediaStream;
}

export interface StickerPackContent extends Contextual {
  stickerPack: {
    name: string;
    publisher: string;
    /** random if left out */
    packId?: string;
    description?: string;
    caption?: string;
    /** the icon of the pack */
    cover: MediaStream;
    /** made from `cover` if left out */
    thumbnail?: MediaThumbnail;
    stickers: PackSticker[];
  };
}

export interface InteractiveMessageContent extends Mentionable {
  interactive: InteractivePayload;
  text?: string;
}

export interface ButtonsMessageContent extends Mentionable {
  buttons: ButtonsMessagePayload;
}

export interface NativeButtonsContent extends Contextual {
  nativeButtons: InteractiveButton[];
  text?: string;
  footer?: string;
  header?: InteractiveHeader;
  messageParams?: NativeFlowMessageParams;
}

type ContentKey =
  | "text"
  | "edit"
  | "delete"
  | "react"
  | "location"
  | "contacts"
  | "poll"
  | "interactive"
  | "buttons"
  | "nativeButtons"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "stickerPack";

type Only<T> = T & { [K in Exclude<ContentKey, keyof T>]?: undefined };

export type AnyRegularContent =
  | Only<TextContent>
  | Only<ReactContent>
  | Only<LocationContent>
  | Only<ContactsContent>
  | Only<PollContent>;

export type AnyMediaContent =
  | Only<ImageContent>
  | Only<VideoContent>
  | Only<AudioContent>
  | Only<DocumentContent>
  | Only<StickerContent>
  | Only<StickerPackContent>;

export type AnyMessageContent =
  | AnyRegularContent
  | AnyMediaContent
  | Only<InteractiveMessageContent>
  | Only<ButtonsMessageContent>
  | Only<NativeButtonsContent>
  | Only<EditContent>
  | Only<DeleteContent>;

export interface QuotedMessage {
  key?: MessageRef;
  message?: Message;
}
