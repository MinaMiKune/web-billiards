import {
  HEAD_STRING_X,
  groupForBall,
  otherIndex,
  type FoulReason,
  type MatchState,
  type ShotContext,
  type ShotEvents
} from "@billiards/domain";
import { cloneMatchState } from "./machine";
import { spotBall } from "./rack";
import { END_TEXT, FOUL_TEXT } from "./rulesText";

function firstContactIsLegal(state: MatchState, context: ShotContext, ballId: number): boolean {
  if (ballId === 0 || ballId === 8) return context.wasOnEight && ballId === 8;
  if (context.wasOnEight) return false;
  if (context.isBreak || context.wasOpenTable) return true;
  const group = context.groupsAtStart[context.playerIndex];
  return group !== null && groupForBall(ballId) === group;
}

function prepareCueBall(state: MatchState): void {
  const cue = state.balls.find((ball) => ball.id === 0);
  if (!cue) return;
  cue.pocketed = false;
  delete cue.pocket;
  cue.position = { x: HEAD_STRING_X, y: 0 };
  cue.velocity = { x: 0, y: 0 };
}

function endMatch(state: MatchState, winnerIndex: 0 | 1, reason: "eightPotted" | "earlyEight" | "eightWrongPocket" | "eightWithFoul", now: number): void {
  state.phase = "gameOver";
  state.winnerId = state.players[winnerIndex].id;
  state.endReason = reason;
  state.endedAt = now;
  state.ballInHand = "none";
  state.message = END_TEXT[reason];
}

/**
 * Settles one completely simulated shot. The supplied state contains post-shot ball positions;
 * the context must have been captured before the shot. The input is never mutated.
 */
export function settleShot(
  state: MatchState,
  context: ShotContext,
  events: ShotEvents,
  now = Date.now()
): MatchState {
  if (state.players[context.playerIndex].id !== context.shooterId) {
    throw new Error("Shot context does not match the shooter");
  }
  const next = cloneMatchState(state);
  const shooter = context.playerIndex;
  const opponent = otherIndex(shooter);
  const firstContact = events.firstContactBallId;
  const pocketedEight = events.pocketed.find((ball) => ball.ballId === 8);
  const offTable = new Set(events.ballsOffTable);
  const scratch = offTable.has(0) || events.pocketed.some((ball) => ball.ballId === 0);
  const anyPocketed = events.pocketed.length > 0;
  const anyObjectPocketed = events.pocketed.some((ball) => ball.ballId !== 0);
  const uniquePocketed = new Set(events.pocketed.map((ball) => ball.ballId));

  next.shotNumber += 1;
  next.revision += 1;
  next.stats.turns[shooter] += 1;
  next.stats.pocketed[shooter] += [...uniquePocketed].filter((id) => id !== 0 && id !== 8).length;
  delete next.calledPocket;
  delete next.pendingBreakOptions;
  delete next.pendingEightOnBreak;
  delete next.foul;
  next.ballInHand = "none";

  for (const ballId of offTable) {
    if (ballId !== 0) next.balls = spotBall(next.balls, ballId);
  }

  let foul: FoulReason | undefined;
  if (firstContact === undefined || firstContact === 0) {
    foul = "noContact";
  } else if (!firstContactIsLegal(state, context, firstContact)) {
    foul = "wrongFirstContact";
  } else if (offTable.size > 0) {
    foul = "ballOffTable";
  } else if (scratch) {
    foul = "scratch";
  } else if (!anyPocketed && !events.cueBallRail && events.railContacts.length === 0) {
    foul = "noRailAfterContact";
  }

  const distinctObjectRails = new Set(events.railContacts.filter((id) => id > 0 && id <= 15));
  const breakRequirementMet = anyObjectPocketed || distinctObjectRails.size >= 4;
  const illegalBreak = context.isBreak && (
    !breakRequirementMet || foul === "noContact" || foul === "wrongFirstContact" ||
    foul === "noRailAfterContact" || foul === "ballOffTable"
  );

  if (illegalBreak && foul !== "scratch" && foul !== "ballOffTable") foul = "illegalBreak";

  if (foul) {
    next.foul = foul;
    next.stats.fouls[shooter] += 1;
  }

  if (context.isBreak) {
    next.openTable = true;
    next.groups = [null, null];
    if (pocketedEight) {
      next.phase = "breakOption";
      next.pendingEightOnBreak = true;
      next.currentPlayerIndex = illegalBreak || foul ? opponent : shooter;
      next.pendingBreakOptions = illegalBreak || foul
        ? ["spotEight", "rerackBreaker", "rerackOpponent"]
        : ["spotEight", "rerackBreaker"];
      next.message = "开球打进8号球，请选择摆回8号球或重新码球";
      return next;
    }
    if (illegalBreak) {
      next.phase = "breakOption";
      next.currentPlayerIndex = opponent;
      next.pendingBreakOptions = ["accept", "rerackBreaker", "rerackOpponent"];
      next.message = FOUL_TEXT.illegalBreak;
      return next;
    }
    next.breakShot = false;
    if (foul) {
      next.currentPlayerIndex = opponent;
      next.phase = "ballInHand";
      next.ballInHand = "kitchen";
      next.message = FOUL_TEXT[foul];
      prepareCueBall(next);
    } else {
      next.currentPlayerIndex = anyObjectPocketed ? shooter : opponent;
      next.phase = "aiming";
      next.message = anyObjectPocketed ? "开球入球，继续击球；球桌仍开放" : "开球未入球，交换击球权";
    }
    return next;
  }

  if (pocketedEight) {
    if (!context.wasOnEight) {
      endMatch(next, opponent, "earlyEight", now);
    } else if (foul) {
      endMatch(next, opponent, "eightWithFoul", now);
    } else if (!context.calledPocket || pocketedEight.pocket !== context.calledPocket) {
      endMatch(next, opponent, "eightWrongPocket", now);
    } else {
      endMatch(next, shooter, "eightPotted", now);
    }
    return next;
  }

  if (foul) {
    next.currentPlayerIndex = opponent;
    next.phase = "ballInHand";
    next.ballInHand = "full";
    next.message = FOUL_TEXT[foul];
    prepareCueBall(next);
    return next;
  }

  let pocketedGroup = null as "solids" | "stripes" | null;
  for (const ball of events.pocketed) {
    pocketedGroup = groupForBall(ball.ballId);
    if (pocketedGroup) break;
  }
  if (context.wasOpenTable && pocketedGroup) {
    next.groups[shooter] = pocketedGroup;
    next.groups[opponent] = pocketedGroup === "solids" ? "stripes" : "solids";
    next.openTable = false;
  }

  const startingGroup = context.groupsAtStart[shooter];
  const continues = context.wasOpenTable
    ? pocketedGroup !== null
    : context.wasOnEight
      ? false
      : events.pocketed.some((ball) => groupForBall(ball.ballId) === startingGroup);
  next.currentPlayerIndex = continues ? shooter : opponent;
  next.phase = "aiming";
  next.ballInHand = "none";
  next.message = continues ? "合法入球，继续击球" : "交换击球权";
  return next;
}

