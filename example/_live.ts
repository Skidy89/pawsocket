import { makeSocket, type IncomingMessage } from "../src/index";
import { generate } from "qrcode-terminal";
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
sock.on("qr", (qr) => {
  //const d = await sock.requestPairingCode("");
  //console.log("[pairing code]", d);
  generate(qr, { small: true });
});
const logError = (error: unknown) => console.error("[error]", error);

sock.on("close", (d) => console.log(d));
sock.on("error", (d) => console.log(d));

sock.on("ready", () => console.log("[ready] logged in"));
const onMessage = async (msg: IncomingMessage) => {
  console.log("[message]", msg.key, format(msg.message));
  const content =
    msg.message.conversation ?? msg.message.extendedTextMessage?.text;
  if (content?.toLowerCase() === "ping") {
    await sock.sendMessage(msg.key.remoteJid, { text: "pong" });
  }
  if (content?.toLowerCase() === "media") {
    const fetchedStream = await fetch(
      "https://wallpaperaccess.com/full/317501.jpg",
    );
    const stream = await fetchedStream.blob();
    await sock.sendMessage(msg.key.remoteJid, {
      image: stream,
      caption: "hello",
    });
    await sock.relayMessage(msg.key.remoteJid, {
      extendedTextMessage: {
        text: "hello from relay",
      },
    });
  }
  if (content?.toLowerCase() === "subbot") {
    // test of socket within socket
    const id = msg.key.remoteJid.split("@")[0];
    const d = makeSocket({
      id: `subbot-${id}`,
      authType: "sqlite",
      features: ["OptimalCache", "EagerOffline", "BatchedWrites"],
    });
    await d.connect();
    const sendPairingCode = async () => {
      const code = await d.requestPairingCode(
        msg.key.senderAlt || msg.key.senderJid || msg.key.remoteJid,
      );
      await sock.sendMessage(
        msg.key.remoteJid,
        {
          text: code,
        },
        { waitForAck: true },
      );
    };
    d.on("qr", () => {
      sendPairingCode().catch(logError);
    });
    d.on("ready", () => {
      console.log("[subbot ready]");
      d.sendMessage(msg.key.remoteJid, { text: "hello from subbot" }).catch(
        logError,
      );
    });
  }
};
sock.on("message", (msg) => {
  onMessage(msg).catch(logError);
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

const shutdown = async () => {
  try {
    await sock.end();
  } catch (error) {
    logError(error);
  }
  process.exit(0);
};
process.on("SIGINT", () => {
  shutdown().catch(logError);
});
