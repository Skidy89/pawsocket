import { iqResult } from "../../utils";
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { Socket } from "../socket";
import { getPairDeviceRefs, isPairDeviceIq, rotateQrs } from "./pair-device";
import { isPairSuccessIq, verifyPairSuccess } from "./pair-success";

export class Pairing {
  private qrRotation: ReturnType<typeof rotateQrs> | null = null;

  constructor(private readonly sock: Socket) {}

  register() {
    this.sock.onNode(isPairDeviceIq, (node) => this.onPairDevice(node));
    this.sock.onNode(isPairSuccessIq, async (node) => this.onPairSuccess(node));
  }

  stop() {
    this.qrRotation?.stop();
    this.qrRotation = null;
    this.sock.pairingCode.stop();
  }

  private onPairDevice(node: BinaryNode) {
    this.sock.sendNode(iqResult(node));
    this.stop();
    // someone may be typing a code in
    if (this.sock.pairingCode.resume()) {
      return;
    }
    const { auth, config } = this.sock;
    this.qrRotation = rotateQrs(
      getPairDeviceRefs(node),
      auth.creds,
      config.browser,
      {
        firstMs: config.qrFirstTimeoutMs,
        nextMs: config.qrTimeoutMs,
        onQr: (qr) => {
          this.sock.emit("qr", qr);
        },
        onExhausted: () => this.sock.abandonPairing(4408, "QR refs exhausted"),
      },
    );
  }

  private async onPairSuccess(stanza: BinaryNode) {
    this.stop();
    this.sock.updateServerTime(stanza);
    let paired;
    try {
      paired = verifyPairSuccess(stanza, this.sock.auth.creds);
    } catch (error) {
      this.sock.reportError(error);
      this.sock.abandonPairing(4401, "Pairing failed");
      return;
    }
    const { account, signalIdentities, me } = paired.creds;
    await this.sock.updateCreds({
      account,
      signalIdentities,
      me,
      pairing: {},
    });
    this.sock.sendNode(paired.reply);
    this.sock.logger?.log("[PAIR] paired as", paired.jid);
  }
}
