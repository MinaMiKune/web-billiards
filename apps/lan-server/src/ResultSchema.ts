import { z } from "zod";
import type { MatchResult } from "@billiards/domain";

const id = z.string().min(1).max(96);
const counter = z.number().int().min(0).max(100_000);
const timestamp = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);

// Names are data, never markup. Clients must still render them with textContent.
export const plainDisplayNameSchema = z.string().trim().min(1).max(24).refine(
  (value) => !/[<>\p{Cc}\p{Cs}]/u.test(value),
  "Display names must be plain text without markup or control characters"
);

const playerResultSchema = z.object({
  id,
  name: plainDisplayNameSchema,
  difficulty: z.enum(["easy", "medium", "hard"]).optional()
}).strict();

// Defensive local copy of the shared schema keeps storage usable during package bring-up.
export const MatchResultSchema = z.object({
  schemaVersion: z.literal(1),
  matchId: id,
  rulesVersion: z.literal("wpa8-common-v1"),
  mode: z.enum(["solo", "local", "lan-ws", "lan-p2p"]),
  transport: z.enum(["local", "ws", "p2p"]).optional(),
  startedAt: timestamp,
  endedAt: timestamp,
  players: z.tuple([playerResultSchema, playerResultSchema]),
  winnerId: id.optional(),
  endReason: z.enum(["eightPotted", "earlyEight", "eightWrongPocket", "eightWithFoul", "resign", "disconnect", "error"]),
  fouls: z.tuple([counter, counter]),
  turns: z.tuple([counter, counter]),
  pocketed: z.tuple([counter, counter]),
  durationMs: z.number().finite().min(0).max(31 * 24 * 60 * 60 * 1000)
}).strict().superRefine((result, context) => {
  if (result.endedAt < result.startedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "endedAt must not precede startedAt" });
  }
  if (result.durationMs !== result.endedAt - result.startedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "durationMs must equal endedAt - startedAt" });
  }
  if (result.winnerId !== undefined && !result.players.some((player) => player.id === result.winnerId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "winnerId must identify a match player" });
  }
});

export function parseMatchResult(input: unknown): MatchResult {
  return MatchResultSchema.parse(input) as MatchResult;
}

export function resultFromState(state: {
  matchId: string;
  rulesVersion: "wpa8-common-v1";
  mode: MatchResult["mode"];
  startedAt: number;
  players: MatchResult["players"];
  stats: {
    fouls: [number, number];
    turns: [number, number];
    pocketed: [number, number];
  };
}, endReason: MatchResult["endReason"], winnerId: string | undefined, endedAt = Date.now()): MatchResult {
  return parseMatchResult({
    schemaVersion: 1,
    matchId: state.matchId,
    rulesVersion: state.rulesVersion,
    mode: state.mode,
    transport: state.mode === "lan-p2p" ? "p2p" : state.mode === "lan-ws" ? "ws" : "local",
    startedAt: state.startedAt,
    endedAt,
    players: state.players.map(({ id, name, difficulty }) => ({ id, name, difficulty })),
    winnerId,
    endReason,
    fouls: state.stats.fouls,
    turns: state.stats.turns,
    pocketed: state.stats.pocketed,
    durationMs: Math.max(0, endedAt - state.startedAt)
  });
}
