import {
  groupDecryptBatchAsync,
  groupProcessDistributionMessage,
} from "@skidy89/signal-protocol";
import { KeyedMutex } from "../../utils";
import type { Socket } from "../socket";
import { signalAddress } from "./sessions";

/**
 * Group sender keys, one per group and sending device. Each sender hands us
 * theirs inside a one-to-one message. Records live in the key store under
 * `sender-key`; changes to one go through a lock, as in `SignalSessions`.
 */
export class SenderKeys {
  private readonly locks = new KeyedMutex();

  constructor(private readonly sock: Socket) {}

  /** saves the sender key a device gave us for a group */
  async store(group: string, sender: string, distribution: Uint8Array) {
    const id = this.recordId(group, sender);
    await this.locks.run(id, async () =>
      this.saveRecord(
        id,
        groupProcessDistributionMessage(
          await this.loadRecord(id),
          Buffer.from(distribution),
        ),
      ),
    );
  }

  async decrypt(group: string, sender: string, ciphertext: Uint8Array) {
    const id = this.recordId(group, sender);
    return this.locks.run(id, async () => {
      const record = await this.loadRecord(id);
      if (!record) throw new Error(`No sender key from ${sender} in ${group}`);
      const [batch] = await groupDecryptBatchAsync([
        { record, msgs: [Buffer.from(ciphertext)] },
      ]);
      const result = batch?.results[0];
      if (!result?.plaintext || !batch?.newRecord) {
        throw new Error(
          `Decrypting skmsg from ${sender} failed: ${result?.error}`,
        );
      }
      await this.saveRecord(id, batch.newRecord);
      return result.plaintext;
    });
  }

  private recordId(group: string, sender: string) {
    return `${group}::${signalAddress(sender)}`;
  }

  private async loadRecord(id: string) {
    const record = (await this.sock.auth.keys.get("sender-key", [id]))[id];
    return record ? Buffer.from(record) : null;
  }

  private saveRecord(id: string, record: Uint8Array) {
    return this.sock.auth.keys.set({ "sender-key": { [id]: record } });
  }
}
