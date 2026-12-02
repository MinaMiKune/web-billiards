import {
  BALL_RADIUS,
  HEAD_STRING_X,
  POCKET_RADIUS,
  POCKETS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  type BallState,
  type PocketId,
  type Vec2
} from "@billiards/domain";

export interface RailSegment {
  center: Vec2;
  halfExtents: Vec2;
}

export const RAIL_THICKNESS = 0.09;
export const TABLE_HALF_LENGTH = TABLE_LENGTH / 2;
export const TABLE_HALF_WIDTH = TABLE_WIDTH / 2;

/** Six openings are left by two long rails per side and one short rail per end. */
export function createRailSegments(): RailSegment[] {
  const cornerGap = POCKET_RADIUS * 0.9;
  const middleGap = POCKET_RADIUS * 0.88;
  const halfRail = RAIL_THICKNESS / 2;
  const segments: RailSegment[] = [];
  for (const side of [-1, 1]) {
    const y = side * (TABLE_HALF_WIDTH + halfRail);
    const longIntervals: [number, number][] = [
      [-TABLE_HALF_LENGTH + cornerGap, -middleGap],
      [middleGap, TABLE_HALF_LENGTH - cornerGap]
    ];
    for (const [left, right] of longIntervals) {
      segments.push({
        center: { x: (left + right) / 2, y },
        halfExtents: { x: (right - left) / 2, y: halfRail }
      });
    }
    segments.push({
      center: { x: side * (TABLE_HALF_LENGTH + halfRail), y: 0 },
      halfExtents: { x: halfRail, y: TABLE_HALF_WIDTH - cornerGap }
    });
  }
  return segments;
}

function pointSegmentDistance(point: Vec2, start: Vec2, end: Vec2): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const amount = Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
  ));
  return Math.hypot(point.x - (start.x + amount * dx), point.y - (start.y + amount * dy));
}

export function findPocketAt(position: Vec2, previous?: Vec2): PocketId | undefined {
  for (const [id, pocket] of Object.entries(POCKETS) as [PocketId, Vec2][]) {
    const distance = previous
      ? pointSegmentDistance(pocket, previous, position)
      : Math.hypot(position.x - pocket.x, position.y - pocket.y);
    if (distance <= POCKET_RADIUS) return id;
  }
  return undefined;
}

export function isOutsideTable(position: Vec2): boolean {
  const margin = POCKET_RADIUS * 1.75;
  return Math.abs(position.x) > TABLE_HALF_LENGTH + margin ||
    Math.abs(position.y) > TABLE_HALF_WIDTH + margin;
}

export function isValidCueBallPosition(
  balls: BallState[],
  position: Vec2,
  restriction: "none" | "kitchen" | "full" = "full"
): boolean {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return false;
  if (restriction === "none") return false;
  if (Math.abs(position.x) > TABLE_HALF_LENGTH - BALL_RADIUS ||
      Math.abs(position.y) > TABLE_HALF_WIDTH - BALL_RADIUS) return false;
  if (restriction === "kitchen" && position.x > HEAD_STRING_X) return false;
  if ((Object.values(POCKETS) as Vec2[]).some((pocket) =>
    Math.hypot(position.x - pocket.x, position.y - pocket.y) < POCKET_RADIUS + BALL_RADIUS
  )) return false;
  return balls.every((ball) => ball.id === 0 || ball.pocketed ||
    Math.hypot(position.x - ball.position.x, position.y - ball.position.y) >= BALL_RADIUS * 2.001
  );
}
