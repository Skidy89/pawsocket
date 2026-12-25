import type { BinaryNode } from "@skidy89/signal-protocol";
import { randomBytes } from "node:crypto";
import {
  aesDecryptCTR,
  aesEncryptCTR,
  aesEncryptGCM,
  Curve,
  derivePairingCodeKey,
  hkdf,
} from "../../crypto";
import {
  getChild,
  getChildBuffer,
  getCompanionPlatformId,
  jidNormalizedUser,
  S_WHATSAPP_NET,
} from "../../utils";
import type { Socket } from "../socket";

const CROCKFORD_CHARACTERS = "123456789ABCDEFGHJKLMNPQRSTVWXYZ";
const CODE_LENGTH = 8;
const CODE_TTL_MS = 180_000;
const MAX_PRIMARY_HELLOS = 3;
const SALT_LENGTH = 32;
const CTR_IV_LENGTH = 16;
const GCM_IV_LENGTH = 12;

const toCrockford = (buf: Buffer): string => {
  let value = 0;
  let bitCount = 0;
  let crockford = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bitCount += 8;
    while (bitCount >= 5) {
      crockford += CROCKFORD_CHARACTERS.charAt((value >>> (bitCount - 5)) & 31);
      bitCount -= 5;
    }
  }
  if (bitCount > 0) {
    crockford += CROCKFORD_CHARACTERS.charAt((value << (5 - bitCount)) & 31);
  }
  return crockford;
};

export class PairingCode {
  private expiry: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly sock: Socket) {}

  async request(jid: string, customCode?: string): Promise<string> {
    if (this.sock.auth.creds.me) {
      throw new Error("Already paired");
    }
    if (customCode !== undefined && customCode.length !== CODE_LENGTH) {
      throw new Error(`A pairing code has ${CODE_LENGTH} characters`);
    }
    const found = await this.sock.findJid(jid);
    if (!found?.jid) {
      throw new Error("Invalid jid for pairing");
    }
    const phone = jidNormalizedUser(found.jid);
    const code = customCode ?? toCrockford(randomBytes(5));
    const ephemeral = Curve.generateKeyPair();
    const requestedAt = Date.now();
    const companion = this.companionHello(
      phone,
      await this.wrapEphemeral(ephemeral.pubKey, code),
    );
    const reply = await this.sock.query(companion);
    const ref = getChildBuffer(
      getChild(reply, "link_code_companion_reg"),
      "link_code_pairing_ref",
    );
    if (!ref) {
      throw new Error("Missing pairing ref in response");
    }

    this.sock.pairing.stop();
    await this.sock.updateCreds({
      pairing: {
        pairingEphemeralKeyPair: ephemeral,
        pairingCode: code,
        pairRef: ref,
        pairAttempts: 0,
        phone,
        requestedAt,
      },
    });
    this.resume();
    return code;
  }

  resume(): boolean {
    this.stop();
    const { requestedAt } = this.sock.auth.creds.pairing;
    if (requestedAt === undefined) {
      return false;
    }
    const left = requestedAt + CODE_TTL_MS - Date.now();
    if (left <= 0) {
      return false;
    }
    this.expiry = setTimeout(
      () => this.sock.abandonPairing(4408, "Pairing code expired"),
      left,
    );
    return true;
  }

  stop() {
    clearTimeout(this.expiry);
    this.expiry = undefined;
  }

  async onHello(notification: BinaryNode) {
    const { creds } = this.sock.auth;
    const { pairing } = creds;
    const { pairingEphemeralKeyPair, pairingCode, pairRef, phone } = pairing;
    if (!pairingEphemeralKeyPair || !pairingCode || !pairRef || !phone) {
      throw new Error("Got a primary hello without asking for a pairing code");
    }
    const reg = getChild(notification, "link_code_companion_reg");
    const ref = getChildBuffer(reg, "link_code_pairing_ref");
    const primaryIdentity = getChildBuffer(reg, "primary_identity_pub");
    const wrappedEphemeral = getChildBuffer(
      reg,
      "link_code_pairing_wrapped_primary_ephemeral_pub",
    );
    if (!ref || !primaryIdentity || !wrappedEphemeral) {
      throw new Error("Malformed primary hello");
    }
    if (!pairRef.equals(ref)) {
      throw new Error("Primary hello for another pairing code");
    }
    if (Date.now() - (pairing.requestedAt ?? 0) > CODE_TTL_MS) {
      throw new Error("Primary hello for an expired pairing code");
    }
    pairing.pairAttempts = (pairing.pairAttempts ?? 0) + 1;
    if (pairing.pairAttempts > MAX_PRIMARY_HELLOS) {
      throw new Error("Too many primary hellos for this pairing code");
    }

    const primaryEphemeral = await this.unwrapEphemeral(
      wrappedEphemeral,
      pairingCode,
    );
    const identity = creds.signedIdentityKey;
    const ephemeralShared = Curve.sharedKey(
      pairingEphemeralKeyPair.privKey,
      primaryEphemeral,
    );
    const identityShared = Curve.sharedKey(identity.privKey, primaryIdentity);

    const rootSecret = randomBytes(32);
    const salt = randomBytes(SALT_LENGTH);
    const iv = randomBytes(GCM_IV_LENGTH);
    const bundleKey = hkdf(ephemeralShared, 32, {
      salt,
      info: "link_code_pairing_key_bundle_encryption_key",
    });
    const bundle = aesEncryptGCM(
      Buffer.concat([identity.pubKey, primaryIdentity, rootSecret]),
      bundleKey,
      iv,
      Buffer.alloc(0),
    );
    const advSecret = hkdf(
      Buffer.concat([ephemeralShared, identityShared, rootSecret]),
      32,
      { info: "adv_secret" },
    );

    await this.sock.updateCreds({ advSecretKey: advSecret.toString("base64") });
    await this.sock.query(
      this.regIq({ jid: phone, stage: "companion_finish" }, [
        {
          tag: "link_code_pairing_wrapped_key_bundle",
          attrs: {},
          content: Buffer.concat([salt, iv, bundle]),
        },
        {
          tag: "companion_identity_public",
          attrs: {},
          content: identity.pubKey,
        },
        { tag: "link_code_pairing_ref", attrs: {}, content: ref },
      ]),
    );
  }

  private companionHello(jid: string, wrappedEphemeral: Buffer): BinaryNode {
    const { browser, browserDisplay } = this.sock.config;
    return this.regIq(
      {
        jid,
        stage: "companion_hello",
        should_show_push_notification: "true",
      },
      [
        {
          tag: "link_code_pairing_wrapped_companion_ephemeral_pub",
          attrs: {},
          content: wrappedEphemeral,
        },
        {
          tag: "companion_server_auth_key_pub",
          attrs: {},
          content: this.sock.auth.creds.noiseKey.pubKey,
        },
        {
          tag: "companion_platform_id",
          attrs: {},
          content: Buffer.from(getCompanionPlatformId(browser)),
        },
        {
          tag: "companion_platform_display",
          attrs: {},
          content: Buffer.from(browserDisplay ?? "Chrome (Windows)"),
        },
        { tag: "link_code_pairing_nonce", attrs: {}, content: Buffer.alloc(1) },
      ],
    );
  }

  private regIq(
    attrs: Record<string, string>,
    content: BinaryNode[],
  ): BinaryNode {
    return {
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "md" },
      content: [{ tag: "link_code_companion_reg", attrs, content }],
    };
  }

  private async wrapEphemeral(
    pubKey: Uint8Array,
    code: string,
  ): Promise<Buffer> {
    const salt = randomBytes(SALT_LENGTH);
    const iv = randomBytes(CTR_IV_LENGTH);
    const key = await derivePairingCodeKey(code, salt);
    return Buffer.concat([salt, iv, aesEncryptCTR(pubKey, key, iv)]);
  }

  private async unwrapEphemeral(
    wrapped: Buffer,
    code: string,
  ): Promise<Buffer> {
    const ivEnd = SALT_LENGTH + CTR_IV_LENGTH;
    const key = await derivePairingCodeKey(
      code,
      wrapped.subarray(0, SALT_LENGTH),
    );
    return aesDecryptCTR(
      wrapped.subarray(ivEnd),
      key,
      wrapped.subarray(SALT_LENGTH, ivEnd),
    );
  }
}
