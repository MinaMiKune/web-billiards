import type { BallState, ShotEvents } from "@billiards/domain";

export interface PhysicsSnapshot {
  version: 1;
  tick: number;
  balls: BallState[];
  shotActive: boolean;
  shotTicks: number;
  stableTicks: number;
  timedOut: boolean;
  events: ShotEvents;
}

export function cloneBallStates(balls: BallState[]): BallState[] {
  return balls.map((ball) => ({
    ...ball,
    position: { ...ball.position },
    velocity: { ...ball.velocity }
  }));
}

export function emptyShotEvents(): ShotEvents {
  return {
    pocketed: [],
    railContacts: [],
    cueBallRail: false,
    ballsOffTable: [],
    maxImpulse: 0
  };
}

export function cloneShotEvents(events: ShotEvents): ShotEvents {
  return {
    ...(events.firstContactBallId !== undefined ? { firstContactBallId: events.firstContactBallId } : {}),
    pocketed: events.pocketed.map((ball) => ({ ...ball })),
    railContacts: [...events.railContacts],
    cueBallRail: events.cueBallRail,
    ballsOffTable: [...events.ballsOffTable],
    maxImpulse: events.maxImpulse
  };
}
