import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const MAX_MESSAGE_BYTES = 16 * 1024;
export const RECONNECT_WINDOW_MS = 30_000;
export const SNAPSHOT_INTERVAL_MS = 50;

const iceServerSchema = z.object({
  urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  username: z.string().optional(),
  credential: z.string().optional()
}).strict();

export type IceServer = z.infer<typeof iceServerSchema>;

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  webRoot: string;
  allowedOrigins: string[];
  maxRooms: number;
  maxConnections: number;
  iceServers: IceServer[];
  maxLeaderboardResults: number;
  messageRateLimit: number;
  messageRateWindowMs: number;
  heartbeatIntervalMs: number;
}

function integer(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function origins(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return [...new Set(raw.split(",").map((value) => value.trim()).filter(Boolean))];
}

function iceServers(raw: string | undefined): IceServer[] {
  if (!raw?.trim()) return [];
  try {
    return z.array(iceServerSchema).max(20).parse(JSON.parse(raw));
  } catch (error) {
    throw new Error(`ICE_SERVERS must be a JSON array of RTCIceServer objects: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const maxRooms = integer(env, "MAX_ROOMS", 100, 1, 10_000);
  return {
    host: env.HOST?.trim() || "0.0.0.0",
    port: integer(env, "PORT", 8080, 0, 65_535),
    dataDir: resolve(env.DATA_DIR || fileURLToPath(new URL("../data/", import.meta.url))),
    webRoot: resolve(env.WEB_ROOT || fileURLToPath(new URL("../../web/dist/", import.meta.url))),
    allowedOrigins: origins(env.ALLOWED_ORIGINS),
    maxRooms,
    maxConnections: integer(env, "MAX_CONNECTIONS", maxRooms * 2 + 20, 2, 50_000),
    iceServers: iceServers(env.ICE_SERVERS),
    maxLeaderboardResults: integer(env, "MAX_LEADERBOARD_RESULTS", 500, 1, 10_000),
    messageRateLimit: integer(env, "MESSAGE_RATE_LIMIT", 240, 10, 100_000),
    messageRateWindowMs: integer(env, "MESSAGE_RATE_WINDOW_MS", 10_000, 100, 300_000),
    heartbeatIntervalMs: integer(env, "HEARTBEAT_INTERVAL_MS", 30_000, 1_000, 300_000)
  };
}
