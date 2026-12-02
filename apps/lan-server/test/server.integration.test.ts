import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { ServerMessage } from "@billiards/protocol";
import { loadConfig } from "../src/config";
import { startServer, type LanServer } from "../src/index";

class SocketClient {
  private readonly socket: WebSocket;
  private readonly messages: ServerMessage[] = [];

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.on("message", (data) => this.messages.push(JSON.parse(data.toString()) as ServerMessage));
  }

  async open(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.socket.once("open", resolve);
      this.socket.once("error", reject);
    });
  }

  send(type: string, payload: unknown): void {
    this.socket.send(JSON.stringify({ protocolVersion: 1, type, payload }));
  }

  async waitFor<T extends ServerMessage["type"]>(type: T, timeoutMs = 5_000): Promise<Extract<ServerMessage, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.messages.findIndex((message) => message.type === type);
      if (index >= 0) return this.messages.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${type}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.socket.once("close", () => resolve());
      this.socket.close();
    });
  }
}

describe("LAN server loopback integration", () => {
  let app: LanServer | undefined;
  let directory: string | undefined;
  let clients: SocketClient[] = [];

  afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()));
    clients = [];
    await app?.close();
    app = undefined;
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it("serves health and advances a real authoritative match without external network", async () => {
    directory = await mkdtemp(join(tmpdir(), "billiards-server-integration-"));
    app = await startServer(loadConfig({
      HOST: "127.0.0.1",
      PORT: "0",
      DATA_DIR: directory,
      WEB_ROOT: join(directory, "no-web-build"),
      MAX_ROOMS: "5"
    }));
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("No TCP address");
    const base = `http://127.0.0.1:${address.port}`;
    const health = await fetch(`${base}/api/health`).then((response) => response.json()) as { ok: boolean };
    expect(health.ok).toBe(true);

    const host = new SocketClient(`${base.replace("http", "ws")}/ws`);
    const guest = new SocketClient(`${base.replace("http", "ws")}/ws`);
    clients = [host, guest];
    await Promise.all([host.open(), guest.open()]);
    host.send("createRoom", { name: "Host", mode: "ws" });
    const created = await host.waitFor("roomCreated");
    guest.send("joinRoom", { roomCode: created.payload.roomCode, name: "Guest" });
    await guest.waitFor("joined");
    await Promise.all([host.waitFor("state"), guest.waitFor("state")]);

    host.send("shoot", { angle: 0, power: 0.2 });
    const started = await host.waitFor("shotStarted");
    expect(started.payload.state.phase).toBe("shooting");
    expect(started.matchId).toBeTruthy();
  });
});
