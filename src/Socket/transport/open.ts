import { WA_ORIGIN } from "../../defaults";

export const withRoutingInfo = (url: string, routingInfo?: Uint8Array) => {
  if (!routingInfo?.length) {
    return url;
  }
  const out = new URL(url);
  out.searchParams.set("ED", Buffer.from(routingInfo).toString("base64url"));
  return out.toString();
};

export const openFastest = (
  urls: readonly string[],
  proxy: string | undefined,
  callbacks: {
    onOpen: (ws: WebSocket) => void;
    onFail: (error: Error) => void;
  },
): (() => void) => {
  let done = false;
  let failed = 0;
  const closeAll = (reason: string, except?: WebSocket) => {
    for (const ws of sockets) {
      if (ws !== except) {
        ws.close(1000, reason);
      }
    }
  };

  const sockets = urls.map((url) => {
    const headers = { Origin: WA_ORIGIN };
    const ws = new WebSocket(url, proxy ? { headers, proxy } : { headers });
    ws.binaryType = "arraybuffer";
    ws.addEventListener("open", () => {
      if (done) {
        ws.close(1000, "loser socket");
        return;
      }
      done = true;
      closeAll("loser socket", ws);
      callbacks.onOpen(ws);
    });
    ws.addEventListener("error", () => {});
    ws.addEventListener("close", (event) => {
      if (done || ++failed < urls.length) {
        return;
      }
      done = true;
      const code = Number(event.code);
      const reason = String(event.reason);
      callbacks.onFail(
        new Error(`Could not connect (${code}${reason ? `: ${reason}` : ""})`),
      );
    });
    return ws;
  });

  return () => {
    if (done) {
      return;
    }
    done = true;
    closeAll("aborted");
  };
};
