import { afterEach, describe, expect, it } from "vitest";
import { FIXED_DT, type MatchState } from "@billiards/domain";
import { AuthoritativeSession } from "../src/index";

const sessions: AuthoritativeSession[] = [];
const players: MatchState["players"] = [
  { id: "p1", name: "One", isAI: false, connected: true },
  { id: "p2", name: "Two", isAI: false, connected: true }
];

async function create(): Promise<AuthoritativeSession> {
  const session = await AuthoritativeSession.create({ matchId: "session", mode: "local", players, seed: 12, now: 1000 });
  sessions.push(session);
  return session;
}

afterEach(() => {
  while (sessions.length) sessions.pop()!.close();
});

describe("AuthoritativeSession", () => {
  it("creates a real rack, protects state copies, and rejects invalid authority and numbers", async () => {
    const session = await create();
    expect(session.state.balls).toHaveLength(16);
    expect(session.state.breakShot).toBe(true);
    const copy = session.state;
    copy.players[0].name = "Changed";
    expect(session.state.players[0].name).toBe("One");
    expect(session.dispatch("p2", { type: "shoot", angle: 0, power: 0.5 })).toEqual({ accepted: false, reason: "Not the current player" });
    expect(session.dispatch("unknown", { type: "shoot", angle: 0, power: 0.5 }).accepted).toBe(false);
    expect(session.dispatch("p1", { type: "shoot", angle: Number.NaN, power: 0.5 }).accepted).toBe(false);
    expect(session.dispatch("p1", { type: "shoot", angle: 0, power: 1.1 }).accepted).toBe(false);
    expect(session.dispatch("p1", { type: "placeCueBall", position: { x: 0, y: 0 } }).accepted).toBe(false);
    expect(() => session.advance(Number.NaN)).toThrow(/finite/);
  });

  it("runs an actual Rapier break and settles statistics and events", async () => {
    const session = await create();
    expect(session.dispatch("p1", { type: "shoot", angle: 0, power: 0.78 }).accepted).toBe(true);
    expect(session.advance(0).map((event) => event.type)).toEqual(["shotStarted"]);
    let settled = false;
    let collisions = 0;
    for (let index = 0; index < 1500 && !settled; index += 1) {
      const events = session.advance(1 / 30);
      collisions += events.filter((event) => event.type === "collision").length;
      settled = events.some((event) => event.type === "shotSettled");
    }
    expect(settled).toBe(true);
    expect(collisions).toBeGreaterThan(0);
    expect(session.getSnapshot().physicsTick).toBeGreaterThan(30);
    expect(session.state.phase).not.toBe("shooting");
    expect(session.state.stats.turns).toEqual([1, 0]);
    expect(session.state.shotNumber).toBe(1);
    expect(session.state.revision).toBeGreaterThanOrEqual(2);
    expect(session.state.balls.every((ball) =>
      Number.isFinite(ball.position.x) && Number.isFinite(ball.velocity.x)
    )).toBe(true);
  });

  it("uses an accumulator with fixed 1/120 second steps", async () => {
    const session = await create();
    session.dispatch("p1", { type: "shoot", angle: 0, power: 0 });
    session.advance(FIXED_DT / 2);
    expect(session.getSnapshot().physicsTick).toBe(0);
    session.advance(FIXED_DT / 2);
    expect(session.getSnapshot().physicsTick).toBe(1);
    const events = session.advance(FIXED_DT * 23);
    expect(session.getSnapshot().physicsTick).toBe(24);
    expect(events.some((event) => event.type === "shotSettled")).toBe(true);
  });

  it("exposes live ball motion in snapshots while a shot is traveling", async () => {
    const session = await create();
    const cueStart = session.getSnapshot().state.balls.find((ball) => ball.id === 0)!.position.x;
    session.dispatch("p1", { type: "shoot", angle: 0, power: 0.8 });
    session.advance(FIXED_DT);
    let cueDuringShot = cueStart;
    for (let index = 0; index < 8; index += 1) {
      session.advance(FIXED_DT);
      cueDuringShot = session.getSnapshot().state.balls.find((ball) => ball.id === 0)!.position.x;
      if (cueDuringShot !== cueStart) break;
    }
    expect(session.getSnapshot().state.phase).toBe("shooting");
    expect(cueDuringShot).toBeGreaterThan(cueStart);
    const movingVelocity = session.getSnapshot().state.balls.find((ball) => ball.id === 0)!.velocity.x;
    expect(movingVelocity).toBeGreaterThan(0);
  });

  it("pauses and resumes without advancing physics", async () => {
    const session = await create();
    session.dispatch("p1", { type: "shoot", angle: 0, power: 0.5 });
    session.pause();
    const tick = session.getSnapshot().physicsTick;
    session.advance(1);
    expect(session.getSnapshot().physicsTick).toBe(tick);
    expect(session.dispatch("p1", { type: "shoot", angle: 0, power: 0.5 }).accepted).toBe(false);
    session.resume();
    expect(session.state.phase).toBe("shooting");
    session.advance(FIXED_DT);
    expect(session.getSnapshot().physicsTick).toBe(tick + 1);
  });

  it("validates cue placement before returning to aiming", async () => {
    const session = await create();
    const internals = session as unknown as { matchState: MatchState };
    internals.matchState.breakShot = false;
    internals.matchState.phase = "ballInHand";
    internals.matchState.ballInHand = "full";
    const occupied = internals.matchState.balls.find((ball) => ball.id === 8)!.position;
    expect(session.dispatch("p1", { type: "placeCueBall", position: occupied }).accepted).toBe(false);
    const position = { x: -1, y: 0.4 };
    expect(session.dispatch("p1", { type: "placeCueBall", position }).accepted).toBe(true);
    expect(session.state.phase).toBe("aiming");
    expect(session.state.balls[0].position.x).toBeCloseTo(position.x, 10);
    expect(session.state.balls[0].position.y).toBeCloseTo(position.y, 7);
  });

  it("allows shooting the 8 without a called pocket", async () => {
    const session = await create();
    const internals = session as unknown as { matchState: MatchState };
    internals.matchState.breakShot = false;
    internals.matchState.openTable = false;
    internals.matchState.groups = ["solids", "stripes"];
    for (const ball of internals.matchState.balls) {
      if (ball.id >= 1 && ball.id <= 7) ball.pocketed = true;
    }
    expect(session.dispatch("p1", { type: "shoot", angle: 0, power: 0.4 }).accepted).toBe(true);
    expect(session.dispatch("p1", { type: "shoot", angle: 0, power: 0.4, calledPocket: "topLeft" }).accepted).toBe(false);
  });

  it("returns a validated-shape MatchResult on resignation", async () => {
    const session = await create();
    const events = session.resign("p1");
    const gameOver = events.find((event) => event.type === "gameOver");
    expect(gameOver).toBeDefined();
    if (gameOver?.type !== "gameOver") return;
    expect(gameOver.result).toMatchObject({
      schemaVersion: 1,
      matchId: "session",
      winnerId: "p2",
      endReason: "resign",
      startedAt: 1000,
      endedAt: 1000
    });
    expect(session.state.phase).toBe("gameOver");
    expect(session.dispatch("p2", { type: "shoot", angle: 0, power: 1 }).accepted).toBe(false);
  });
});
