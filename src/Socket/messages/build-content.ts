import { randomBytes } from "node:crypto";
import Long from "long";
import type {
  ContextInfo,
  Message,
  Message_PollCreationMessage_Option,
} from "../../../WAProto";
import { isGroupJid, jidNormalizedUser } from "../../utils";
import type {
  AnyRegularContent,
  ContactsContent,
  LocationContent,
  PollContent,
  ReactContent,
} from "./message-content";

const POLL_SECRET_BYTES = 32;

export const buildText = (
  text: string,
  contextInfo: ContextInfo | undefined,
): Message => ({ extendedTextMessage: { text, contextInfo } });

const buildReaction = (
  { key, text }: ReactContent["react"],
  chat: string,
): Message => {
  if (!key.id) {
    throw new Error("Cannot react to a message without its id");
  }
  const author = key.participant ?? key.senderJid;
  const isOthers = !key.fromMe && isGroupJid(chat);
  if (isOthers && !author) {
    throw new Error("Cannot react to a group message without its participant");
  }
  return {
    reactionMessage: {
      key: {
        id: key.id,
        remoteJid: chat,
        fromMe: !!key.fromMe,
        participant: isOthers && author ? jidNormalizedUser(author) : undefined,
      },
      text,
      senderTimestampMs: Long.fromNumber(Date.now()),
    },
  };
};

const buildLocation = (
  location: LocationContent["location"],
  contextInfo: ContextInfo | undefined,
): Message => ({
  locationMessage: {
    degreesLatitude: location.degreesLatitude,
    degreesLongitude: location.degreesLongitude,
    name: location.name,
    address: location.address,
    url: location.url,
    isLive: location.isLive,
    accuracyInMeters: location.accuracyInMeters,
    speedInMps: location.speedInMps,
    degreesClockwiseFromMagneticNorth:
      location.degreesClockwiseFromMagneticNorth,
    comment: location.comment,
    jpegThumbnail: location.jpegThumbnail,
    contextInfo,
  },
});

const buildContacts = (
  { displayName, contacts }: ContactsContent["contacts"],
  contextInfo: ContextInfo | undefined,
): Message => {
  const [first] = contacts;
  if (!first) {
    throw new Error("Cannot send an empty list of contacts");
  }
  if (contacts.length === 1) {
    return {
      contactMessage: {
        displayName: first.displayName ?? displayName,
        vcard: first.vcard,
        isSelfContact: first.isSelfContact,
        contextInfo,
      },
    };
  }
  return { contactsArrayMessage: { displayName, contacts, contextInfo } };
};

const buildPollOptions = (values: readonly string[]) => {
  const options: Message_PollCreationMessage_Option[] = [];
  for (const optionName of values) {
    options.push({ optionName });
  }
  return options;
};

const buildPoll = (
  { name, values, selectableCount = 0, messageSecret }: PollContent["poll"],
  contextInfo: ContextInfo | undefined,
): Message => {
  if (selectableCount < 0 || selectableCount > values.length) {
    throw new Error(`selectableCount must be from 0 to ${values.length}`);
  }
  const poll = {
    name,
    options: buildPollOptions(values),
    selectableOptionsCount: selectableCount,
    contextInfo,
  };
  const messageContextInfo = {
    messageSecret: Buffer.from(messageSecret ?? randomBytes(POLL_SECRET_BYTES)),
  };
  return selectableCount === 1
    ? { pollCreationMessageV3: poll, messageContextInfo }
    : { pollCreationMessage: poll, messageContextInfo };
};

export const buildContent = (
  content: AnyRegularContent,
  chat: string,
  contextInfo: ContextInfo | undefined,
): Message => {
  if (content.react) {
    return buildReaction(content.react, chat);
  }
  if (content.location) {
    return buildLocation(content.location, contextInfo);
  }
  if (content.contacts) {
    return buildContacts(content.contacts, contextInfo);
  }
  if (content.poll) {
    return buildPoll(content.poll, contextInfo);
  }
  return buildText(content.text, contextInfo);
};
