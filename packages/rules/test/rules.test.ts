import { describe, expect, it } from "vitest";
import type { MatchState, ShotContext, ShotEvents } from "@billiards/domain";
import {
  applyBreakOption,
  createInitialMatchState,
  createRack,
  isLegalRack,
  resignMatch,
  settleShot
} from "../src/index";

const players: [{ id: string; name: string; isAI: boolean; connected: boolean }, { id: string; name: string; isAI: boolean; connected: boolean }] = [
  { id: "p1", name: "One", isAI: false, connected: true },
  { id: "p2", name: "Two", isAI: false, connected: true }
];

function state(assigned = false): MatchState {
  const result = createInitialMatchState({ matchId: "rules", mode: "local", players, seed: 7, now: 1000 });
  result.breakShot = false;
  if (assigned) {
    result.groups = ["solids", "stripes"];
    result.openTable = false;
  }
  return result;
}

function context(match: MatchState, overrides: Partial<ShotContext> = {}): ShotContext {
  return {
    shooterId: "p1",
    playerIndex: 0,
    isBreak: false,
    wasOpenTable: match.openTable,
    groupsAtStart: [...match.groups],
    wasOnEight: false,
    ballInHand: "none",
    ...overrides
  };
}

function events(overrides: Partial<ShotEvents> = {}): ShotEvents {
  return {
    firstContactBallId: 1,
    pocketed: [],
    railContacts: [1],
    cueBallRail: false,
    ballsOffTable: [],
    maxImpulse: 0.2,
    ...overrides
  };
}

function pocket(match: MatchState, ballId: number, pocketId: "topLeft" | "bottomRight" = "topLeft"): void {
  const ball = match.balls.find((entry) => entry.id === ballId)!;
  ball.pocketed = true;
  ball.pocket = pocketId;
}

function onEight(): MatchState {
  const match = state(true);
  for (let id = 1; id <= 7; id += 1) pocket(match, id);
  return match;
}

describe("wpa8-common-v1", () => {
  it("racks 8 in the centre with opposite groups at both rear corners", () => {
    for (let seed = 0; seed < 25; seed += 1) expect(isLegalRack(createRack(seed))).toBe(true);
  });

  it("assigns the first legally pocketed group on an open table and keeps the turn", () => {
    const match = state();
    pocket(match, 1);
    const result = settleShot(match, context(match), events({ pocketed: [{ ballId: 1, pocket: "topLeft" }] }), 2000);
    expect(result.groups).toEqual(["solids", "stripes"]);
    expect(result.openTable).toBe(false);
    expect(result.currentPlayerIndex).toBe(0);
    expect(result.phase).toBe("aiming");
    expect(match.groups).toEqual([null, null]);
  });

  it("rejects wrong first contact and awards full ball in hand", () => {
    const match = state(true);
    const result = settleShot(match, context(match), events({ firstContactBallId: 9, railContacts: [9] }));
    expect(result.foul).toBe("wrongFirstContact");
    expect(result.currentPlayerIndex).toBe(1);
    expect(result.phase).toBe("ballInHand");
    expect(result.ballInHand).toBe("full");
  });

  it("requires a rail after contact when nothing is pocketed", () => {
    const match = state(true);
    const result = settleShot(match, context(match), events({ railContacts: [] }));
    expect(result.foul).toBe("noRailAfterContact");
    const withRail = settleShot(match, context(match), events());
    expect(withRail.foul).toBeUndefined();
    expect(withRail.currentPlayerIndex).toBe(1);
  });

  it("treats a scratch as a foul even when an own ball is pocketed", () => {
    const match = state(true);
    pocket(match, 0);
    pocket(match, 1);
    const result = settleShot(match, context(match), events({
      pocketed: [{ ballId: 0, pocket: "topLeft" }, { ballId: 1, pocket: "topLeft" }]
    }));
    expect(result.foul).toBe("scratch");
    expect(result.ballInHand).toBe("full");
    expect(result.balls.find((ball) => ball.id === 0)?.pocketed).toBe(false);
  });

  it("requires four distinct object-ball rails or a pocket for a legal break", () => {
    const illegal = state();
    illegal.breakShot = true;
    const breakContext = context(illegal, { isBreak: true });
    const rejected = settleShot(illegal, breakContext, events({ railContacts: [1, 2, 3] }));
    expect(rejected.foul).toBe("illegalBreak");
    expect(rejected.phase).toBe("breakOption");
    expect(rejected.currentPlayerIndex).toBe(1);
    expect(rejected.pendingBreakOptions).toEqual(["accept", "rerackBreaker", "rerackOpponent"]);

    const legal = settleShot(illegal, breakContext, events({ railContacts: [1, 2, 3, 4] }));
    expect(legal.foul).toBeUndefined();
    expect(legal.phase).toBe("aiming");
    expect(legal.breakShot).toBe(false);
  });

  it("offers a rerack after an illegal break and preserves breaker selection", () => {
    const match = state();
    match.breakShot = true;
    const pending = settleShot(match, context(match, { isBreak: true }), events({ railContacts: [] }));
    const rerack = applyBreakOption(pending, "rerackBreaker", 99);
    expect(rerack.currentPlayerIndex).toBe(0);
    expect(rerack.breakShot).toBe(true);
    expect(rerack.phase).toBe("aiming");
    expect(isLegalRack(rerack.balls)).toBe(true);
  });

  it("spots rather than loses the 8 on a legal break", () => {
    const match = state();
    match.breakShot = true;
    pocket(match, 8);
    const pending = settleShot(match, context(match, { isBreak: true }), events({
      firstContactBallId: 1,
      pocketed: [{ ballId: 8, pocket: "topLeft" }]
    }));
    expect(pending.phase).toBe("breakOption");
    expect(pending.pendingEightOnBreak).toBe(true);
    expect(pending.currentPlayerIndex).toBe(0);
    const spotted = applyBreakOption(pending, "spotEight");
    expect(spotted.phase).toBe("aiming");
    expect(spotted.balls.find((ball) => ball.id === 8)?.pocketed).toBe(false);
    expect(spotted.winnerId).toBeUndefined();
  });

  it("ends the game for an early 8", () => {
    const match = state();
    pocket(match, 8);
    const result = settleShot(match, context(match), events({ pocketed: [{ ballId: 8, pocket: "topLeft" }] }));
    expect(result.phase).toBe("gameOver");
    expect(result.endReason).toBe("earlyEight");
    expect(result.winnerId).toBe("p2");
  });

  it("checks the called pocket when legally on the 8", () => {
    const wrongState = onEight();
    pocket(wrongState, 8, "bottomRight");
    const wrongContext = context(wrongState, { wasOnEight: true, calledPocket: "topLeft" });
    const wrong = settleShot(wrongState, wrongContext, events({
      firstContactBallId: 8,
      pocketed: [{ ballId: 8, pocket: "bottomRight" }]
    }));
    expect(wrong.endReason).toBe("eightWrongPocket");
    expect(wrong.winnerId).toBe("p2");

    const rightState = onEight();
    pocket(rightState, 8);
    const right = settleShot(rightState, context(rightState, { wasOnEight: true, calledPocket: "topLeft" }), events({
      firstContactBallId: 8,
      pocketed: [{ ballId: 8, pocket: "topLeft" }]
    }));
    expect(right.endReason).toBe("eightPotted");
    expect(right.winnerId).toBe("p1");
  });

  it("loses when the called 8 is pocketed together with a foul", () => {
    const match = onEight();
    pocket(match, 0);
    pocket(match, 8);
    const result = settleShot(match, context(match, { wasOnEight: true, calledPocket: "topLeft" }), events({
      firstContactBallId: 8,
      pocketed: [{ ballId: 8, pocket: "topLeft" }, { ballId: 0, pocket: "topLeft" }]
    }));
    expect(result.endReason).toBe("eightWithFoul");
    expect(result.winnerId).toBe("p2");
  });

  it("settles resignation in favour of the opponent", () => {
    const result = resignMatch(state(), "p1", "resign", 5000);
    expect(result.winnerId).toBe("p2");
    expect(result.endReason).toBe("resign");
    expect(result.endedAt).toBe(5000);
  });
});
