import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  getBinaryContent,
  getChild,
  getContentString,
  type EdgeRoutingStanza,
} from "../../utils";
import type { Socket } from "../socket";

/** the longest routing info WhatsApp Web accepts */
const MAX_ROUTING_INFO_BYTES = 1024;

/**
 * `<ib><edge_routing><routing_info>`: an opaque blob naming the edge server
 * that holds our session. Saved for the next connection, which sends it in
 * the URL (`?ED=`) and in front of the handshake (`buildIntroHeader`). It
 * gets no ack and doesn't make us reconnect.
 */
export const handleEdgeRouting = async (
  sock: Socket,
  node: EdgeRoutingStanza,
) => {
  const routing = getChild(node, "edge_routing");
  const routingInfo = getBinaryContent(getChild(routing, "routing_info"));
  if (!routingInfo?.length || routingInfo.length > MAX_ROUTING_INFO_BYTES) {
    return;
  }
  const { creds } = sock.auth;
  // WhatsApp Web ignores `dns_domain`, so its stanza type doesn't have it
  const untyped: BinaryNode | undefined = routing;
  const dnsDomain =
    getContentString(getChild(untyped, "dns_domain")) ?? creds.dnsDomain;
  if (creds.routingInfo?.equals(routingInfo) && creds.dnsDomain === dnsDomain) {
    return;
  }
  await sock.updateCreds({ routingInfo, dnsDomain });
  sock.logger?.log("[IB] saved routing info", routingInfo.length, "bytes");
};
