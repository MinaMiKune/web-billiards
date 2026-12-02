import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MatchResult } from "@billiards/domain";
import { LeaderboardStore } from "../src/LeaderboardStore";
import { parseMatchResult } from "../src/ResultSchema";

function result(matchId: string, endedAt = 2_000): MatchResult {
  return {
    schemaVersion: 1,
    matchId,
    rulesVersion: "wpa8-common-v1",
    mode: "lan-p2p",
    transport: "p2p",
    startedAt: 1_000,
    endedAt,
    players: [
      { id: "host", name: "Host" },
      { id: "guest", name: "Guest" }
    ],
    winnerId: "host",
    endReason: "eightPotted",
    fouls: [1, 2],
    turns: [4, 3],
    pocketed: [8, 7],
    durationMs: endedAt - 1_000
  };
}

describe("LeaderboardStore", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "billiards-leaderboard-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("validates results, rejects markup names and de-duplicates matchId", async () => {
    const store = await LeaderboardStore.open(directory);
    expect(await store.append(result("match-1"))).toBe(true);
    expect(await store.append(result("match-1"))).toBe(false);
    expect(store.list()).toHaveLength(1);
    expect(() => parseMatchResult({ ...result("bad"), players: [{ id: "host", name: "<img>" }, { id: "guest", name: "Guest" }] })).toThrow();
    await expect(store.append({ ...result("bad-score"), turns: [-1, 2] })).rejects.toThrow();
  });

  it("serializes concurrent writes and caps the result array", async () => {
    const store = await LeaderboardStore.open(directory, 3);
    await Promise.all(Array.from({ length: 12 }, (_, index) => store.append(result(`match-${index}`, 2_000 + index))));
    await store.flush();
    expect(store.list(10).map((entry) => entry.matchId)).toEqual(["match-11", "match-10", "match-9"]);
    const persisted = JSON.parse(await readFile(join(directory, "leaderboard.json"), "utf8")) as unknown[];
    expect(persisted).toHaveLength(3);
  });

  it("recovers a valid backup and atomically restores a corrupt main file", async () => {
    const first = await LeaderboardStore.open(directory);
    await first.append(result("match-1"));
    await first.append(result("match-2"));
    await writeFile(join(directory, "leaderboard.json"), "{not-json", "utf8");

    const recovered = await LeaderboardStore.open(directory);
    expect(recovered.list().map((entry) => entry.matchId)).toEqual(["match-1"]);
    expect(JSON.parse(await readFile(join(directory, "leaderboard.json"), "utf8"))).toHaveLength(1);
    expect(JSON.parse(await readFile(join(directory, "leaderboard.json.bak"), "utf8"))).toHaveLength(1);
  });
});
