import type {
  ContextInfo,
  Message,
  Message_InteractiveMessage,
  Message_InteractiveMessage_CarouselMessage,
  Message_InteractiveMessage_Header,
  Message_InteractiveMessage_NativeFlowMessage,
  Message_InteractiveMessage_NativeFlowMessage_NativeFlowButton,
  Message_InteractiveMessage_ShopMessage,
} from "../../../WAProto";
import type {
  CarouselCard,
  CarouselPayload,
  InteractiveButton,
  InteractiveHeader,
  InteractivePayload,
  NativeFlowPayload,
  ShopPayload,
} from "./interactive-types";
import { validateNativeFlowButtons } from "./interactive-utils";
import type {
  InteractiveMessageContent,
  NativeButtonsContent,
} from "./message-content";

const MESSAGE_VERSION = 1;

const paramsJson = ({ params }: InteractiveButton): string =>
  params ? JSON.stringify(params) : "{}";

const buildFlowButtons = (buttons: readonly InteractiveButton[]) => {
  const built: Message_InteractiveMessage_NativeFlowMessage_NativeFlowButton[] =
    [];
  for (const button of buttons) {
    built.push({ name: button.name, buttonParamsJson: paramsJson(button) });
  }
  return built;
};

const buildNativeFlow = ({
  buttons,
  messageParams,
  messageVersion = MESSAGE_VERSION,
}: NativeFlowPayload): Message_InteractiveMessage_NativeFlowMessage => {
  const problem = validateNativeFlowButtons(buttons);
  if (problem) {
    throw new Error(`Invalid buttons: ${problem}`);
  }
  return {
    buttons: buildFlowButtons(buttons),
    messageParamsJson: messageParams && JSON.stringify(messageParams),
    messageVersion,
  };
};

const buildHeader = (
  header: InteractiveHeader,
): Message_InteractiveMessage_Header => ({
  title: header.title,
  subtitle: header.subtitle,
  bloksWidget: header.bloksWidget,
  imageMessage: header.imageMessage,
  videoMessage: header.videoMessage,
  documentMessage: header.documentMessage,
  locationMessage: header.locationMessage,
  productMessage: header.productMessage,
  jpegThumbnail: header.jpegThumbnail,
  hasMediaAttachment: !!(
    header.imageMessage ??
    header.videoMessage ??
    header.documentMessage ??
    header.locationMessage ??
    header.productMessage
  ),
});

const buildCard = (card: CarouselCard): Message_InteractiveMessage => ({
  header: buildHeader(card.header),
  body: card.body,
  footer: card.footer,
  nativeFlowMessage: buildNativeFlow(card.nativeFlowMessage),
});

const buildCards = (cards: readonly CarouselCard[]) => {
  const built: Message_InteractiveMessage[] = [];
  for (const card of cards) {
    built.push(buildCard(card));
  }
  return built;
};

const buildCarousel = ({
  cards,
  carouselCardType,
  messageVersion = MESSAGE_VERSION,
}: CarouselPayload): Message_InteractiveMessage_CarouselMessage => ({
  cards: buildCards(cards),
  carouselCardType,
  messageVersion,
});

const buildShop = ({
  id,
  surface,
  messageVersion = MESSAGE_VERSION,
}: ShopPayload): Message_InteractiveMessage_ShopMessage => ({
  id,
  surface,
  messageVersion,
});

const buildInteractive = (
  payload: InteractivePayload,
  text: string | undefined,
  contextInfo: ContextInfo | undefined,
): Message_InteractiveMessage => ({
  header: payload.header && buildHeader(payload.header),
  body: text === undefined ? undefined : { text },
  footer: payload.footer,
  bloksWidget: payload.bloksWidget,
  contextInfo,
  urlTrackingMap: payload.urlTrackingMap,
  shopStorefrontMessage:
    payload.shopStorefrontMessage && buildShop(payload.shopStorefrontMessage),
  collectionMessage: payload.collectionMessage,
  nativeFlowMessage:
    payload.nativeFlowMessage && buildNativeFlow(payload.nativeFlowMessage),
  carouselMessage:
    payload.carouselMessage && buildCarousel(payload.carouselMessage),
});

export const fromNativeButtons = (
  content: NativeButtonsContent,
): InteractiveMessageContent => ({
  text: content.text,
  mentions: content.mentions,
  interactive: {
    header: content.header,
    footer: content.footer === undefined ? undefined : { text: content.footer },
    contextInfo: content.contextInfo,
    nativeFlowMessage: {
      buttons: content.nativeButtons,
      messageParams: content.messageParams,
    },
  },
});

export const buildInteractiveContent = (
  { interactive, text }: InteractiveMessageContent,
  contextInfo: ContextInfo | undefined,
): Message => ({
  interactiveMessage: buildInteractive(interactive, text, contextInfo),
});
