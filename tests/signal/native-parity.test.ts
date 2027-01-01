import {
  appStateContentMac,
  appStateIndexMac,
  generateKeyPair,
  parsePrekeyMessage,
  sessionEncryptManyAsync,
  sessionHaveOpen,
  sessionProcessPrekeyBundle,
  signMessage,
} from "@skidy89/signal-protocol";
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  encryptMutation,
  expandKey,
  indexMacOf,
} from "../../src/Socket/app-state/crypto";
import { hasOpenSession } from "../../src/Socket/signal/records";
import { readPreKeyIds } from "../../src/Socket/signal/sessions";

const pkmsg = async (
  preKeyId?: number,
  previous: Buffer | null = null,
  registrationId = 77,
) => {
  const identity = generateKeyPair();
  const signedPreKey = generateKeyPair();
  const preKey = generateKeyPair();
  const record = sessionProcessPrekeyBundle(previous, generateKeyPair(), {
    registrationId,
    identityKey: identity.pubKey,
    signedPreKeyId: 9,
    signedPreKey: signedPreKey.pubKey,
    signedPreKeySignature: signMessage(identity.privKey, signedPreKey.pubKey),
    ...(preKeyId === undefined ? {} : { preKeyId, preKey: preKey.pubKey }),
  });
  const [sent] = await sessionEncryptManyAsync(
    [{ record, plaintext: randomBytes(20) }],
    generateKeyPair().pubKey,
    1,
  );
  return { record, body: sent!.body! };
};

describe("pkmsg pre-key ids", () => {
  test.each([31, undefined])("preKeyId %p", async (preKeyId) => {
    const { body } = await pkmsg(preKeyId);
    const native = parsePrekeyMessage(body);
    expect(readPreKeyIds(body)).toEqual({
      preKeyId: native.preKeyId,
      signedPreKeyId: native.signedPreKeyId,
      identityKey: native.identityKey,
    });
  });

  test("refuses what skid-signal refuses", async () => {
    const { body } = await pkmsg(3);
    const wrongVersion = Buffer.from(body);
    wrongVersion[0] = 0x22;
    for (const bad of [Buffer.alloc(0), wrongVersion, body.subarray(0, 1)]) {
      expect(() => parsePrekeyMessage(bad)).toThrow();
      expect(() => readPreKeyIds(bad)).toThrow();
    }
  });
});

describe("open sessions", () => {
  test("cached answer matches sessionHaveOpen", async () => {
    const { record } = await pkmsg(5);
    const view = Buffer.from(record.buffer, record.byteOffset, record.length);
    expect(hasOpenSession(record)).toBe(sessionHaveOpen(record));
    expect(hasOpenSession(view)).toBe(true);
    const pooled = Buffer.from(record);
    expect(hasOpenSession(pooled)).toBe(sessionHaveOpen(pooled));
  });
});

describe("app state MACs", () => {
  test("same as skid-signal's", () => {
    const key = expandKey("0102ab", randomBytes(32));
    for (const operation of [0, 1] as const) {
      const index = ["mute", `${operation}@s.whatsapp.net`];
      const mutation = encryptMutation(key, {
        operation,
        index,
        value: {},
        actionVersion: 2,
      });
      const content = mutation.blob.subarray(0, -32);
      expect(mutation.valueMac).toEqual(
        appStateContentMac(
          operation,
          content,
          Buffer.from(key.id, "hex"),
          key.valueMac,
        ),
      );
      expect(indexMacOf(key, index)).toBe(
        appStateIndexMac(
          Buffer.from(JSON.stringify(index)),
          key.index,
        ).toString("base64"),
      );
    }
  });
});
