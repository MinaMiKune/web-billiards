import {
  BALL_RADIUS,
  HEAD_STRING_X,
  POCKETS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  createRng,
  seedFromString,
  type BallState,
  type Difficulty,
  type MatchState,
  type PocketId,
  type Vec2
} from "@billiards/domain";
import { isValidCueBallPosition } from "@billiards/physics";
import { getLegalTargetBallIds, isOnEight } from "@billiards/rules";

export interface AiShot {
  angle: number;
  power: number;
  calledPocket?: PocketId;
  cueBallPosition?: Vec2;
}

export const AI_DIFFICULTY_CONFIG = {
  easy: { candidates: 12, angleNoise: 0.065, powerNoise: 0.16, safetyWeight: 0.5 },
  medium: { candidates: 48, angleNoise: 0.022, powerNoise: 0.07, safetyWeight: 1 },
  hard: { candidates: 120, angleNoise: 0.004, powerNoise: 0.018, safetyWeight: 1.8 }
} as const;

interface Candidate {
  targetId: number;
  pocket: PocketId;
  angle: number;
  power: number;
  score: number;
}

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

function normalize(vector: Vec2): Vec2 {
  const length = Math.hypot(vector.x, vector.y);
  return length > 1e-9 ? { x: vector.x / length, y: vector.y / length } : { x: 1, y: 0 };
}

function distance(left: Vec2, right: Vec2): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function distanceToSegment(point: Vec2, start: Vec2, end: Vec2): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared < 1e-12) return distance(point, start);
  const amount = clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared, 0, 1);
  return distance(point, { x: start.x + amount * dx, y: start.y + amount * dy });
}

function pathClear(
  balls: BallState[],
  start: Vec2,
  end: Vec2,
  ignored: Set<number>,
  clearance = BALL_RADIUS * 2.04
): boolean {
  return balls.every((ball) => ball.pocketed || ignored.has(ball.id) ||
    distanceToSegment(ball.position, start, end) >= clearance
  );
}

function nearestPocket(ball: BallState): PocketId {
  return (Object.entries(POCKETS) as [PocketId, Vec2][])
    .sort((left, right) => distance(ball.position, left[1]) - distance(ball.position, right[1]))[0][0];
}

function buildCandidates(state: MatchState, cuePosition: Vec2, targets: BallState[], difficulty: Difficulty): Candidate[] {
  const config = AI_DIFFICULTY_CONFIG[difficulty];
  const powers = difficulty === "easy" ? [0.62] : difficulty === "medium" ? [0.48, 0.76] : [0.42, 0.66, 0.9];
  const candidates: Candidate[] = [];
  for (const target of targets) {
    for (const [pocketId, pocket] of Object.entries(POCKETS) as [PocketId, Vec2][]) {
      const objectDirection = normalize({ x: pocket.x - target.position.x, y: pocket.y - target.position.y });
      const ghost = {
        x: target.position.x - objectDirection.x * BALL_RADIUS * 2,
        y: target.position.y - objectDirection.y * BALL_RADIUS * 2
      };
      const cueDistance = distance(cuePosition, ghost);
      if (cueDistance < BALL_RADIUS * 0.5) continue;
      const shotDirection = normalize({ x: ghost.x - cuePosition.x, y: ghost.y - cuePosition.y });
      const cut = shotDirection.x * objectDirection.x + shotDirection.y * objectDirection.y;
      if (cut < 0.08) continue;
      const objectDistance = distance(target.position, pocket);
      const cueClear = pathClear(state.balls, cuePosition, ghost, new Set([0, target.id]));
      const objectClear = pathClear(state.balls, target.position, pocket, new Set([0, target.id]));
      const desiredPower = clamp(0.3 + (cueDistance + objectDistance) * 0.19 + (1 - cut) * 0.18, 0.32, 0.96);
      for (const power of powers) {
        const obstruction = (cueClear ? 0 : 1) + (objectClear ? 0 : 1);
        candidates.push({
          targetId: target.id,
          pocket: pocketId,
          angle: Math.atan2(shotDirection.y, shotDirection.x),
          power: clamp(power * 0.35 + desiredPower * 0.65, 0.15, 1),
          score: cut * 4 - cueDistance * 0.3 - objectDistance * 0.45 -
            obstruction * 7 * config.safetyWeight - Math.abs(power - desiredPower) * 1.4
        });
      }
    }
  }
  return candidates.sort((left, right) => right.score - left.score).slice(0, config.candidates);
}

function chooseCuePosition(state: MatchState, targets: BallState[], restriction: "kitchen" | "full"): Vec2 | undefined {
  const candidates: { position: Vec2; score: number }[] = [];
  for (const target of targets) {
    for (const pocket of Object.values(POCKETS)) {
      const direction = normalize({ x: pocket.x - target.position.x, y: pocket.y - target.position.y });
      for (const backoff of [0.09, 0.2, 0.38]) {
        const position = {
          x: target.position.x - direction.x * (BALL_RADIUS * 2 + backoff),
          y: target.position.y - direction.y * (BALL_RADIUS * 2 + backoff)
        };
        if (isValidCueBallPosition(state.balls, position, restriction)) {
          candidates.push({ position, score: backoff + distance(position, target.position) * 0.1 });
        }
      }
    }
  }
  if (candidates.length) return candidates.sort((left, right) => left.score - right.score)[0].position;

  const step = BALL_RADIUS * 2.2;
  for (let x = -TABLE_LENGTH / 2 + BALL_RADIUS; x <= TABLE_LENGTH / 2 - BALL_RADIUS; x += step) {
    if (restriction === "kitchen" && x > HEAD_STRING_X) continue;
    for (let y = -TABLE_WIDTH / 2 + BALL_RADIUS; y <= TABLE_WIDTH / 2 - BALL_RADIUS; y += step) {
      const position = { x, y };
      if (isValidCueBallPosition(state.balls, position, restriction)) return position;
    }
  }
  return undefined;
}

export async function chooseAiShot(state: MatchState, difficulty: Difficulty, seed?: number): Promise<AiShot> {
  if (!Object.hasOwn(AI_DIFFICULTY_CONFIG, difficulty)) throw new Error("Unknown AI difficulty");
  if (state.phase !== "aiming" && state.phase !== "ballInHand") throw new Error("AI cannot shoot in the current phase");
  const playerIndex = state.currentPlayerIndex;
  const legalIds = new Set(getLegalTargetBallIds(state, playerIndex));
  const targets = state.balls.filter((ball) => legalIds.has(ball.id) && !ball.pocketed);
  if (!targets.length) throw new Error("No legal target ball remains");

  const random = createRng(seed ?? seedFromString(`${state.matchId}:${state.shotNumber}:${difficulty}`));
  const config = AI_DIFFICULTY_CONFIG[difficulty];
  const needsCuePlacement = state.phase === "ballInHand" || state.ballInHand !== "none";
  const restriction = state.ballInHand === "kitchen" ? "kitchen" : "full";
  const cueBallPosition = needsCuePlacement
    ? chooseCuePosition(state, targets, restriction)
    : state.balls.find((ball) => ball.id === 0)?.position;
  if (!cueBallPosition) throw new Error("No legal cue ball placement is available");

  if (state.breakShot) {
    const apex = targets.reduce((closest, target) =>
      distance(target.position, cueBallPosition) < distance(closest.position, cueBallPosition) ? target : closest
    );
    return {
      angle: Math.atan2(apex.position.y - cueBallPosition.y, apex.position.x - cueBallPosition.x) +
        (random() * 2 - 1) * config.angleNoise * 0.35,
      power: clamp(0.9 + (random() * 2 - 1) * config.powerNoise * 0.2, 0.65, 1),
      ...(needsCuePlacement ? { cueBallPosition } : {})
    };
  }

  const candidates = buildCandidates(state, cueBallPosition, targets, difficulty);
  const onEight = isOnEight(state, playerIndex);
  if (!candidates.length) {
    const target = targets.reduce((closest, candidate) =>
      distance(candidate.position, cueBallPosition) < distance(closest.position, cueBallPosition) ? candidate : closest
    );
    return {
      angle: Math.atan2(target.position.y - cueBallPosition.y, target.position.x - cueBallPosition.x) +
        (random() * 2 - 1) * config.angleNoise,
      power: clamp(0.38 + (random() * 2 - 1) * config.powerNoise, 0.15, 1),
      ...(onEight ? { calledPocket: nearestPocket(target) } : {}),
      ...(needsCuePlacement ? { cueBallPosition } : {})
    };
  }

  const selectionPool = candidates.slice(0, difficulty === "easy" ? Math.min(6, candidates.length) : difficulty === "medium" ? 3 : 1);
  const selected = selectionPool[Math.floor(random() * selectionPool.length)];
  return {
    angle: selected.angle + (random() * 2 - 1) * config.angleNoise,
    power: clamp(selected.power + (random() * 2 - 1) * config.powerNoise, 0.08, 1),
    calledPocket: selected.pocket,
    ...(needsCuePlacement ? { cueBallPosition } : {})
  };
}
