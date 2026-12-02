import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PROTOCOL_VERSION } from "@billiards/domain";
import { loadConfig, RECONNECT_WINDOW_MS, SNAPSHOT_INTERVAL_MS, type ServerConfig } from "./config";
import { LeaderboardStore } from "./LeaderboardStore";
import { RoomManager } from "./RoomManager";
import { createAuthoritativeSession } from "./SessionLoader";
import { StaticFiles } from "./StaticFiles";
import { WsGateway } from "./WsGateway";

export interface LanServer {
  config: ServerConfig;
  server: Server;
  rooms: RoomManager;
  gateway: WsGateway;
  leaderboard: LeaderboardStore;
  close(): Promise<void>;
}

function json(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(body);
}

function requestOriginAllowed(config: ServerConfig, request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (!origin || config.allowedOrigins.includes("*")) return true;
  let actual: string;
  try {
    actual = new URL(origin).origin;
  } catch {
    return false;
  }
  if (config.allowedOrigins.some((allowed) => {
    try {
      return new URL(allowed).origin === actual;
    } catch {
      return allowed === origin;
    }
  })) return true;
  if (config.allowedOrigins.length > 0 || !request.headers.host) return false;
  try {
    return actual === new URL(`http://${request.headers.host}`).origin || actual === new URL(`https://${request.headers.host}`).origin;
  } catch {
    return false;
  }
}

function setCors(config: ServerConfig, request: IncomingMessage, response: ServerResponse): void {
  const origin = request.headers.origin;
  if (!origin) return;
  response.setHeader("Access-Control-Allow-Origin", config.allowedOrigins.includes("*") ? "*" : origin);
  response.setHeader("Vary", "Origin");
  response.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export async function createLanServer(config = loadConfig()): Promise<LanServer> {
  const leaderboard = await LeaderboardStore.open(config.dataDir, config.maxLeaderboardResults);
  const rooms = new RoomManager({
    maxRooms: config.maxRooms,
    leaderboard,
    sessionFactory: createAuthoritativeSession
  });
  const staticFiles = await StaticFiles.open(config.webRoot);
  const startedAt = Date.now();

  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url || "/", "http://localhost").pathname;
    if (pathname.startsWith("/api/")) {
      if (!requestOriginAllowed(config, request)) {
        json(response, 403, { error: "Origin not allowed" });
        return;
      }
      setCors(config, request, response);
      if (request.method === "OPTIONS") {
        response.writeHead(204).end();
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.setHeader("Allow", "GET, OPTIONS");
        json(response, 405, { error: "Method not allowed" });
        return;
      }
      if (pathname === "/api/health") {
        json(response, 200, {
          ok: true,
          rooms: rooms.roomCount,
          connections: gateway.connectionCount,
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000)
        });
        return;
      }
      if (pathname === "/api/config") {
        json(response, 200, {
          protocolVersion: PROTOCOL_VERSION,
          iceServers: config.iceServers,
          maxRooms: config.maxRooms,
          reconnectWindowMs: RECONNECT_WINDOW_MS,
          snapshotHz: 1000 / SNAPSHOT_INTERVAL_MS
        });
        return;
      }
      if (pathname === "/api/leaderboard") {
        json(response, 200, { results: leaderboard.list(100) });
        return;
      }
      json(response, 404, { error: "API endpoint not found" });
      return;
    }

    if (await staticFiles?.handle(request, response)) return;
    json(response, 404, { error: "Not found" });
  });

  const gateway = new WsGateway(server, rooms, config);
  let closed = false;
  return {
    config,
    server,
    rooms,
    gateway,
    leaderboard,
    async close() {
      if (closed) return;
      closed = true;
      await gateway.close();
      rooms.close();
      if (server.listening) {
        await new Promise<void>((resolveClose, reject) => {
          server.close((error) => error ? reject(error) : resolveClose());
        });
      }
      await leaderboard.flush();
    }
  };
}

export async function startServer(config = loadConfig()): Promise<LanServer> {
  const app = await createLanServer(config);
  await new Promise<void>((resolveListen, reject) => {
    const onError = (error: Error) => reject(error);
    app.server.once("error", onError);
    app.server.listen(config.port, config.host, () => {
      app.server.off("error", onError);
      resolveListen();
    });
  });
  return app;
}

function accessibleUrls(host: string, port: number): string[] {
  const addresses = new Set<string>();
  if (host === "0.0.0.0" || host === "::" || host === "") {
    addresses.add("127.0.0.1");
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries || []) {
        if (!entry.internal && entry.family === "IPv4") addresses.add(entry.address);
      }
    }
  } else {
    addresses.add(host);
  }
  return [...addresses].map((address) => `http://${address.includes(":") ? `[${address}]` : address}:${port}`);
}

async function main(): Promise<void> {
  const app = await startServer();
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : app.config.port;
  console.log(`Billiards LAN server listening on ${app.config.host}:${port}`);
  for (const url of accessibleUrls(app.config.host, port)) console.log(`Accessible at ${url} (WebSocket ${url.replace("http", "ws")}/ws)`);
  console.log(await StaticFiles.open(app.config.webRoot) ? `Serving web build from ${app.config.webRoot}` : "Web build not found; static hosting is disabled");

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void app.close().then(() => {
      process.exitCode = 0;
    }).catch((error: unknown) => {
      console.error("Failed to shut down cleanly", error);
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error: unknown) => {
    console.error("Unable to start LAN server", error);
    process.exitCode = 1;
  });
}
