import {
  Message_ButtonsMessage_Button_Type as ButtonType,
  type ContextInfo,
  type Message,
  type Message_ButtonsMessage,
  type Message_ButtonsMessage_Button,
} from "../../../WAProto";
import type { ButtonsMessagePayload, ReplyButton } from "./buttons-types";

const buildButton = ({
  buttonId,
  buttonText,
}: ReplyButton): Message_ButtonsMessage_Button => ({
  buttonId,
  buttonText,
  type: ButtonType.RESPONSE,
});

const buildButtonList = (buttons: readonly ReplyButton[]) => {
  const built: Message_ButtonsMessage_Button[] = [];
  for (const button of buttons) {
    built.push(buildButton(button));
  }
  return built;
};

const buildButtons = (
  payload: ButtonsMessagePayload,
  contextInfo: ContextInfo | undefined,
): Message_ButtonsMessage => ({
  contentText: payload.contentText,
  footerText: payload.footerText,
  contextInfo,
  buttons: buildButtonList(payload.buttons),
  headerType: payload.headerType,
  text: payload.text,
  documentMessage: payload.documentMessage,
  imageMessage: payload.imageMessage,
  videoMessage: payload.videoMessage,
  locationMessage: payload.locationMessage,
});

export const buildButtonsContent = (
  payload: ButtonsMessagePayload,
  contextInfo: ContextInfo | undefined,
): Message => ({ buttonsMessage: buildButtons(payload, contextInfo) });
