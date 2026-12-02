import { z } from "zod";
import type { MatchResult } from "@billiards/domain";

const finite = z.number().finite();
const counts = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);
const player = z.object({
  id: z.string().min(1).max(96),
  name: z.string().min(1).max(24),
  difficulty: z.enum(["easy", "medium", "hard"]).optional()
}).strict();

export const matchResultSchema = z.object({
  schemaVersion: z.literal(1),
  matchId: z.string().min(1).max(96),
  rulesVersion: z.literal("wpa8-common-v1"),
  mode: z.enum(["solo", "local", "lan-ws", "lan-p2p"]),
  transport: z.enum(["local", "ws", "p2p"]).optional(),
  startedAt: finite.nonnegative(),
  endedAt: finite.nonnegative(),
  players: z.tuple([player, player]),
  winnerId: z.string().min(1).max(96).optional(),
  endReason: z.enum(["eightPotted", "earlyEight", "eightWrongPocket", "eightWithFoul", "resign", "disconnect", "error"]),
  fouls: counts,
  turns: counts,
  pocketed: counts,
  durationMs: finite.nonnegative()
}).strict().superRefine((result, context) => {
  if (result.endedAt < result.startedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["endedAt"], message: "endedAt precedes startedAt" });
  }
  if (result.winnerId && !result.players.some((entry) => entry.id === result.winnerId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["winnerId"], message: "winnerId is not a match player" });
  }
});

export function parseMatchResult(input: unknown): MatchResult {
  return matchResultSchema.parse(input);
}

export function safeParseMatchResult(input: unknown) {
  return matchResultSchema.safeParse(input);
}
