import {
  iqResult,
  type PairDeviceStanza,
  type PairSuccessStanza,
} from "../../utils";
import type { Socket } from "../socket";
import { getPairDeviceRefs, isPairDeviceIq, rotateQrs } from "./pair-device";
import { isPairSuccessIq, verifyPairSuccess } from "./pair-success";

export class Pairing {
  private qrRotation: ReturnType<typeof rotateQrs> | null = null;

  constructor(private readonly sock: Socket) {}

  register() {
    this.sock.onNode(isPairDeviceIq, (node) => this.onPairDevice(node));
    this.sock.onNode(isPairSuccessIq, (node) => this.onPairSuccess(node));
  }

  stop() {
    this.qrRotation?.stop();
    this.qrRotation = null;
  }

  private onPairDevice(node: PairDeviceStanza) {
    this.sock.sendNode(iqResult(node));
    this.stop();
    const { auth, config } = this.sock;
    this.qrRotation = rotateQrs(
      getPairDeviceRefs(node),
      auth.creds,
      config.browser,
      {
        firstMs: config.qrFirstTimeoutMs,
        nextMs: config.qrTimeoutMs,
        onQr: (qr) => this.sock.emit("qr", qr),
        onExhausted: () => this.sock.close(4408, "QR refs exhausted"),
      },
    );
  }

  private async onPairSuccess(stanza: PairSuccessStanza) {
    this.stop();
    this.sock.updateServerTime(stanza);
    let paired;
    try {
      paired = verifyPairSuccess(stanza, this.sock.auth.creds);
    } catch (error) {
      this.sock.reportError(error);
      this.sock.close(4401, "Pairing failed");
      return;
    }
    await this.sock.updateCreds(paired.creds);
    this.sock.sendNode(paired.reply);
    this.sock.logger?.log("[PAIR] paired as", paired.jid);
  }
}
