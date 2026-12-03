import { afterEach, describe, expect, it } from "vitest";
import {
  BALL_RADIUS,
  FIXED_DT,
  POCKETS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  groupForBall,
  type BallState
} from "@billiards/domain";
import {
  BilliardsPhysics,
  MAX_SHOT_TICKS,
  createInitialBallStates,
  createRailSegments
} from "../src/index";

const worlds: BilliardsPhysics[] = [];
afterEach(() => {
  while (worlds.length) worlds.pop()!.close();
});

async function makePhysics(active: BallState[]): Promise<BilliardsPhysics> {
  const byId = new Map(active.map((ball) => [ball.id, ball]));
  const balls = createInitialBallStates(4).map((ball) => byId.get(ball.id) ?? { ...ball, pocketed: true });
  const physics = await BilliardsPhysics.create({ balls });
  worlds.push(physics);
  return physics;
}

function resting(id: number, x: number, y: number): BallState {
  return { id, position: { x, y }, velocity: { x: 0, y: 0 }, pocketed: false };
}

describe("billiards physics", () => {
  it("builds a legal sixteen-ball rack and six segmented pocket openings", () => {
    const balls = createInitialBallStates(42);
    expect(balls).toHaveLength(16);
    const eight = balls.find((ball) => ball.id === 8)!;
    expect(Math.hypot(eight.position.x - 0.734806, eight.position.y)).toBeLessThan(0.001);
    const rear = balls.filter((ball) => ball.id !== 0 && ball.position.x > 0.82);
    expect(new Set(rear.map((ball) => groupForBall(ball.id))).size).toBe(2);
    expect(createRailSegments()).toHaveLength(6);
  });

  it("uses a fixed timestep and settles only after sustained low speed", async () => {
    const physics = await makePhysics([resting(0, -0.45, 0.2)]);
    physics.shoot(0, 0.2);
    const result = physics.runUntilStopped();
    expect(result.settled).toBe(true);
    expect(result.tick).toBeLessThanOrEqual(MAX_SHOT_TICKS + 1);
    expect(physics.physicsTick / FIXED_DT).toBeGreaterThan(0);
    expect(physics.balls[0].velocity).toEqual({ x: 0, y: 0 });
    expect(physics.isShooting).toBe(false);
  });

  it("rolls with constant table friction instead of viscous drag", async () => {
    // 只留母球自由滚动，避免碰撞干扰：验证减速与速度无关、接近恒定。
    const physics = await makePhysics([resting(0, -1.1, 0)]);
    physics.shoot(0, 0.5);
    const speedAt = (steps: number): number => {
      for (let index = 0; index < steps; index += 1) physics.step();
      const cue = physics.balls[0];
      return Math.hypot(cue.velocity.x, cue.velocity.y);
    };
    const initial = speedAt(1);
    const afterFirstWindow = speedAt(24);
    const afterSecondWindow = speedAt(24);
    expect(initial).toBeGreaterThan(2);
    const firstDrop = initial - afterFirstWindow;
    const secondDrop = afterFirstWindow - afterSecondWindow;
    // 恒定摩擦：两段等长时间内的速度损失应接近；黏性阻尼则第二段会明显更小。
    expect(firstDrop).toBeGreaterThan(0);
    expect(Math.abs(firstDrop - secondDrop)).toBeLessThan(firstDrop * 0.3);
    // 确实有可感知的减速，而不是"几乎匀速然后突然停住"。
    expect(afterSecondWindow).toBeLessThan(initial * 0.85);
    expect(afterSecondWindow).toBeGreaterThan(initial * 0.5);
  });

  it("rebounds from a cushion without tunnelling", async () => {
    const physics = await makePhysics([resting(0, 0.45, 0.25)]);
    physics.shoot(Math.PI / 2, 0.42);
    let rebounded = false;
    for (let index = 0; index < 240; index += 1) {
      physics.step();
      const cue = physics.balls[0];
      expect(Math.abs(cue.position.y)).toBeLessThan(TABLE_WIDTH / 2 + BALL_RADIUS * 2);
      if (cue.velocity.y < -0.01) {
        rebounded = true;
        break;
      }
    }
    expect(rebounded).toBe(true);
  });

  it("records first contact, post-contact rails, and collision impulse", async () => {
    const physics = await makePhysics([resting(0, 0.45, 0), resting(1, 0.45, 0.35)]);
    physics.shoot(Math.PI / 2, 0.5);
    physics.runUntilStopped();
    expect(physics.events.firstContactBallId).toBe(1);
    expect(physics.events.railContacts).toContain(1);
    expect(physics.events.maxImpulse).toBeGreaterThan(0);
  });

  it("detects a pocket geometrically and removes the ball from play", async () => {
    const target = POCKETS.topLeft;
    const start = { x: target.x + 0.2, y: target.y - 0.16 };
    const physics = await makePhysics([resting(0, start.x, start.y)]);
    physics.shoot(Math.atan2(target.y - start.y, target.x - start.x), 0.35);
    physics.runUntilStopped();
    const cue = physics.balls[0];
    expect(cue.pocketed).toBe(true);
    expect(cue.pocket).toBe("topLeft");
    expect(physics.events.pocketed).toEqual([{ ballId: 0, pocket: "topLeft" }]);
  });

  it("restores an in-flight snapshot for deterministic subsequent steps", async () => {
    const first = await makePhysics([resting(0, -0.45, 0.2), resting(1, 0, 0.2)]);
    first.shoot(0, 0.5);
    for (let index = 0; index < 25; index += 1) first.step();
    const snapshot = first.captureSnapshot();
    const second = await BilliardsPhysics.create({ snapshot });
    worlds.push(second);
    for (let index = 0; index < 20; index += 1) {
      first.step();
      second.step();
    }
    expect(second.physicsTick).toBe(first.physicsTick);
    second.balls.forEach((ball, index) => {
      expect(ball.position.x).toBeCloseTo(first.balls[index].position.x, 10);
      expect(ball.position.y).toBeCloseTo(first.balls[index].position.y, 10);
      expect(ball.velocity.x).toBeCloseTo(first.balls[index].velocity.x, 10);
    });
  });

  it("rejects non-finite shots", async () => {
    const physics = await makePhysics([resting(0, -TABLE_LENGTH / 4, 0)]);
    expect(() => physics.shoot(Number.NaN, 0.5)).toThrow(/Invalid/);
    expect(() => physics.shoot(0, Number.POSITIVE_INFINITY)).toThrow(/Invalid/);
  });
});
