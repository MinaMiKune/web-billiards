import {
  BALL_RADIUS,
  HEAD_STRING_X,
  RACK_X,
  createRng,
  groupForBall,
  type BallState,
  type Vec2
} from "@billiards/domain";

const spacingX = Math.sqrt(3) * BALL_RADIUS;

function shuffled<T>(values: T[], random: () => number): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function rackPositions(): Vec2[] {
  const positions: Vec2[] = [];
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      positions.push({
        x: RACK_X + row * spacingX,
        y: (column * 2 - row) * BALL_RADIUS
      });
    }
  }
  return positions;
}

/** Creates a complete WPA-style rack. Index 4 is the centre and 10/14 are the rear corners. */
export function createRack(seed = 0): BallState[] {
  const random = createRng(seed);
  const solids = shuffled([1, 2, 3, 4, 5, 6, 7], random);
  const stripes = shuffled([9, 10, 11, 12, 13, 14, 15], random);
  const solidCorner = solids.pop()!;
  const stripeCorner = stripes.pop()!;
  const corners = random() < 0.5
    ? [solidCorner, stripeCorner]
    : [stripeCorner, solidCorner];
  const remaining = shuffled([...solids, ...stripes], random);
  const ids = new Map<number, number>([[4, 8], [10, corners[0]], [14, corners[1]]]);
  let remainingIndex = 0;
  for (let index = 0; index < 15; index += 1) {
    if (!ids.has(index)) {
      ids.set(index, remaining[remainingIndex]);
      remainingIndex += 1;
    }
  }

  const balls: BallState[] = [{
    id: 0,
    position: { x: HEAD_STRING_X, y: 0 },
    velocity: { x: 0, y: 0 },
    pocketed: false
  }];
  rackPositions().forEach((position, index) => {
    balls.push({
      id: ids.get(index)!,
      position,
      velocity: { x: 0, y: 0 },
      pocketed: false
    });
  });
  return balls.sort((left, right) => left.id - right.id);
}

export function isLegalRack(balls: BallState[]): boolean {
  if (balls.length !== 16 || balls.some((ball) => ball.pocketed)) return false;
  const positions = rackPositions();
  const at = (index: number) => balls.find((ball) =>
    ball.id !== 0 &&
    Math.hypot(ball.position.x - positions[index].x, ball.position.y - positions[index].y) < BALL_RADIUS / 100
  );
  const firstCorner = at(10);
  const secondCorner = at(14);
  return at(4)?.id === 8 &&
    groupForBall(firstCorner?.id ?? -1) !== null &&
    groupForBall(firstCorner?.id ?? -1) !== groupForBall(secondCorner?.id ?? -1);
}

/** Returns a new array with the requested ball spotted at the foot spot or the nearest free point. */
export function spotBall(balls: BallState[], ballId: number): BallState[] {
  const result = balls.map((ball) => ({
    ...ball,
    position: { ...ball.position },
    velocity: { ...ball.velocity }
  }));
  const target = result.find((ball) => ball.id === ballId);
  if (!target || ballId === 0) return result;

  const candidates: Vec2[] = [];
  for (let step = 0; step < 32; step += 1) {
    candidates.push({ x: RACK_X + step * BALL_RADIUS * 2.05, y: 0 });
    if (step > 0) {
      candidates.push({ x: RACK_X, y: step * BALL_RADIUS * 2.05 });
      candidates.push({ x: RACK_X, y: -step * BALL_RADIUS * 2.05 });
      candidates.push({ x: RACK_X - step * BALL_RADIUS * 2.05, y: 0 });
    }
  }
  const free = candidates.find((candidate) => result.every((ball) =>
    ball.id === ballId || ball.pocketed ||
    Math.hypot(ball.position.x - candidate.x, ball.position.y - candidate.y) >= BALL_RADIUS * 2.01
  ));
  target.position = free ?? { x: RACK_X, y: 0 };
  target.velocity = { x: 0, y: 0 };
  target.pocketed = false;
  delete target.pocket;
  return result;
}
