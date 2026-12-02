import { describe, expect, it } from "vitest";
import type { MatchResult } from "@billiards/domain";
import { aggregateLeaderboard, deduplicateMatchResults, matchResultSchema, parseMatchResult } from "../src/index";

function result(matchId: string, endedAt: number, winnerId = "a"): MatchResult {
  return {
    schemaVersion: 1,
    matchId,
    rulesVersion: "wpa8-common-v1",
    mode: "local",
    transport: "local",
    startedAt: endedAt - 1000,
    endedAt,
    players: [{ id: "a", name: "Alice" }, { id: "b", name: "Bob" }],
    winnerId,
    endReason: "eightPotted",
    fouls: [0, 1],
    turns: [5, 4],
    pocketed: [8, 3],
    durationMs: 1000
  };
}

describe("leaderboard", () => {
  it("validates MatchResult and rejects impossible winners and timestamps", () => {
    expect(matchResultSchema.safeParse(result("ok", 2000)).success).toBe(true);
    expect(() => parseMatchResult({ ...result("bad-winner", 2000), winnerId: "c" })).toThrow();
    expect(() => parseMatchResult({ ...result("bad-time", 2000), startedAt: 3000 })).toThrow();
    expect(() => parseMatchResult({ ...result("bad-count", 2000), fouls: [0, -1] })).toThrow();
  });

  it("deduplicates by matchId before aggregation", () => {
    const duplicate = result("same", 2000);
    expect(deduplicateMatchResults([duplicate, duplicate])).toHaveLength(1);
    const rows = aggregateLeaderboard([duplicate, duplicate]);
    expect(rows.find((row) => row.playerId === "a")).toMatchObject({ games: 1, wins: 1, losses: 0, winRate: 1 });
    expect(rows.find((row) => row.playerId === "b")).toMatchObject({ games: 1, wins: 0, losses: 1, winRate: 0 });
  });

  it("computes current and best streaks in chronological order", () => {
    const rows = aggregateLeaderboard([
      result("m4", 4000, "b"),
      result("m2", 2000, "a"),
      result("m1", 1000, "a"),
      result("m3", 3000, "a")
    ]);
    const alice = rows.find((row) => row.playerId === "a")!;
    const bob = rows.find((row) => row.playerId === "b")!;
    expect(alice).toMatchObject({ games: 4, wins: 3, losses: 1, currentStreak: 0, bestStreak: 3, lastPlayedAt: 4000 });
    expect(bob).toMatchObject({ games: 4, wins: 1, losses: 3, currentStreak: 1, bestStreak: 1, lastPlayedAt: 4000 });
    expect(alice.winRate).toBe(0.75);
  });
});
