import type { BinaryNode } from "@skidy89/signal-protocol";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { resolveConfig, type SocketConfig } from "../../src/config";
import { Socket } from "../../src/Socket/socket";
import { Backoff } from "../../src/Socket/transport";
import { makeMemoryAuthState } from "../../src/utils/auth";
import { NoiseHandshake } from "../../src/utils/noise";
import { toError } from "../../src/utils/utils";

const restores: (() => unknown)[] = [];
afterEach(async () => {
  for (const restore of restores.splice(0).toReversed()) {
    await restore();
  }
});

/** a server that takes each connection, unless told to refuse the next ones */
class FakeServer {
  refusing = 0;
  connections: FakeWebSocket[] = [];
  attempts = 0;
  sent: BinaryNode[] = [];
}

class FakeWebSocket {
  static server: FakeServer;
  static readonly OPEN = 1;
  readyState = 0;
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();

  constructor(readonly url: string) {
    const { server } = FakeWebSocket;
    server.attempts++;
    queueMicrotask(() => {
      if (server.refusing > 0) {
        server.refusing--;
        this.closeWith(1006, "refused");
        return;
      }
      this.readyState = 1;
      server.connections.push(this);
      this.dispatch("open", {});
    });
  }
  /** the first thing sent is the client hello; a frame with one byte answers it */
  send() {
    if (this.hasHello) {
      return;
    }
    this.hasHello = true;
    queueMicrotask(() =>
      this.dispatch("message", { data: new Uint8Array([0, 0, 1, 7]).buffer }),
    );
  }
  private hasHello = false;
  close(code = 1000, reason = "") {
    queueMicrotask(() => this.closeWith(code, reason));
  }
  terminate() {}
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  private dispatch(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
  closeWith(code: number, reason: string) {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.dispatch("close", { code, reason });
  }
}

const setup = (config: SocketConfig) => {
  const server = new FakeServer();
  FakeWebSocket.server = server;
  const realWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  const spies = [
    spyOn(
      NoiseHandshake.prototype,
      "readServerHelloAndBuildClientFinish",
    ).mockReturnValue(Buffer.alloc(1)),
    spyOn(NoiseHandshake.prototype, "finishSocket").mockReturnValue({
      send: (node: BinaryNode) => {
        server.sent.push(node);
        return Buffer.alloc(1);
      },
      receive: () => [],
    } as never),
    spyOn(Backoff.prototype, "next").mockReturnValue(1),
  ];
  const sock = new Socket({ waWebSocketUrl: "wss://test", ...config });
  const closes: { code: number; reason: string; willReconnect: boolean }[] = [];
  sock.on("close", (info) => closes.push(info));
  sock.on("open", () => sock.onReady());
  restores.push(
    () => {
      globalThis.WebSocket = realWebSocket;
      for (const spy of spies) {
        spy.mockRestore();
      }
    },
    async () => sock.end(),
  );
  return { sock, server, closes };
};

const until = async (isDone: () => boolean) => {
  for (let i = 0; i < 400 && !isDone(); i++) {
    await Bun.sleep(5);
  }
  expect(isDone()).toBe(true);
};

describe("BetterReconnect", () => {
  test("connect() goes through failed attempts", async () => {
    const { sock, server, closes } = setup({ features: ["BetterReconnect"] });
    server.refusing = 3;
    await sock.connect();
    expect(server.attempts).toBe(4);
    expect(closes.map(({ willReconnect }) => willReconnect)).toEqual([
      true,
      true,
      true,
    ]);
  });

  test("without it, the first failure is final", async () => {
    const { sock, server } = setup({});
    server.refusing = 1;
    await expect(sock.connect()).rejects.toThrow("refused");
    await Bun.sleep(20);
    expect(server.attempts).toBe(1);
  });

  test("end() while trying rejects connect()", async () => {
    const { sock, server } = setup({ features: ["BetterReconnect"] });
    server.refusing = Infinity;
    // expect().rejects on a promise that is still pending blocks bun's event loop
    const failed = sock.connect().then(
      () => "connected",
      (error: unknown) => toError(error).message,
    );
    await until(() => server.attempts > 2);
    await sock.end();
    expect(await failed).toBe("Stopped connecting");
    const { attempts } = server;
    await Bun.sleep(20);
    expect(server.attempts).toBe(attempts);
  });

  test("a close listener that throws doesn't stop it", async () => {
    const { sock, server } = setup({ features: ["BetterReconnect"] });
    const errors: Error[] = [];
    sock.on("error", (error) => errors.push(error));
    await sock.connect();
    sock.once("close", () => {
      throw new Error("mine");
    });
    server.connections[0]!.closeWith(1006, "");
    await until(() => server.connections.length === 2);
    expect(errors.map(({ message }) => message)).toEqual(["mine"]);
  });

  test("new QRs after they run out, only with it", async () => {
    const better = setup({ features: ["BetterReconnect"] });
    await better.sock.connect();
    better.sock.abandonPairing(4408, "QR refs exhausted");
    await until(() => better.server.connections.length === 2);
    await better.sock.end();

    const plain = setup({});
    await plain.sock.connect();
    plain.sock.abandonPairing(4408, "QR refs exhausted");
    await until(() => plain.closes.length === 1);
    expect(plain.closes[0]?.willReconnect).toBe(false);
  });

  test("a refused login is final", async () => {
    const { sock, server, closes } = setup({ features: ["BetterReconnect"] });
    sock.on("error", () => {});
    await sock.connect();
    sock.nodes.dispatch({ tag: "failure", attrs: { reason: "401" } });
    server.connections[0]!.closeWith(1000, "");
    await Bun.sleep(20);
    expect(closes).toMatchObject([{ willReconnect: false }]);
    expect(server.attempts).toBe(1);
  });
});

describe("BetterSocket", () => {
  const CLEAN: SocketConfig = { features: ["BetterSocket"], cleanSocketMs: 30 };

  test("connects again, every time", async () => {
    const { sock, server, closes } = setup(CLEAN);
    await sock.connect();
    await until(() => server.connections.length >= 3);
    expect(closes[0]).toEqual({
      code: 1000,
      reason: "Clean restart",
      willReconnect: true,
    });
  });

  test("empties the caches, and what is stored stays", async () => {
    const { sock, closes } = setup({
      features: ["BetterSocket", "CachedKeys"],
      cleanSocketMs: 30,
    });
    const clear = spyOn(sock.auth, "clearCache");
    await sock.lidMapping.learn("900@lid", "100@s.whatsapp.net", "usync");
    await sock.connect();
    await until(() => closes.length > 0);
    expect(clear).toHaveBeenCalled();
    expect(await sock.lidMapping.getLid("100@s.whatsapp.net")).toBe("900@lid");
  });

  test("waits for what is being sent, and what comes later waits for it", async () => {
    const { sock, server, closes } = setup(CLEAN);
    const first = Promise.withResolvers<never>();
    const send = spyOn(sock.sending, "sendContent").mockReturnValueOnce(
      first.promise,
    );
    await sock.connect();
    const sending = sock.sendMessage("1@s.whatsapp.net", { text: "a" });
    await Bun.sleep(100);
    expect(closes).toEqual([]);

    const state: string[] = [];
    send.mockImplementation(async () => {
      state.push(sock.state);
      return {};
    });
    sock.once("close", () => {
      sock
        .sendMessage("1@s.whatsapp.net", { text: "b" })
        .catch((error: unknown) => sock.reportError(error));
    });
    first.resolve({} as never);
    await sending;
    await until(() => state.length === 1);
    expect(state).toEqual(["open"]);
    expect(server.connections.length).toBeGreaterThan(1);
  });

  test("if it can't connect again, what waits fails instead of hanging", async () => {
    const { sock, server, closes } = setup(CLEAN);
    await sock.connect();
    await sock.updateCreds({ me: { id: "100:1@s.whatsapp.net" } });
    server.refusing = Infinity;
    let outcome = "";
    sock.once("close", () => {
      sock
        .relayMessage("1@s.whatsapp.net", { conversation: "a" })
        .catch((error: unknown) => (outcome = toError(error).message));
    });
    await until(() => outcome !== "");
    expect(closes.length).toBeGreaterThan(1);
  });

  test("stops with end()", async () => {
    const { sock, server } = setup(CLEAN);
    await sock.connect();
    await sock.end();
    await Bun.sleep(80);
    expect(server.attempts).toBe(1);
  });
});

describe("id", () => {
  test("is part of the file names", () => {
    expect(resolveConfig({ id: "shop" })).toMatchObject({
      authPath: "pawsocket.shop.db",
      messagesPath: "pawsocket-messages.shop.db",
    });
    expect(resolveConfig({ id: "a", authPath: "data/my.db" }).authPath).toBe(
      path.join("data", "my.a.db"),
    );
    expect(resolveConfig().authPath).toBe("./pawsocket.db");
  });

  test.each(["", "../x", "a/b", "a.b", "a b", "x".repeat(65)])(
    "%p is refused",
    (id) => expect(() => resolveConfig({ id })).toThrow("Invalid id"),
  );

  test("the features need reconnect", () => {
    expect(() =>
      resolveConfig({ reconnect: false, features: ["BetterSocket"] }),
    ).toThrow("needs `reconnect`");
  });

  test("each session has its own credentials, and can't be opened twice", async () => {
    const folder = await mkdtemp(path.join(import.meta.dir, "temp-"));
    const open = (id: string) =>
      new Socket({
        id,
        authType: "sqlite",
        authPath: path.join(folder, "auth.db"),
      });
    const key = ({ auth }: Socket) =>
      Buffer.from(auth.creds.noiseKey.pubKey).toString("hex");
    try {
      const a = open("a");
      const b = open("b");
      expect(key(a)).not.toBe(key(b));
      expect(() => open("a")).toThrow("in use by another socket");
      await a.end();
      const again = open("a");
      expect(key(again)).toBe(key(a));
      await Promise.all([again.end(), b.end()]);
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
