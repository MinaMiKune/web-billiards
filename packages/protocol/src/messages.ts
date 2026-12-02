import { z } from "zod";
import type { BreakOption, Difficulty, GameSnapshot, MatchResult, MatchState, PocketId, Player, Vec2 } from "@billiards/domain";
import { PROTOCOL_VERSION } from "@billiards/domain";

const id = z.string().min(1).max(96);
const name = z.string().trim().min(1).max(24);
const finite = z.number().finite();
const pocket = z.enum(["topLeft", "topMiddle", "topRight", "bottomLeft", "bottomMiddle", "bottomRight"]);
const base = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  roomId: z.string().max(32).optional(),
  matchId: id.optional(),
  senderId: id.optional(),
  commandId: id.optional(),
  seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
};
const message = <T extends string, S extends z.ZodRawShape>(type: T, payload: S) =>
  z.object({ ...base, type: z.literal(type), payload: z.object(payload).strict() });
const empty = {};

export const clientMessageSchema = z.discriminatedUnion("type", [
  message("createRoom", { name, mode: z.enum(["ws", "p2p"]) }),
  message("joinRoom", { roomCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,8}$/), name, reconnectToken: z.string().max(160).optional() }),
  message("ready", { ready: z.boolean() }),
  message("shoot", { angle: finite.min(-Math.PI * 4).max(Math.PI * 4), power: finite.min(0.02).max(1), calledPocket: pocket.optional() }),
  message("placeCueBall", { position: z.object({ x: finite, y: finite }).strict() }),
  message("breakOption", { option: z.enum(["accept", "rerackBreaker", "rerackOpponent", "spotEight"]) }),
  message("pauseRequest", empty),
  message("pauseResponse", { accept: z.boolean() }),
  message("resumeRequest", empty),
  message("resign", empty),
  message("rematch", empty),
  message("leave", empty),
  message("getLeaderboard", empty),
  message("submitP2pResult", { result: z.unknown() }),
  message("relay", { targetId: id, payload: z.unknown() }),
  message("rtcOffer", { targetId: id, description: z.object({ type: z.literal("offer"), sdp: z.string().max(65536) }).strict() }),
  message("rtcAnswer", { targetId: id, description: z.object({ type: z.literal("answer"), sdp: z.string().max(65536) }).strict() }),
  message("rtcCandidate", {
    targetId: id,
    candidate: z.object({ candidate: z.string().max(4096), sdpMid: z.string().max(256).nullable().optional(), sdpMLineIndex: z.number().int().nonnegative().nullable().optional() }).strict()
  }),
  message("pong", empty)
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

export interface ServerMessageMap {
  welcome: { playerId: string; reconnectToken: string; serverId: string };
  roomCreated: { roomCode: string; playerId: string; mode: "ws" | "p2p" };
  joined: { roomCode: string; playerId: string; mode: "ws" | "p2p" };
  state: { snapshot: GameSnapshot; roomCode: string; transport: "ws" | "p2p" };
  shotStarted: { state: MatchState };
  shotSettled: { state: MatchState };
  collision: { impulse: number };
  commandRejected: { reason: string; commandId?: string };
  playerStatus: { players: Player[]; message?: string };
  pauseRequested: { fromId: string; fromName: string };
  leaderboard: { results: MatchResult[] };
  gameOver: { result: MatchResult };
  relay: { fromId: string; payload: unknown };
  rtcOffer: { fromId: string; description: { type: "offer"; sdp: string } };
  rtcAnswer: { fromId: string; description: { type: "answer"; sdp: string } };
  rtcCandidate: { fromId: string; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } };
  pong: Record<string, never>;
  error: { reason: string };
}

export type ServerMessage = {
  [K in keyof ServerMessageMap]: {
    protocolVersion: typeof PROTOCOL_VERSION;
    type: K;
    payload: ServerMessageMap[K];
    roomId?: string;
    matchId?: string;
    senderId?: string;
    seq?: number;
  };
}[keyof ServerMessageMap];

export type ShootPayload = Extract<ClientMessage, { type: "shoot" }>["payload"];
export type { BreakOption, Difficulty, PocketId, Vec2 };

export function parseClientMessage(input: unknown): ClientMessage {
  return clientMessageSchema.parse(input);
}

export function safeParseClientMessage(input: unknown) {
  return clientMessageSchema.safeParse(input);
}

export function makeServerMessage<K extends keyof ServerMessageMap>(
  type: K,
  payload: ServerMessageMap[K],
  extra: Partial<Omit<ServerMessage, "type" | "payload" | "protocolVersion">> = {}
): ServerMessage {
  return { protocolVersion: PROTOCOL_VERSION, type, payload, ...extra } as ServerMessage;
}
