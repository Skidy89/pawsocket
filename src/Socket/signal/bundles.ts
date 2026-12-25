import type { BinaryNode, PreKeyBundleIn } from "@skidy89/signal-protocol";
import { generateSignalPubKey } from "../../crypto";
import {
  getBinaryContent,
  getChild,
  getChildren,
  S_WHATSAPP_NET,
  toError,
} from "../../utils";
import type { Socket } from "../socket";
import { signalAddress } from "./address";

const bytesOf = (parent: BinaryNode | undefined, tag: string) => {
  const bytes = getBinaryContent(getChild(parent, tag));
  if (!bytes?.length) {
    throw new Error(`Key bundle without ${tag}`);
  }
  return bytes;
};

const numberOf = (parent: BinaryNode | undefined, tag: string) => {
  const bytes = bytesOf(parent, tag);
  if (bytes.length > 4) {
    throw new Error(`Key bundle with invalid ${tag}`);
  }
  return bytes.readUIntBE(0, bytes.length);
};

const publicKeyOf = (parent: BinaryNode | undefined, tag: string) =>
  Buffer.from(generateSignalPubKey(bytesOf(parent, tag)));

/** reads the keys in a `<user>`, or in a retry receipt's `<keys>`, whose `<registration>` is outside */
export const parseKeyBundle = (
  user: BinaryNode,
  registration: BinaryNode = user,
): PreKeyBundleIn => {
  const error = getChild(user, "error");
  if (error) {
    const { code = "0", text = "" } = error.attrs;
    throw new Error(`Key bundle refused: ${code} ${text}`.trimEnd());
  }
  const signed = getChild(user, "skey");
  // the server leaves it out once the device has no one-time pre-keys left
  const oneTime = getChild(user, "key");
  return {
    registrationId: numberOf(registration, "registration"),
    identityKey: publicKeyOf(user, "identity"),
    signedPreKeyId: numberOf(signed, "id"),
    signedPreKey: publicKeyOf(signed, "value"),
    signedPreKeySignature: bytesOf(signed, "signature"),
    preKeyId: oneTime ? numberOf(oneTime, "id") : undefined,
    preKey: oneTime ? publicKeyOf(oneTime, "value") : undefined,
  };
};

/**
 * Asks the server for what it takes to start a session with each device. Every
 * JID gets an entry: its bundle, or why there is none.
 */
export const fetchKeyBundles = async (
  sock: Socket,
  jids: readonly string[],
): Promise<Map<string, PreKeyBundleIn | Error>> => {
  const reply = await sock.query({
    tag: "iq",
    attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "encrypt" },
    content: [
      {
        tag: "key",
        attrs: {},
        content: jids.map((jid) => ({ tag: "user", attrs: { jid } })),
      },
    ],
  });
  const users = new Map<string, BinaryNode>();
  for (const user of getChildren(getChild(reply, "list"), "user")) {
    const { jid } = user.attrs;
    if (jid) {
      users.set(signalAddress(jid), user);
    }
  }

  const bundles = new Map<string, PreKeyBundleIn | Error>();
  for (const jid of jids) {
    const user = users.get(signalAddress(jid));
    try {
      if (!user) {
        throw new Error("Key bundle missing from the reply");
      }
      bundles.set(jid, parseKeyBundle(user));
    } catch (error) {
      bundles.set(jid, toError(error));
    }
  }
  return bundles;
};
