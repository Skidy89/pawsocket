import type { BinaryNode } from "@skidy89/signal-protocol";
import { proto } from "../../../WAProto";
import { Curve, hmacSign } from "../../crypto";
import {
  createSignalIdentity,
  encodeSignedDeviceIdentity,
} from "../../crypto/signal-utils";
import {
  WA_ADV_ACCOUNT_SIG_PREFIX,
  WA_ADV_DEVICE_SIG_PREFIX,
  WA_ADV_HOSTED_ACCOUNT_SIG_PREFIX,
} from "../../defaults";
import {
  getChild,
  S_WHATSAPP_NET,
  type AuthCreds,
  type PairSuccessStanza,
} from "../../utils";

export const isPairSuccessIq = (node: BinaryNode): node is PairSuccessStanza =>
  node.tag === "iq" &&
  node.attrs["type"] === "set" &&
  !!getChild(node, "pair-success");

export interface PairSuccess {
  creds: Pick<AuthCreds, "account" | "signalIdentities" | "me">;
  reply: BinaryNode;
  jid: string;
}

export const verifyPairSuccess = (
  stanza: PairSuccessStanza,
  creds: AuthCreds,
): PairSuccess => {
  const msgId = stanza.attrs["id"];
  const pairSuccess = getChild(stanza, "pair-success");
  const device = getChild(pairSuccess, "device");
  const deviceIdentityNode = getChild(pairSuccess, "device-identity");
  const jid = device?.attrs["jid"];
  const lid = device?.attrs["lid"];
  if (!msgId || !jid || !(deviceIdentityNode?.content instanceof Uint8Array)) {
    throw new Error("Malformed pair-success stanza");
  }
  const bizName = getChild(pairSuccess, "biz")?.attrs["name"] || undefined;

  const { details, hmac, accountType } =
    proto.ADVSignedDeviceIdentityHMAC.decode(deviceIdentityNode.content);
  if (!details || !hmac) throw new Error("Missing ADV details/hmac");

  const hmacPrefix =
    accountType === proto.ADVEncryptionType.HOSTED
      ? WA_ADV_HOSTED_ACCOUNT_SIG_PREFIX
      : Buffer.alloc(0);
  const expectedHmac = hmacSign(
    Buffer.concat([hmacPrefix, details]),
    Buffer.from(creds.advSecretKey, "base64"),
  );
  if (Buffer.compare(hmac, expectedHmac) !== 0) {
    throw new Error("Invalid ADV hmac");
  }

  const account = proto.ADVSignedDeviceIdentity.decode(details);
  const {
    accountSignatureKey,
    accountSignature,
    details: deviceDetails,
  } = account;
  if (!accountSignatureKey || !accountSignature || !deviceDetails) {
    throw new Error("Incomplete signed device identity");
  }
  const deviceIdentity = proto.ADVDeviceIdentity.decode(deviceDetails);

  const accountPrefix =
    deviceIdentity.deviceType === proto.ADVEncryptionType.HOSTED
      ? WA_ADV_HOSTED_ACCOUNT_SIG_PREFIX
      : WA_ADV_ACCOUNT_SIG_PREFIX;
  const accountMsg = Buffer.concat([
    accountPrefix,
    deviceDetails,
    creds.signedIdentityKey.pubKey,
  ]);
  if (!Curve.verify(accountSignatureKey, accountMsg, accountSignature)) {
    throw new Error("Invalid account signature");
  }

  account.deviceSignature = Curve.sign(
    creds.signedIdentityKey.privKey,
    Buffer.concat([
      WA_ADV_DEVICE_SIG_PREFIX,
      deviceDetails,
      creds.signedIdentityKey.pubKey,
      accountSignatureKey,
    ]),
  );

  return {
    jid,
    creds: {
      account,
      signalIdentities: [
        ...(creds.signalIdentities ?? []),
        createSignalIdentity(lid ?? jid, accountSignatureKey),
      ],
      me: { id: jid, lid, name: bizName },
    },
    reply: {
      tag: "iq",
      attrs: { id: msgId, to: S_WHATSAPP_NET, type: "result" },
      content: [
        {
          tag: "pair-device-sign",
          attrs: {},
          content: [
            {
              tag: "device-identity",
              attrs: { "key-index": String(deviceIdentity.keyIndex ?? 0) },
              content: encodeSignedDeviceIdentity(account, false),
            },
          ],
        },
      ],
    },
  };
};
