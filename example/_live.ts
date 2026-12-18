import { makeSocket } from "../src/index";
import qrc from "qrcode-terminal";

const authType = process.argv[2] === "sqlite" ? "sqlite" : "memory";

const sock = makeSocket({ authType, features: ["CachedKeys", "DebugLogger"] });
sock.on("close", (info) => console.log("[socket close]", info));
sock.on("error", (error) => console.error("[socket error]", error));
sock.on("qr", (qr) => qrc.generate(qr, { small: true }));
sock.on("ready", () => console.log("[ready] logged in"));
sock.on("message", (msg) => console.log("[message]", msg));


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
