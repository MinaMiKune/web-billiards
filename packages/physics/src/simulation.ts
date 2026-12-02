import {
  BALL_RADIUS,
  FIXED_DT,
  HEAD_STRING_X,
  MAX_SHOT_SECONDS,
  MAX_SHOT_SPEED,
  RACK_X,
  STOP_SPEED,
  STOP_TICKS,
  createRng,
  type BallState,
  type ShotEvents,
  type Vec2
} from "@billiards/domain";
import { RapierWorld, type PhysicsCollision } from "./RapierWorld";
import { isValidCueBallPosition } from "./tableGeometry";
import { cloneBallStates, type PhysicsSnapshot } from "./snapshot";

export const MAX_SHOT_TICKS = Math.ceil(MAX_SHOT_SECONDS / FIXED_DT);

export interface PhysicsStepResult {
  tick: number;
  settled: boolean;
  timedOut: boolean;
  collisions: PhysicsCollision[];
  events: ShotEvents;
}

export interface BilliardsPhysicsOptions {
  balls?: BallState[];
  snapshot?: PhysicsSnapshot;
}

export function createInitialBallStates(seed = 0): BallState[] {
  const random = createRng(seed);
  const shuffle = <T>(values: T[]): T[] => {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = Math.floor(random() * (index + 1));
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  };
  const solids = shuffle([1, 2, 3, 4, 5, 6, 7]);
  const stripes = shuffle([9, 10, 11, 12, 13, 14, 15]);
  const solidCorner = solids.pop()!;
  const stripeCorner = stripes.pop()!;
  const corners = random() < 0.5 ? [solidCorner, stripeCorner] : [stripeCorner, solidCorner];
  const remaining = shuffle([...solids, ...stripes]);
  const assignments = new Map<number, number>([[4, 8], [10, corners[0]], [14, corners[1]]]);
  let next = 0;
  for (let index = 0; index < 15; index += 1) {
    if (!assignments.has(index)) assignments.set(index, remaining[next++]);
  }
  const balls: BallState[] = [{
    id: 0,
    position: { x: HEAD_STRING_X, y: 0 },
    velocity: { x: 0, y: 0 },
    pocketed: false
  }];
  let rackIndex = 0;
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      balls.push({
        id: assignments.get(rackIndex++)!,
        position: {
          x: RACK_X + row * Math.sqrt(3) * BALL_RADIUS,
          y: (column * 2 - row) * BALL_RADIUS
        },
        velocity: { x: 0, y: 0 },
        pocketed: false
      });
    }
  }
  return balls.sort((left, right) => left.id - right.id);
}

/** Fixed-step, authoritative 2D billiards simulation. Coordinates and velocities use SI units. */
export class BilliardsPhysics {
  private readonly rapier: RapierWorld;
  private tick = 0;
  private shotActive = false;
  private shotTicks = 0;
  private stableTicks = 0;
  private timedOut = false;
  private closed = false;

  private constructor(rapier: RapierWorld) {
    this.rapier = rapier;
  }

  static async create(options: BilliardsPhysicsOptions = {}): Promise<BilliardsPhysics> {
    const balls = options.snapshot?.balls ?? options.balls ?? createInitialBallStates();
    const physics = new BilliardsPhysics(await RapierWorld.create(cloneBallStates(balls)));
    if (options.snapshot) physics.restoreSnapshot(options.snapshot);
    return physics;
  }

  get physicsTick(): number {
    return this.tick;
  }

  get isShooting(): boolean {
    return this.shotActive;
  }

  get balls(): BallState[] {
    return this.rapier.getBallStates();
  }

  get events(): ShotEvents {
    return this.rapier.getShotEvents();
  }

  shoot(angle: number, power: number): void {
    this.assertOpen();
    if (this.shotActive) throw new Error("A shot is already active");
    if (!Number.isFinite(angle) || !Number.isFinite(power) || power < 0 || power > 1) {
      throw new Error("Invalid shot parameters");
    }
    this.rapier.resetShotEvents();
    this.shotTicks = 0;
    this.stableTicks = 0;
    this.timedOut = false;
    const speed = MAX_SHOT_SPEED * power;
    this.rapier.setCueVelocity({ x: Math.cos(angle) * speed, y: Math.sin(angle) * speed });
    this.shotActive = true;
  }

  step(): PhysicsStepResult {
    this.assertOpen();
    this.tick += 1;
    if (!this.shotActive) {
      return { tick: this.tick, settled: false, timedOut: false, collisions: [], events: this.events };
    }

    const result = this.rapier.step();
    this.shotTicks += 1;
    let settled = false;
    if (this.shotTicks >= MAX_SHOT_TICKS) {
      this.rapier.stopAll();
      this.timedOut = true;
      settled = true;
    } else if (this.rapier.maximumSpeed() <= STOP_SPEED) {
      this.rapier.stopAll();
      this.stableTicks += 1;
      settled = this.stableTicks >= STOP_TICKS;
    } else {
      this.stableTicks = 0;
    }
    if (settled) {
      this.shotActive = false;
      this.rapier.stopAll();
    }
    return {
      tick: this.tick,
      settled,
      timedOut: this.timedOut,
      collisions: result.collisions,
      events: this.events
    };
  }

  runUntilStopped(): PhysicsStepResult {
    if (!this.shotActive) throw new Error("No active shot");
    let result: PhysicsStepResult | undefined;
    const remaining = MAX_SHOT_TICKS - this.shotTicks + 1;
    for (let count = 0; count < remaining && !result?.settled; count += 1) result = this.step();
    if (!result?.settled) throw new Error("Shot did not settle within its bounded simulation time");
    return result;
  }

  isValidCuePlacement(position: Vec2, restriction: "kitchen" | "full"): boolean {
    return isValidCueBallPosition(this.balls, position, restriction);
  }

  placeCueBall(position: Vec2, restriction: "kitchen" | "full"): void {
    this.assertOpen();
    if (this.shotActive || !this.isValidCuePlacement(position, restriction)) {
      throw new Error("Invalid cue ball placement");
    }
    this.rapier.setCuePosition(position);
  }

  captureSnapshot(): PhysicsSnapshot {
    return {
      version: 1,
      tick: this.tick,
      balls: this.balls,
      shotActive: this.shotActive,
      shotTicks: this.shotTicks,
      stableTicks: this.stableTicks,
      timedOut: this.timedOut,
      events: this.events
    };
  }

  restoreSnapshot(snapshot: PhysicsSnapshot): void {
    this.assertOpen();
    if (snapshot.version !== 1 || !Number.isSafeInteger(snapshot.tick) || snapshot.tick < 0) {
      throw new Error("Invalid physics snapshot");
    }
    if (![snapshot.shotTicks, snapshot.stableTicks].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error("Invalid physics snapshot counters");
    }
    for (const ball of snapshot.balls) {
      if (![ball.position.x, ball.position.y, ball.velocity.x, ball.velocity.y].every(Number.isFinite)) {
        throw new Error("Invalid physics snapshot ball state");
      }
    }
    this.rapier.loadBalls(snapshot.balls);
    this.tick = snapshot.tick;
    this.shotActive = snapshot.shotActive;
    this.shotTicks = snapshot.shotTicks;
    this.stableTicks = snapshot.stableTicks;
    this.timedOut = snapshot.timedOut;
    this.rapier.restoreShotEvents(snapshot.events);
  }

  loadBalls(balls: BallState[]): void {
    this.assertOpen();
    this.rapier.loadBalls(balls);
    this.shotActive = false;
    this.shotTicks = 0;
    this.stableTicks = 0;
    this.timedOut = false;
    this.rapier.resetShotEvents();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rapier.close();
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Physics world is closed");
  }
}
