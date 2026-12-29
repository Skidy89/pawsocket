import {
  groupDecryptBatchAsync,
  groupEncryptWithSkdm,
  groupProcessDistributionMessage,
} from "@skidy89/signal-protocol";
import { asBuffer } from "../../utils";
import { recordKeyId } from "../messages/sender-key-rotation";
import type { Socket } from "../socket";
import { resolveAddress, type DeviceAddress } from "./address";
import { decryptBatch, decryptSingle, type BatchResult } from "./batch";
import { SignalRecords } from "./records";

/** a `skmsg` ciphertext, its group, and the device that sent it */
export interface GroupBatchMessage {
  group: string;
  sender: string;
  ciphertext: Uint8Array;
}

export interface EncryptedGroupMessage {
  ciphertext: Buffer;
  /** our sender key, for members who don't have it: they can read from this message on */
  distribution: Buffer;
}

const contextOf = (group: string, sender: string) =>
  `skmsg from ${sender} in ${group}`;

/**
 * Group sender keys, one per group and sending device. Each sender hands us
 * theirs inside a one-to-one message, and so do we with ours.
 */
export class SenderKeys {
  private readonly records: SignalRecords;

  constructor(private readonly sock: Socket) {
    this.records = new SignalRecords(sock.auth.keys, "sender-key");
  }

  /** saves the sender key a device gave us for a group */
  async store(group: string, sender: string, distribution: Uint8Array) {
    await this.records.update(
      await this.address(group, sender),
      async (record) => ({
        record: groupProcessDistributionMessage(record, asBuffer(distribution)),
        result: undefined,
      }),
    );
  }

  /** encrypts already padded content with our own sender key, created on first use */
  async encrypt(
    group: string,
    plaintext: Uint8Array,
  ): Promise<EncryptedGroupMessage> {
    const { me } = this.sock.auth.creds;
    if (!me) {
      throw new Error("Cannot encrypt for a group before login");
    }
    return this.records.update(
      await this.address(group, me.id),
      async (record) => {
        const { ciphertext, skdm, newRecord } = groupEncryptWithSkdm(
          record,
          asBuffer(plaintext),
        );
        return {
          record: newRecord,
          result: { ciphertext, distribution: skdm },
        };
      },
    );
  }

  /** whether we have a key of our own for the group */
  async has(group: string): Promise<boolean> {
    const { me } = this.sock.auth.creds;
    if (!me) {
      return false;
    }
    return !!(await this.records.get(await this.address(group, me.id)));
  }

  async ownKeyId(group: string): Promise<number | undefined> {
    const { me } = this.sock.auth.creds;
    if (!me) {
      return undefined;
    }
    const record = await this.records.get(await this.address(group, me.id));
    return record ? recordKeyId(record) : undefined;
  }

  /** forgets our own key, so that the next message uses one that former members don't have */
  async rotate(group: string) {
    const { me } = this.sock.auth.creds;
    if (me) {
      await this.records.delete(await this.address(group, me.id));
    }
  }

  async decrypt(group: string, sender: string, ciphertext: Uint8Array) {
    return this.records.update(
      await this.address(group, sender),
      async (record) =>
        decryptSingle(groupDecryptBatchAsync, record, {
          context: contextOf(group, sender),
          ciphertext,
        }),
    );
  }

  /** decrypts a burst of `skmsg`; see {@link decryptBatch} */
  async decryptBatch(
    messages: readonly GroupBatchMessage[],
  ): Promise<BatchResult[]> {
    return decryptBatch(
      this.records,
      groupDecryptBatchAsync,
      messages.map(({ group, sender, ciphertext }) => ({
        group,
        sender,
        ciphertext,
        context: contextOf(group, sender),
      })),
      async ({ group, sender }) => this.address(group, sender),
    );
  }

  private async address(group: string, sender: string): Promise<DeviceAddress> {
    const { current, previous } = await resolveAddress(
      sender,
      this.sock.lidMapping,
    );
    return {
      current: `${group}::${current}`,
      previous: previous ? `${group}::${previous}` : undefined,
    };
  }
}
