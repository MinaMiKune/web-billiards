import {
  HEAD_STRING_X,
  groupForBall,
  otherIndex,
  remainingInGroup,
  seedFromString,
  type BallGroup,
  type BreakOption,
  type MatchMode,
  type MatchResult,
  type MatchState,
  type Player,
  type PlayerIndex
} from "@billiards/domain";
import { createRack, spotBall } from "./rack";

export interface CreateMatchStateOptions {
  matchId?: string;
  mode: MatchMode;
  players: [Player, Player];
  seed?: number;
  now?: number;
}

export function cloneMatchState(state: MatchState): MatchState {
  return {
    ...state,
    balls: state.balls.map((ball) => ({
      ...ball,
      position: { ...ball.position },
      velocity: { ...ball.velocity }
    })),
    players: state.players.map((player) => ({ ...player })) as [Player, Player],
    groups: [...state.groups] as [BallGroup | null, BallGroup | null],
    pendingBreakOptions: state.pendingBreakOptions ? [...state.pendingBreakOptions] : undefined,
    stats: {
      fouls: [...state.stats.fouls] as [number, number],
      turns: [...state.stats.turns] as [number, number],
      pocketed: [...state.stats.pocketed] as [number, number]
    }
  };
}

export function createInitialMatchState(options: CreateMatchStateOptions): MatchState {
  const now = options.now ?? Date.now();
  const matchId = options.matchId ?? `match-${now.toString(36)}`;
  return {
    matchId,
    rulesVersion: "wpa8-common-v1",
    mode: options.mode,
    phase: "aiming",
    balls: createRack(options.seed ?? seedFromString(matchId)),
    players: options.players.map((player) => ({ ...player })) as [Player, Player],
    currentPlayerIndex: 0,
    groups: [null, null],
    openTable: true,
    breakShot: true,
    shotNumber: 0,
    revision: 0,
    message: "开球",
    ballInHand: "none",
    createdAt: now,
    startedAt: now,
    stats: { fouls: [0, 0], turns: [0, 0], pocketed: [0, 0] }
  };
}

export function isOnEight(state: MatchState, playerIndex: PlayerIndex): boolean {
  const group = state.groups[playerIndex];
  return group !== null && remainingInGroup(state.balls, group) === 0;
}

export function getLegalTargetBallIds(state: MatchState, playerIndex: PlayerIndex): number[] {
  if (isOnEight(state, playerIndex)) {
    return state.balls.some((ball) => ball.id === 8 && !ball.pocketed) ? [8] : [];
  }
  if (state.breakShot || state.openTable || state.groups[playerIndex] === null) {
    return state.balls.filter((ball) => ball.id !== 0 && ball.id !== 8 && !ball.pocketed).map((ball) => ball.id);
  }
  const group = state.groups[playerIndex]!;
  return state.balls.filter((ball) => !ball.pocketed && groupForBall(ball.id) === group).map((ball) => ball.id);
}

export function applyBreakOption(state: MatchState, option: BreakOption, seed = state.shotNumber + 1): MatchState {
  if (state.phase !== "breakOption" || !state.pendingBreakOptions?.includes(option)) {
    throw new Error("Break option is not available");
  }
  const next = cloneMatchState(state);
  const breaker: PlayerIndex = next.stats.turns[0] > next.stats.turns[1] ? 0 : 1;
  const scratch = next.foul === "scratch" || next.balls.some((ball) => ball.id === 0 && ball.pocketed);
  delete next.foul;
  delete next.pendingBreakOptions;
  delete next.pendingEightOnBreak;
  delete next.calledPocket;
  next.revision += 1;
  next.openTable = true;
  next.groups = [null, null];

  if (option === "rerackBreaker" || option === "rerackOpponent") {
    next.balls = createRack(seed);
    next.currentPlayerIndex = option === "rerackBreaker" ? breaker : otherIndex(breaker);
    next.breakShot = true;
    next.phase = "aiming";
    next.ballInHand = "none";
    next.message = next.currentPlayerIndex === breaker ? "重新码球，由原开球方开球" : "重新码球，换对方开球";
    return next;
  }

  next.breakShot = false;
  if (next.balls.some((ball) => ball.id === 8 && ball.pocketed)) {
    next.balls = spotBall(next.balls, 8);
  }
  next.ballInHand = scratch ? "kitchen" : "none";
  next.phase = scratch ? "ballInHand" : "aiming";
  if (scratch) {
    const cue = next.balls.find((ball) => ball.id === 0)!;
    cue.pocketed = false;
    delete cue.pocket;
    cue.position = { x: HEAD_STRING_X, y: 0 };
    cue.velocity = { x: 0, y: 0 };
  }
  next.message = option === "spotEight" ? "8号球已摆回置球点" : "接受当前球局";
  return next;
}

export function resignMatch(
  state: MatchState,
  playerId: string,
  reason: "resign" | "disconnect" = "resign",
  now = Date.now()
): MatchState {
  if (state.phase === "gameOver") throw new Error("Match is already over");
  const playerIndex = state.players.findIndex((player) => player.id === playerId);
  if (playerIndex < 0) throw new Error("Unknown player");
  const next = cloneMatchState(state);
  next.phase = "gameOver";
  next.winnerId = next.players[otherIndex(playerIndex as PlayerIndex)].id;
  next.endReason = reason;
  next.endedAt = now;
  next.ballInHand = "none";
  next.previousPhase = undefined;
  next.message = reason === "disconnect" ? "对手断线，比赛结束" : "对手认输，比赛结束";
  next.revision += 1;
  return next;
}

export function createMatchResult(state: MatchState): MatchResult {
  if (state.phase !== "gameOver" || !state.endReason || state.endedAt === undefined) {
    throw new Error("Match has not ended");
  }
  return {
    schemaVersion: 1,
    matchId: state.matchId,
    rulesVersion: state.rulesVersion,
    mode: state.mode,
    transport: state.mode === "lan-ws" ? "ws" : state.mode === "lan-p2p" ? "p2p" : "local",
    startedAt: state.startedAt,
    endedAt: state.endedAt,
    players: state.players.map((player) => ({
      id: player.id,
      name: player.name,
      ...(player.difficulty ? { difficulty: player.difficulty } : {})
    })) as MatchResult["players"],
    ...(state.winnerId ? { winnerId: state.winnerId } : {}),
    endReason: state.endReason,
    fouls: [...state.stats.fouls],
    turns: [...state.stats.turns],
    pocketed: [...state.stats.pocketed],
    durationMs: Math.max(0, state.endedAt - state.startedAt)
  };
}
