export type Vec2 = { x: number; y: number };
export type PlayerIndex = 0 | 1;
export type PlayerId = string;
export type Difficulty = "easy" | "medium" | "hard";
export type MatchMode = "solo" | "local" | "lan-ws" | "lan-p2p";
export type BallGroup = "solids" | "stripes";
export type PocketId = "topLeft" | "topMiddle" | "topRight" | "bottomLeft" | "bottomMiddle" | "bottomRight";
export type GamePhase = "aiming" | "ballInHand" | "shooting" | "breakOption" | "paused" | "gameOver" | "error";
export type BallInHand = "none" | "kitchen" | "full";

export interface BallState {
  id: number;
  position: Vec2;
  velocity: Vec2;
  pocketed: boolean;
  pocket?: PocketId;
}

export interface Player {
  id: PlayerId;
  name: string;
  isAI: boolean;
  difficulty?: Difficulty;
  connected: boolean;
}

export interface PocketedBall {
  ballId: number;
  pocket: PocketId;
}

export interface ShotEvents {
  firstContactBallId?: number;
  pocketed: PocketedBall[];
  railContacts: number[];
  cueBallRail: boolean;
  ballsOffTable: number[];
  maxImpulse: number;
}

export type FoulReason =
  | "scratch"
  | "noContact"
  | "wrongFirstContact"
  | "noRailAfterContact"
  | "illegalBreak"
  | "ballOffTable";

export type BreakOption = "accept" | "rerackBreaker" | "rerackOpponent" | "spotEight";
export type EndReason = "eightPotted" | "earlyEight" | "eightWrongPocket" | "eightWithFoul" | "resign" | "disconnect" | "error";

export interface MatchState {
  matchId: string;
  rulesVersion: "wpa8-common-v1";
  mode: MatchMode;
  phase: GamePhase;
  previousPhase?: Exclude<GamePhase, "paused">;
  balls: BallState[];
  players: [Player, Player];
  currentPlayerIndex: PlayerIndex;
  groups: [BallGroup | null, BallGroup | null];
  openTable: boolean;
  breakShot: boolean;
  shotNumber: number;
  revision: number;
  winnerId?: PlayerId;
  endReason?: EndReason;
  foul?: FoulReason;
  message: string;
  ballInHand: BallInHand;
  calledPocket?: PocketId;
  pendingBreakOptions?: BreakOption[];
  pendingEightOnBreak?: boolean;
  createdAt: number;
  startedAt: number;
  endedAt?: number;
  stats: {
    fouls: [number, number];
    turns: [number, number];
    pocketed: [number, number];
  };
}

export interface GameSnapshot {
  version: 1;
  state: MatchState;
  physicsTick: number;
  rngState: number;
}

export interface ShotContext {
  shooterId: PlayerId;
  playerIndex: PlayerIndex;
  isBreak: boolean;
  wasOpenTable: boolean;
  groupsAtStart: [BallGroup | null, BallGroup | null];
  wasOnEight: boolean;
  ballInHand: BallInHand;
  calledPocket?: PocketId;
}

export type SessionCommand =
  | { type: "shoot"; angle: number; power: number; calledPocket?: PocketId }
  | { type: "placeCueBall"; position: Vec2 }
  | { type: "breakOption"; option: BreakOption };

export interface CommandResult {
  accepted: boolean;
  reason?: string;
}

export type SessionEvent =
  | { type: "shotStarted"; state: MatchState }
  | { type: "shotSettled"; state: MatchState; events: ShotEvents }
  | { type: "collision"; impulse: number; ballIds: [number, number] }
  | { type: "stateChanged"; state: MatchState }
  | { type: "gameOver"; result: MatchResult };

export interface MatchResult {
  schemaVersion: 1;
  matchId: string;
  rulesVersion: "wpa8-common-v1";
  mode: MatchMode;
  transport?: "local" | "ws" | "p2p";
  startedAt: number;
  endedAt: number;
  players: [
    { id: string; name: string; difficulty?: Difficulty },
    { id: string; name: string; difficulty?: Difficulty }
  ];
  winnerId?: string;
  endReason: EndReason;
  fouls: [number, number];
  turns: [number, number];
  pocketed: [number, number];
  durationMs: number;
}

export const otherIndex = (index: PlayerIndex): PlayerIndex => (index === 0 ? 1 : 0);
export const groupForBall = (ballId: number): BallGroup | null => {
  if (ballId >= 1 && ballId <= 7) return "solids";
  if (ballId >= 9 && ballId <= 15) return "stripes";
  return null;
};
export const remainingInGroup = (balls: BallState[], group: BallGroup): number =>
  balls.filter((ball) => !ball.pocketed && groupForBall(ball.id) === group).length;
