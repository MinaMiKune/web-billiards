import { describe, expect, it } from "vitest";
import { createInitialMatchState } from "@billiards/rules";
import { isValidCueBallPosition } from "@billiards/physics";
import type { MatchState } from "@billiards/domain";
import { AI_DIFFICULTY_CONFIG, chooseAiShot } from "../src/index";

const players: MatchState["players"] = [
  { id: "ai", name: "AI", isAI: true, connected: true },
  { id: "human", name: "Human", isAI: false, connected: true }
];

function match(): MatchState {
  return createInitialMatchState({ matchId: "ai-test", mode: "solo", players, seed: 11, now: 1 });
}

describe("chooseAiShot", () => {
  it.each(["easy", "medium", "hard"] as const)("returns a finite legal %s break command", async (difficulty) => {
    const shot = await chooseAiShot(match(), difficulty, 42);
    expect(Number.isFinite(shot.angle)).toBe(true);
    expect(shot.power).toBeGreaterThan(0);
    expect(shot.power).toBeLessThanOrEqual(1);
    expect(shot.calledPocket).toBeUndefined();
  });

  it("uses different candidate budgets and deterministic seeded choices", async () => {
    expect(AI_DIFFICULTY_CONFIG.easy.candidates).toBeLessThan(AI_DIFFICULTY_CONFIG.medium.candidates);
    expect(AI_DIFFICULTY_CONFIG.medium.candidates).toBeLessThan(AI_DIFFICULTY_CONFIG.hard.candidates);
    const state = match();
    state.breakShot = false;
    const first = await chooseAiShot(state, "medium", 9);
    const second = await chooseAiShot(state, "medium", 9);
    expect(first).toEqual(second);
  });

  it("always calls a pocket when the AI is on the 8", async () => {
    const state = match();
    state.breakShot = false;
    state.openTable = false;
    state.groups = ["solids", "stripes"];
    for (const ball of state.balls) {
      if (ball.id >= 1 && ball.id <= 7) ball.pocketed = true;
    }
    const shot = await chooseAiShot(state, "hard", 5);
    expect(shot.calledPocket).toBeDefined();
    expect(Number.isFinite(shot.angle)).toBe(true);
    expect(shot.power).toBeGreaterThanOrEqual(0.08);
  });

  it("selects a non-overlapping full-table ball-in-hand position", async () => {
    const state = match();
    state.breakShot = false;
    state.phase = "ballInHand";
    state.ballInHand = "full";
    const cue = state.balls.find((ball) => ball.id === 0)!;
    cue.pocketed = true;
    const shot = await chooseAiShot(state, "medium", 10);
    expect(shot.cueBallPosition).toBeDefined();
    expect(isValidCueBallPosition(state.balls, shot.cueBallPosition!, "full")).toBe(true);
    expect(Number.isFinite(shot.angle)).toBe(true);
  });

  it("honours the kitchen restriction", async () => {
    const state = match();
    state.phase = "ballInHand";
    state.ballInHand = "kitchen";
    const shot = await chooseAiShot(state, "easy", 3);
    expect(shot.cueBallPosition).toBeDefined();
    expect(isValidCueBallPosition(state.balls, shot.cueBallPosition!, "kitchen")).toBe(true);
  });
});
