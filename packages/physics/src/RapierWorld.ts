import RAPIER from "@dimforge/rapier2d-compat";
import type { Collider, EventQueue, RigidBody, World } from "@dimforge/rapier2d-compat";
import {
  BALL_RADIUS,
  FIXED_DT,
  TABLE_FRICTION_DECELERATION,
  type BallState,
  type PocketId,
  type ShotEvents,
  type Vec2
} from "@billiards/domain";
import { createRailSegments, findPocketAt, isOutsideTable } from "./tableGeometry";
import { cloneShotEvents, emptyShotEvents } from "./snapshot";

export interface PhysicsCollision {
  ballIds: [number, number];
  impulse: number;
}

export interface WorldStepResult {
  collisions: PhysicsCollision[];
}

type ColliderMetadata =
  | { kind: "ball"; ballId: number }
  | { kind: "rail" };

/** Thin, explicit owner of the Rapier world. All public coordinates are metres. */
export class RapierWorld {
  readonly world: World;
  private readonly eventQueue: EventQueue;
  private readonly bodies = new Map<number, RigidBody>();
  private readonly colliders = new Map<number, Collider>();
  private readonly metadata = new Map<number, ColliderMetadata>();
  private readonly pocketed = new Map<number, { pocket?: PocketId }>();
  private shotEvents: ShotEvents = emptyShotEvents();

  private constructor(balls: BallState[]) {
    this.world = new RAPIER.World({ x: 0, y: 0 });
    this.world.timestep = FIXED_DT;
    this.world.lengthUnit = 1;
    this.world.numSolverIterations = 8;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.createRails();
    for (const ball of balls) this.createBall(ball);
  }

  static async create(balls: BallState[]): Promise<RapierWorld> {
    await RAPIER.init();
    return new RapierWorld(balls);
  }

  private createRails(): void {
    for (const segment of createRailSegments()) {
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(segment.halfExtents.x, segment.halfExtents.y)
          .setTranslation(segment.center.x, segment.center.y)
          .setRestitution(0.84)
          .setFriction(0.04)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(0)
      );
      this.metadata.set(collider.handle, { kind: "rail" });
      this.colliders.set(collider.handle, collider);
    }
  }

  private createBall(ball: BallState): void {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(ball.position.x, ball.position.y)
        .setLinvel(ball.velocity.x, ball.velocity.y)
        // 只保留极弱空气阻尼；台面摩擦由恒定库仑减速单独施加，
        // 否则黏性阻尼会让低速球几乎不减速、高速球又刹得太急。
        .setLinearDamping(0.08)
        .setAngularDamping(0.45)
        .setCcdEnabled(true)
        .setSoftCcdPrediction(BALL_RADIUS * 2)
        .setCanSleep(false)
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL_RADIUS)
        .setMass(0.17)
        .setRestitution(0.95)
        .setFriction(0.08)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(0),
      body
    );
    this.bodies.set(ball.id, body);
    this.colliders.set(collider.handle, collider);
    this.metadata.set(collider.handle, { kind: "ball", ballId: ball.id });
    if (ball.pocketed) {
      this.pocketed.set(ball.id, ball.pocket ? { pocket: ball.pocket } : {});
      body.setEnabled(false);
    }
  }

  resetShotEvents(): void {
    this.shotEvents = emptyShotEvents();
  }

  getShotEvents(): ShotEvents {
    return cloneShotEvents(this.shotEvents);
  }

  restoreShotEvents(events: ShotEvents): void {
    this.shotEvents = cloneShotEvents(events);
  }

  private applyTableFriction(): void {
    // 台呢近似库仑摩擦：减速度与当前速度无关，方向与速度相反。
    // 这样滚动过程是稳定减速，而不是黏性阻尼那种"一直匀速、临停才卡住"。
    const speedLoss = TABLE_FRICTION_DECELERATION * FIXED_DT;
    for (const [id, body] of this.bodies) {
      if (this.pocketed.has(id)) continue;
      const velocity = body.linvel();
      const speed = Math.hypot(velocity.x, velocity.y);
      if (speed <= speedLoss) {
        body.setLinvel({ x: 0, y: 0 }, true);
        continue;
      }
      const scale = (speed - speedLoss) / speed;
      body.setLinvel({ x: velocity.x * scale, y: velocity.y * scale }, true);
    }
  }

  step(): WorldStepResult {
    const previous = new Map<number, Vec2>();
    for (const [id, body] of this.bodies) {
      if (!this.pocketed.has(id)) {
        const position = body.translation();
        previous.set(id, { x: position.x, y: position.y });
      }
    }

    this.world.step(this.eventQueue);
    this.applyTableFriction();
    const collisions: PhysicsCollision[] = [];
    this.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      if (!started) return;
      const first = this.metadata.get(handle1);
      const second = this.metadata.get(handle2);
      if (!first || !second) return;
      if (first.kind === "ball" && second.kind === "ball") {
        const pair: [number, number] = first.ballId < second.ballId
          ? [first.ballId, second.ballId]
          : [second.ballId, first.ballId];
        collisions.push({ ballIds: pair, impulse: 0 });
        if (this.shotEvents.firstContactBallId === undefined) {
          if (first.ballId === 0 && second.ballId !== 0) this.shotEvents.firstContactBallId = second.ballId;
          if (second.ballId === 0 && first.ballId !== 0) this.shotEvents.firstContactBallId = first.ballId;
        }
        return;
      }
      const ball = first.kind === "ball" ? first : second.kind === "ball" ? second : undefined;
      if (ball && this.shotEvents.firstContactBallId !== undefined) {
        this.shotEvents.railContacts.push(ball.ballId);
        if (ball.ballId === 0) this.shotEvents.cueBallRail = true;
      }
    });

    this.eventQueue.drainContactForceEvents((event) => {
      const impulse = event.totalForceMagnitude() * FIXED_DT;
      if (!Number.isFinite(impulse)) throw new Error("Non-finite contact impulse");
      this.shotEvents.maxImpulse = Math.max(this.shotEvents.maxImpulse, impulse);
      const first = this.metadata.get(event.collider1());
      const second = this.metadata.get(event.collider2());
      if (first?.kind === "ball" && second?.kind === "ball") {
        const collision = collisions.find((candidate) =>
          candidate.ballIds.includes(first.ballId) && candidate.ballIds.includes(second.ballId)
        );
        if (collision) collision.impulse = Math.max(collision.impulse, impulse);
      }
    });

    for (const [id, body] of this.bodies) {
      if (this.pocketed.has(id)) continue;
      const position = body.translation();
      const velocity = body.linvel();
      if (![position.x, position.y, velocity.x, velocity.y].every(Number.isFinite)) {
        throw new Error(`Non-finite physics state for ball ${id}`);
      }
      const pocket = findPocketAt(position, previous.get(id));
      if (pocket) {
        this.pocketBall(id, pocket);
      } else if (isOutsideTable(position)) {
        this.pocketBall(id);
        this.shotEvents.ballsOffTable.push(id);
      }
    }
    return { collisions };
  }

  private pocketBall(id: number, pocket?: PocketId): void {
    const body = this.bodies.get(id)!;
    body.setLinvel({ x: 0, y: 0 }, false);
    body.setEnabled(false);
    this.pocketed.set(id, pocket ? { pocket } : {});
    if (pocket) this.shotEvents.pocketed.push({ ballId: id, pocket });
  }

  getBallStates(): BallState[] {
    return [...this.bodies.entries()].map(([id, body]) => {
      const position = body.translation();
      const velocity = body.linvel();
      const pocketed = this.pocketed.get(id);
      return {
        id,
        position: { x: position.x, y: position.y },
        velocity: { x: velocity.x, y: velocity.y },
        pocketed: pocketed !== undefined,
        ...(pocketed?.pocket ? { pocket: pocketed.pocket } : {})
      };
    }).sort((left, right) => left.id - right.id);
  }

  loadBalls(balls: BallState[]): void {
    this.pocketed.clear();
    for (const ball of balls) {
      const body = this.bodies.get(ball.id);
      if (!body) continue;
      body.setEnabled(true);
      body.setTranslation(ball.position, true);
      body.setLinvel(ball.velocity, true);
      if (ball.pocketed) {
        this.pocketed.set(ball.id, ball.pocket ? { pocket: ball.pocket } : {});
        body.setLinvel({ x: 0, y: 0 }, false);
        body.setEnabled(false);
      }
    }
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  setCueVelocity(velocity: Vec2): void {
    const cue = this.bodies.get(0)!;
    cue.setEnabled(true);
    this.pocketed.delete(0);
    cue.setLinvel(velocity, true);
  }

  setCuePosition(position: Vec2): void {
    const cue = this.bodies.get(0)!;
    cue.setEnabled(true);
    this.pocketed.delete(0);
    cue.setTranslation(position, true);
    cue.setLinvel({ x: 0, y: 0 }, true);
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  stopAll(): void {
    for (const body of this.bodies.values()) body.setLinvel({ x: 0, y: 0 }, false);
  }

  maximumSpeed(): number {
    let maximum = 0;
    for (const [id, body] of this.bodies) {
      if (this.pocketed.has(id)) continue;
      const velocity = body.linvel();
      maximum = Math.max(maximum, Math.hypot(velocity.x, velocity.y));
    }
    return maximum;
  }

  close(): void {
    this.eventQueue.free();
    this.world.free();
  }
}
