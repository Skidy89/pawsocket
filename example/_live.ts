import { makeSocket } from "../src/index";
import qrc from "qrcode-terminal";
import { format } from "util";


const sock = makeSocket({
  id: "example",
  authType: "sqlite", // always perserve the session in a sqlite database, unless you dont compile it
  features: [
    "OptimalCache",
    "EagerOffline",
    "BatchedWrites",
    "BetterReconnect",
    "saveMessages",
  ],
  defaultSyncType: "full",
});
sock.on("close", (info) => console.log("[socket close]", info));
sock.on("error", (error) => console.error("[socket error]", error));
sock.on("qr", (qr) => qrc.generate(qr, { small: true }));
sock.on("ready", () => console.log("[ready] logged in"));
sock.on("message", async (msg) => {
  console.log("[message]", msg.key, format(msg.message));

});
sock.on("group-history", (history) => console.log("[group-history]", history));
sock.on("app-state", (state) => console.log("[app-state]", state));
sock.on("presence", (presence) => console.log("[presence]", presence));

try {
  await sock.connect();
} catch (error) {
  console.error("[connect failed]", error);
  await sock.end();
  process.exit(1);
}

process.on("SIGINT", async () => {
  await sock.end();
  process.exit(0);
});
