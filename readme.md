# pawsocket

> [!IMPORTANT]
> this library is still a **Heavy Wip**
> it lacks of functions and may not be estable yet.
> please report any [issues](https://github.com/Skidy89/pawsocket/issues) or make a [Pull request](https://github.com/Skidy89/pawsocket/pulls)

[![AI-DECLARATION: pair](https://img.shields.io/badge/䷼%20AI--DECLARATION-pair-ffedd5?labelColor=ffedd5)](https://ai-declaration.md)

Pawsocket is a bun based whatsapp socket using the new feature [Bun Aot](https://bun.com/docs/compiler/aot)
This library is intended for users who want **raw speed** and **low memory usage** without migrating to Rust or Go

## Install

you can install it via bun

```bash
bun i @skidy89/pawsocket
```

## Setting up a connection

Setting up is way easier than baileys & zapo, since the lib handles everything for you
you only set a minimal connection

```ts
import qrc from "qrcode-terminal";
const sock = makeSocket({
  id: "example",
  authType: "sqlite", // you can use the memory auth type for quick testing
  features: [
    "OptimalCache", // ALWAYS RECOMENDED
  ],
});
sock.on("qr", (qr) => qrc.generate(qr, { small: true }));

sock.connect();
```

You only need 4 lines of code to set up your bot, you only need to listen to the handlers u wanna use

## Features

**OptimalCache**: Handles every possible metadata refresh for you.
**Currently handles**: GroupInfo, DeviceLists
**What improves**: With this cache you dont need to ask to whatsapp from GroupInfo and Devices making the roundtrip like this:

Sending **First** message:
Socket asks for Devices and GroupInfo -> Whatsapp query -> Whatsapp provides Devices/GroupInfo -> Socket encrypt -> Sending -> Waiting ack -> Acked!

Sending the **Second** messsage:
Socket encrypt -> Sending -> Waiting ack -> Acked!

This is a **recommended** feature, Using this feature makes you write less code. you dont need to cache by yourself.

**BatchedWrites**: Stores keys and messages that come at the same time in.
**Currently handles**: AuthState keys
**What improves**: Its a minimal increment on batching, doesnt actually do much and only **certain**: Times you would see a real difference

Using this feature is **optional**, since it improves a bit to nothing compared to dont having it

**BetterSocket**: Closes the socket every certain minutes to have a refreshed session
**Paired by**: cleanSocketMs
**What improves**: Closing the socket for refresh its a good practice for healthy sockets, 1h each will clean up caches and re-open the connection.
does **NOT** close the connection if its being used, so you wouldnt never miss a message

This is a **recommended** feature, pair it with **BetterReconnect** to also delete dead sessions (see below).

**BetterReconnect**: You dont need to call `connect()` again when a socket closes.
**What improves**: Your code stays cleaner. as you dont need to handle any type of reconnection, stops when the server refuses to reconnect or **willReconnect** is set as false

This is a **recommended** feature. cleans your code and you dont need to worry about handling it yourself.

**BetterReconnect + BetterSocket**: With both enabled, a session that can't be recovered (logged out, unlinked from the phone, locked or banned) is deleted for you.
**What is kept**: The messages saved by **SaveMessages**. Temporary bans, an outdated version or a session opened elsewhere don't delete anything.

```ts
sock.on("session-removed", ({ code, reason }) => {
  // this socket is done, make a new one to log in again
});
```

**DebugLogger**: Logs every message, recv, lid-mapping learnings and everything the message does.

Enabling this feature should be only used on **Development** as it slows down recv messages

**CachedKeys**: keeps recently used signal keys in memory (LRU) in front of the auth store, so hot keys don't hit disk on every read

this is a **optional** feature, as you may see almost not gain in enabling this feature

**SaveMessages**: saves all messages into a different db, you do not require this to decrypt **Bot** messages

## sending a message

Pawsocket provides a similar api of baileys, after opening a connection you can send a message like this:

```ts
await sock.sendMessage(msg.key.remoteJid!, { text: "hello from paw socket!" });
```

If you wanna build your own message, use the relayMessage function instead:

```ts
await sock.relayMessage(msg.key.remoteJid!, {
  extendedTextMessage: {
    text: "hello from paw socket!",
  },
});
```

relayMessages and sendMessages waits for an ack before finishing, if you wanna send the message without expecting any ack use it like this

```ts
await sock.relayMessage(
  msg.key.remoteJid!,
  {
    extendedTextMessage: {
      text: "hello from paw socket!",
    },
  },
  { waitForAck: false },
);
```

disabling waitForAck makes your promise resolve in around 1ms! (with OptimalCache as feature)
while waiting makes you wait 100ms. i dont recommend waiting for ack unless the server rejects your message

## pairing code

requesting a pairing code is almost the save as baileys, with a few changes

- it accepts **lid** and **jid**, tries to retrieve their jid with the learned lidMappings, throws a err if it cant find it
- if the user fails to pairing, you dont need to do anything else. baileys throws a 401 err

you can request a pairing code like this

```ts
await d.requestPairingCode("0@lid"); // or 0@s.whatsapp.net
```

with custom code

```ts
await d.requestPairingCode("0@lid", "12345678"); // or 0@s.whatsapp.net
```

## making your own functionality

you may need to listen sometimes to raw binaryNodes to write your own stuff, listen to "node" and enable the feature "DebugLogger" for extra info

```ts
sock.on("node", async (binaryNode) => {
  // your logic here
});
```

## License

Licensed under [MIT License](https://github.com/skidy89/pawsocket/blob/master/LICENSE)

## Disclaimer

This project is an independent implementation for engineering and interoperability research. It is not affiliated with or endorsed by WhatsApp
