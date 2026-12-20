# pawsocket

[![AI-DECLARATION: pair](https://img.shields.io/badge/䷼%20AI--DECLARATION-pair-ffedd5?labelColor=ffedd5)](https://ai-declaration.md)

Pawsocket is a bun based whatsapp socket using the new feature [Bun Aot](https://bun.com/docs/compiler/aot)
This library is intended for users who want **raw speed** and **low memory usage** without migrating to Rust or Go

## Before you use it

This library is still new, bugs and breaking changes may occur between versions
i recommend giving it a try, but avoid **production** for now.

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

**CleanSocket**: Closes the socket every certain minutes to have a refreshed session
**Paired by**: cleanSocketMs
**What improves**: Closing the socket for refresh its a good practice for healthy sockets, 1h each will clean up caches and re-open the connection.
does **NOT** close the connection if its being used, so you wouldnt never miss a message

This is a **recommended** feature, pairing it with **BetterReconnect** is not tested.

**BetterReconnect**: You dont need to call `connect()` again when a socket closes.
**What improves**: Your code stays cleaner. as you dont need to handle any type of reconnection, stops when the server refuses to reconnect or **willReconnect** is set as false

This is a **recommended** feature. cleans your code and you dont need to worry about handling it yourself.

**DebugLogger**: Logs every message, recv, lid-mapping learnings and everything the message does.

Enabling this feature should be only used on **Development** as it slows down recv messages

**CachedKeys**: keeps recently used signal keys in memory (LRU) in front of the auth store, so hot keys don't hit disk on every read

this is a **optional** feature, as you may see almost not gain in enabling this feature

TODO!
