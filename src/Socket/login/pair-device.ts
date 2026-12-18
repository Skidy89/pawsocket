import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Browser } from "../../config";
import {
  getChild,
  getChildren,
  getCompanionPlatformId,
  getContentString,
  type AuthCreds,
  type PairDeviceStanza,
} from "../../utils";

export const isPairDeviceIq = (node: BinaryNode): node is PairDeviceStanza =>
  node.tag === "iq" &&
  node.attrs["type"] === "set" &&
  !!getChild(node, "pair-device");

export const getPairDeviceRefs = (node: PairDeviceStanza) =>
  getChildren(getChild(node, "pair-device"), "ref")
    .map(getContentString)
    .filter((ref): ref is string => !!ref);

export const buildQRPayload = ({
  ref,
  noise,
  identityKey,
  advSecret,
  browser,
}: {
  ref: string;
  noise: Buffer;
  identityKey: Buffer;
  advSecret: string;
  browser: Browser;
}) => {
  if (!ref || !noise || !identityKey || !advSecret) {
    throw new Error("Missing required parameters for QR payload");
  }
  const B64Noise = Buffer.from(
    noise.buffer,
    noise.byteOffset,
    noise.byteLength,
  ).toString("base64");
  const B64IdentityKey = Buffer.from(
    identityKey.buffer,
    identityKey.byteOffset,
    identityKey.byteLength,
  ).toString("base64");

  const txt =
    "https://wa.me/settings/linked_devices#" +
    [
      ref,
      B64Noise,
      B64IdentityKey,
      advSecret,
      getCompanionPlatformId(browser),
    ].join(",");
  return txt;
};

export const rotateQrs = (
  refs: string[],
  creds: AuthCreds,
  browser: Browser,
  opts: {
    firstMs: number;
    nextMs: number;
    onQr: (qr: string) => void;
    onExhausted: () => void;
  },
) => {
  const queue = [...refs];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const next = (ms: number) => {
    if (stopped) return;
    const ref = queue.shift();
    if (!ref) {
      stopped = true;
      opts.onExhausted();
      return;
    }
    opts.onQr(
      buildQRPayload({
        ref,
        noise: creds.noiseKey.pubKey,
        identityKey: creds.signedIdentityKey.pubKey,
        advSecret: creds.advSecretKey,
        browser: browser,
      }),
    );
    timer = setTimeout(() => next(opts.nextMs), ms);
  };
  next(opts.firstMs);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
};
