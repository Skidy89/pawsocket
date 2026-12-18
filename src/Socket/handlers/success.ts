import type { BinaryNode } from "@skidy89/signal-protocol";
import { S_WHATSAPP_NET } from "../../utils";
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

export const sendPassiveIq = (sock: Socket, tag: "active" | "passive") =>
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
    await sock.updateCreds({
      registered: true,
      me: { ...me, lid: info.lid ?? me.lid },
    });
  }

  try {
    await sock.prekeys.uploadIfRequired();
  } catch (error) {
    sock.reportError(error);
  }
  await sendPassiveIq(sock, "active");
  sock.sendUnifiedSession();

  sock.logger?.log("[LOGIN] ready", info);
  sock.emit("ready", info);
};
