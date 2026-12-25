import type { BinaryNode } from "@skidy89/signal-protocol";
import { S_WHATSAPP_NET, toError } from "../../utils";
import type { Socket } from "../socket";

/** what the server tells us in `<success>` */
export interface LoginInfo {
  /** our LID device JID, e.g. `1724...:14@lid` */
  lid?: string;
  /** the edge location that served us, e.g. `rva` */
  location?: string;
  /** when this companion device was created (unix seconds) */
  creation?: number;
  /** server clock at login (unix seconds) */
  serverTime?: number;
  abprops?: string;
}

const parseSuccess = ({ attrs }: BinaryNode): LoginInfo => ({
  lid: attrs["lid"],
  location: attrs["location"],
  creation: attrs["creation"] ? Number(attrs["creation"]) : undefined,
  serverTime: attrs["t"] ? Number(attrs["t"]) : undefined,
  abprops: attrs["abprops"],
});

export const sendPassiveIq = async (sock: Socket, tag: "active" | "passive") =>
  sock.query({
    tag: "iq",
    attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "passive" },
    content: [{ tag, attrs: {} }],
  });

export const handleSuccess = async (sock: Socket, node: BinaryNode) => {
  const info = parseSuccess(node);
  sock.updateServerTime(node);

  const { me } = sock.auth.creds;
  if (me) {
    const lid = info.lid ?? me.lid;
    await sock.updateCreds({
      registered: true,
      me: { id: me.id, name: me.name, lid },
    });
    if (lid) {
      await sock.lidMapping.learnExtracted([
        { source: "own-account", pairs: [{ lid, pn: me.id }] },
      ]);
    }
  }

  try {
    await sock.prekeys.uploadIfRequired();
  } catch (error) {
    sock.reportError(error);
  }
  await sendPassiveIq(sock, "active");
  try {
    await sock.prekeys.verifyDigest();
  } catch (error) {
    sock.logger?.warn("[PREKEYS] digest failed", toError(error).message);
  }
  sock.sendUnifiedSession();
  sock.props.fetch().catch((error: unknown) => sock.reportError(error));

  sock.logger?.log("[LOGIN] ready", info);
  sock.onReady();
  try {
    await sock.presence.restore();
    await sock.appState.syncer.start();
  } catch (error) {
    sock.reportError(error);
  }
  sock.emit("ready", info);
};
