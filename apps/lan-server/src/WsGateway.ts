import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { makeServerMessage, safeParseClientMessage, type ServerMessage } from "@billiards/protocol";
import { MAX_MESSAGE_BYTES } from "./config";
import { ClientError } from "./errors";
import type { ClientConnection, RoomManager } from "./RoomManager";

interface GatewayOptions {
  allowedOrigins: string[];
  maxConnections: number;
  messageRateLimit: number;
  messageRateWindowMs: number;
  heartbeatIntervalMs: number;
}

interface ConnectionEntry {
  client: GatewayClient;
  socket: WebSocket;
  alive: boolean;
  windowStartedAt: number;
  messagesInWindow: number;
  queue: Promise<void>;
}

class GatewayClient implements ClientConnection {
  readonly playerId = randomUUID();

  constructor(readonly connectionId: string, private readonly socket: WebSocket) {}

  send(message: ServerMessage): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}

export class WsGateway {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, clientTracking: false });
  private readonly connections = new Set<ConnectionEntry>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor(
    server: Server,
    private readonly rooms: RoomManager,
    private readonly options: GatewayOptions
  ) {
    server.on("upgrade", this.onUpgrade);
    this.wss.on("connection", this.onConnection);
    this.heartbeat = setInterval(() => this.checkHeartbeat(), options.heartbeatIntervalMs);
    this.heartbeat.unref();
  }

  get connectionCount(): number {
    return this.connections.size;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeat);
    for (const entry of this.connections) entry.socket.terminate();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private readonly onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const pathname = new URL(request.url || "/", "http://localhost").pathname;
    if (pathname !== "/ws") {
      this.rejectUpgrade(socket, 404, "Not found");
      return;
    }
    if (!this.originAllowed(request.headers.origin, request.headers.host)) {
      this.rejectUpgrade(socket, 403, "Origin not allowed");
      return;
    }
    if (this.connections.size >= this.options.maxConnections) {
      this.rejectUpgrade(socket, 503, "Connection limit reached");
      return;
    }
    this.wss.handleUpgrade(request, socket, head, (webSocket) => {
      this.wss.emit("connection", webSocket, request);
    });
  };

  private readonly onConnection = (socket: WebSocket): void => {
    if (this.connections.size >= this.options.maxConnections) {
      socket.close(1013, "Connection limit reached");
      return;
    }
    const entry: ConnectionEntry = {
      client: new GatewayClient(randomUUID(), socket),
      socket,
      alive: true,
      windowStartedAt: Date.now(),
      messagesInWindow: 0,
      queue: Promise.resolve()
    };
    this.connections.add(entry);
    this.rooms.register(entry.client);
    socket.on("pong", () => { entry.alive = true; });
    socket.on("message", (data, isBinary) => this.onMessage(entry, data, isBinary));
    socket.on("error", () => {
      // ws emits an error before closing oversized or malformed connections.
    });
    socket.on("close", () => {
      this.connections.delete(entry);
      this.rooms.disconnect(entry.client);
    });
  };

  private onMessage(entry: ConnectionEntry, data: RawData, isBinary: boolean): void {
    entry.queue = entry.queue.then(async () => {
      if (entry.socket.readyState !== WebSocket.OPEN) return;
      if (!this.consumeRate(entry)) {
        entry.client.send(makeServerMessage("error", { reason: "Message rate limit exceeded" }));
        entry.socket.close(1008, "Message rate limit exceeded");
        return;
      }
      if (isBinary || this.rawSize(data) > MAX_MESSAGE_BYTES) {
        entry.client.send(makeServerMessage("error", { reason: "Messages must be JSON text of at most 16 KiB" }));
        entry.socket.close(1003, "JSON text messages only");
        return;
      }

      let input: unknown;
      try {
        input = JSON.parse(this.rawText(data));
      } catch {
        entry.client.send(makeServerMessage("error", { reason: "Malformed JSON message" }));
        return;
      }
      const parsed = safeParseClientMessage(input);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const path = issue?.path.join(".") || "message";
        entry.client.send(makeServerMessage("error", { reason: `Invalid protocol message at ${path}` }));
        return;
      }

      try {
        await this.rooms.handleMessage(entry.client, parsed.data);
      } catch (error) {
        const reason = error instanceof ClientError ? error.message : "Message could not be processed";
        entry.client.send(makeServerMessage("error", { reason }));
        if (!(error instanceof ClientError)) console.error("Room message failed", error);
      }
    }).catch((error: unknown) => {
      console.error("WebSocket message queue failed", error);
    });
  }

  private consumeRate(entry: ConnectionEntry): boolean {
    const now = Date.now();
    if (now - entry.windowStartedAt >= this.options.messageRateWindowMs) {
      entry.windowStartedAt = now;
      entry.messagesInWindow = 0;
    }
    entry.messagesInWindow += 1;
    return entry.messagesInWindow <= this.options.messageRateLimit;
  }

  private checkHeartbeat(): void {
    for (const entry of this.connections) {
      if (!entry.alive) {
        entry.socket.terminate();
        continue;
      }
      entry.alive = false;
      if (entry.socket.readyState === WebSocket.OPEN) entry.socket.ping();
    }
  }

  private originAllowed(origin: string | undefined, host: string | undefined): boolean {
    if (!origin) return true; // Non-browser LAN clients do not send Origin.
    if (this.options.allowedOrigins.includes("*")) return true;
    let normalized: string;
    try {
      normalized = new URL(origin).origin;
    } catch {
      return false;
    }
    if (this.options.allowedOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === normalized;
      } catch {
        return allowed === origin;
      }
    })) return true;
    if (this.options.allowedOrigins.length > 0 || !host) return false;
    try {
      return new URL(`http://${host}`).origin === normalized || new URL(`https://${host}`).origin === normalized;
    } catch {
      return false;
    }
  }

  private rawSize(data: RawData): number {
    return Array.isArray(data) ? data.reduce((total, part) => total + part.length, 0) : Buffer.byteLength(data as Buffer | string);
  }

  private rawText(data: RawData): string {
    return Array.isArray(data) ? Buffer.concat(data).toString("utf8") : data.toString();
  }

  private rejectUpgrade(socket: Duplex, status: number, text: string): void {
    const body = `${text}\n`;
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    socket.destroy();
  }
}
