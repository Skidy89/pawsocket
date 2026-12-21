import { makeSocket } from "../src/index";
import qrc from "qrcode-terminal";
import { format } from "util";

const sock = makeSocket({
  id: "example",
  authType: "sqlite", // always perserve the session in a sqlite database, unless you dont compile it
  features: [
    // recommended features for a bot
    "OptimalCache",
    "EagerOffline",
    "BatchedWrites",
    "BetterReconnect",
    "DebugLogger",
    "CleanSocket",
  ],
  defaultSyncType: "full",
  browser: ["Paw socket", "safari", "1.0.0"],
  browserDisplay: "Chrome (Windows)",
});
sock.on("qr", async (qr) => {
  //const d = await sock.requestPairingCode("");
  //console.log("[pairing code]", d);
  qrc.generate(qr, { small: true });
});
sock.on("close", (d) => console.log(d));
sock.on("error", (d) => console.log(d));

sock.on("ready", () => console.log("[ready] logged in"));
sock.on("message", async (msg) => {
  console.log("[message]", msg.key, format(msg.message));
  const content =
    msg.message?.conversation ?? msg.message?.extendedTextMessage?.text;
  if (content?.toLowerCase() === "ping") {
    await sock.sendMessage(msg.key.remoteJid!, { text: "pong" });
  }
  if (content?.toLowerCase() === "media") {
    const fetchedStream = await fetch(
      "https://wallpaperaccess.com/full/317501.jpg",
    );
    const stream = await fetchedStream.blob();
    await sock.sendMessage(msg.key.remoteJid!, {
      image: stream,
      caption: "hello",
    });
    await sock.relayMessage(msg.key.remoteJid!, {
      extendedTextMessage: {
        text: "hello from relay",
      },
    });
  }
  if (content?.toLowerCase() === "subbot") {
    // test of socket within socket
    const id = msg.key.remoteJid?.split("@")[0];
    const d = await makeSocket({
      id: `subbot-${id}`,
      authType: "sqlite",
      features: ["OptimalCache", "EagerOffline", "BatchedWrites"],
    });
    await d.connect();
    d.on("qr", async () => {
      const qrc = await d.requestPairingCode(
        msg.key.senderAlt! || msg.key.senderJid || msg.key.remoteJid,
      );
      await sock.sendMessage(
        msg.key.remoteJid!,
        {
          text: `${qrc}`,
        },
        { waitForAck: true },
      );
    });
    d.on("ready", async () => {
      console.log("[subbot ready]");
      await d.sendMessage(msg.key.remoteJid!, { text: "hello from subbot" });
    });
  }
});
sock.on("group-update", (update) => {
  console.log("[group update]", update);
});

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
