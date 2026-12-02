import {
  FIXED_DT,
  POCKETS,
  seedFromString,
  type CommandResult,
  type GameSnapshot,
  type MatchMode,
  type MatchState,
  type Player,
  type SessionCommand,
  type SessionEvent,
  type ShotContext
} from "@billiards/domain";
import { BilliardsPhysics } from "@billiards/physics";
import {
  applyBreakOption,
  cloneMatchState,
  createInitialMatchState,
  createMatchResult,
  isOnEight,
  resignMatch,
  settleShot
} from "@billiards/rules";

export interface AuthoritativeSessionOptions {
  matchId?: string;
  mode: MatchMode;
  players: [Player, Player];
  seed?: number;
  now?: number;
}

const modes: MatchMode[] = ["solo", "local", "lan-ws", "lan-p2p"];

export class AuthoritativeSession {
  private matchState: MatchState;
  private readonly physics: BilliardsPhysics;
  private accumulator = 0;
  private rngState: number;
  private currentTime: number;
  private shotContext?: ShotContext;
  private pendingEvents: SessionEvent[] = [];
  private closed = false;

  private constructor(state: MatchState, physics: BilliardsPhysics, seed: number, now: number) {
    this.matchState = state;
    this.physics = physics;
    this.rngState = seed >>> 0;
    this.currentTime = now;
  }

  static async create(options: AuthoritativeSessionOptions): Promise<AuthoritativeSession> {
    if (!options || !modes.includes(options.mode)) throw new Error("Invalid match mode");
    if (!Array.isArray(options.players) || options.players.length !== 2) throw new Error("Two players are required");
    if (options.players.some((player) => !player.id || !player.name)) throw new Error("Invalid player");
    if (options.players[0].id === options.players[1].id) throw new Error("Player ids must be unique");
    const now = options.now ?? Date.now();
    if (!Number.isFinite(now)) throw new Error("Invalid timestamp");
    if (options.seed !== undefined && !Number.isFinite(options.seed)) throw new Error("Invalid seed");
    const matchId = options.matchId ?? `match-${now.toString(36)}`;
    const seed = options.seed ?? seedFromString(matchId);
    const state = createInitialMatchState({ ...options, matchId, now, seed });
    const physics = await BilliardsPhysics.create({ balls: state.balls });
    return new AuthoritativeSession(state, physics, seed, now);
  }

  get state(): MatchState {
    return cloneMatchState(this.matchState);
  }

  getSnapshot(): GameSnapshot {
    const state = this.state;
    // 击球过程中规则状态刻意保留开球前球位（ShotContext 已冻结），
    // 但渲染器需要看到运动中的球，因此快照暴露实时物理位置。
    if (state.phase === "shooting" && !this.closed) {
      state.balls = this.physics.balls;
    }
    return {
      version: 1,
      state,
      physicsTick: this.physics.physicsTick,
      rngState: this.rngState
    };
  }

  dispatch(playerId: string, command: SessionCommand): CommandResult {
    if (this.closed) return { accepted: false, reason: "Session is closed" };
    if (!command || typeof command !== "object") return { accepted: false, reason: "Invalid command" };
    const playerIndex = this.matchState.players.findIndex((player) => player.id === playerId);
    if (playerIndex < 0) return { accepted: false, reason: "Unknown player" };
    if (this.matchState.phase === "gameOver") return { accepted: false, reason: "Match is over" };
    if (this.matchState.phase === "paused") return { accepted: false, reason: "Match is paused" };
    if (this.matchState.players[this.matchState.currentPlayerIndex].id !== playerId) {
      return { accepted: false, reason: "Not the current player" };
    }

    switch (command.type) {
      case "shoot":
        return this.shoot(playerId, command);
      case "placeCueBall":
        return this.placeCueBall(command.position);
      case "breakOption":
        return this.chooseBreakOption(command.option);
      default:
        return { accepted: false, reason: "Unknown command" };
    }
  }

  private shoot(playerId: string, command: Extract<SessionCommand, { type: "shoot" }>): CommandResult {
    if (this.matchState.phase !== "aiming") return { accepted: false, reason: "Cue ball must be placed before shooting" };
    if (this.physics.isShooting || this.shotContext) return { accepted: false, reason: "A shot is already running" };
    if (!Number.isFinite(command.angle) || !Number.isFinite(command.power) || command.power < 0 || command.power > 1) {
      return { accepted: false, reason: "Angle must be finite and power must be between 0 and 1" };
    }
    if (command.calledPocket !== undefined && !Object.hasOwn(POCKETS, command.calledPocket)) {
      return { accepted: false, reason: "Invalid called pocket" };
    }
    const playerIndex = this.matchState.currentPlayerIndex;
    if (isOnEight(this.matchState, playerIndex) && !command.calledPocket) {
      return { accepted: false, reason: "A called pocket is required on the 8 ball" };
    }

    const context: ShotContext = {
      shooterId: playerId,
      playerIndex,
      isBreak: this.matchState.breakShot,
      wasOpenTable: this.matchState.openTable,
      groupsAtStart: [...this.matchState.groups],
      wasOnEight: isOnEight(this.matchState, playerIndex),
      ballInHand: "none",
      ...(command.calledPocket ? { calledPocket: command.calledPocket } : {})
    };
    try {
      this.physics.shoot(command.angle, command.power);
    } catch (error) {
      return { accepted: false, reason: error instanceof Error ? error.message : "Shot rejected" };
    }
    this.shotContext = context;
    this.matchState.phase = "shooting";
    this.matchState.calledPocket = command.calledPocket;
    delete this.matchState.foul;
    this.matchState.message = "击球进行中";
    this.matchState.revision += 1;
    this.pendingEvents.push({ type: "shotStarted", state: this.state });
    return { accepted: true };
  }

  private placeCueBall(position: { x: number; y: number }): CommandResult {
    if (this.matchState.phase !== "ballInHand") return { accepted: false, reason: "Ball in hand is not available" };
    const restriction = this.matchState.ballInHand;
    if ((restriction !== "kitchen" && restriction !== "full") || !position ||
        !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      return { accepted: false, reason: "Invalid cue ball position" };
    }
    if (!this.physics.isValidCuePlacement(position, restriction)) {
      return { accepted: false, reason: "Cue ball overlaps a ball, pocket, cushion, or kitchen restriction" };
    }
    this.physics.placeCueBall(position, restriction);
    this.matchState.balls = this.physics.balls;
    this.matchState.phase = "aiming";
    this.matchState.ballInHand = "none";
    this.matchState.message = "母球已放置，可以击球";
    this.matchState.revision += 1;
    this.pendingEvents.push({ type: "stateChanged", state: this.state });
    return { accepted: true };
  }

  private chooseBreakOption(option: Extract<SessionCommand, { type: "breakOption" }>["option"]): CommandResult {
    if (this.matchState.phase !== "breakOption" || !this.matchState.pendingBreakOptions?.includes(option)) {
      return { accepted: false, reason: "Break option is not available" };
    }
    const next = applyBreakOption(this.matchState, option, this.nextSeed());
    this.matchState = next;
    this.physics.loadBalls(next.balls);
    this.pendingEvents.push({ type: "stateChanged", state: this.state });
    return { accepted: true };
  }

  advance(deltaSeconds: number): SessionEvent[] {
    this.assertOpen();
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new Error("Advance time must be finite and non-negative");
    const output = this.takePendingEvents();
    this.currentTime += deltaSeconds * 1000;
    if (this.matchState.phase !== "shooting") {
      this.accumulator = 0;
      return output;
    }
    if (!this.shotContext) throw new Error("Shooting phase has no shot context");
    this.accumulator += deltaSeconds;

    try {
      while (this.accumulator + Number.EPSILON >= FIXED_DT && this.matchState.phase === "shooting") {
        this.accumulator -= FIXED_DT;
        if (this.accumulator < 0 && this.accumulator > -1e-12) this.accumulator = 0;
        const step = this.physics.step();
        for (const collision of step.collisions) {
          output.push({ type: "collision", impulse: collision.impulse, ballIds: collision.ballIds });
        }
        if (!step.settled) continue;

        const context = this.shotContext!;
        const postShot = this.state;
        postShot.balls = this.physics.balls;
        this.matchState = settleShot(postShot, context, step.events, this.currentTime);
        this.shotContext = undefined;
        this.accumulator = 0;
        this.physics.loadBalls(this.matchState.balls);
        output.push({ type: "shotSettled", state: this.state, events: step.events });
        if (this.matchState.phase === "gameOver") {
          output.push({ type: "gameOver", result: createMatchResult(this.matchState) });
        }
      }
    } catch (error) {
      this.shotContext = undefined;
      this.accumulator = 0;
      this.matchState.phase = "gameOver";
      this.matchState.endReason = "error";
      this.matchState.endedAt = this.currentTime;
      this.matchState.ballInHand = "none";
      this.matchState.message = error instanceof Error ? error.message : "Physics error";
      this.matchState.revision += 1;
      output.push({ type: "stateChanged", state: this.state });
      output.push({ type: "gameOver", result: createMatchResult(this.matchState) });
    }
    return output;
  }

  resign(playerId: string, reason: "resign" | "disconnect" = "resign"): SessionEvent[] {
    this.assertOpen();
    if (this.matchState.phase === "gameOver") throw new Error("Match is already over");
    if (!this.matchState.players.some((player) => player.id === playerId)) throw new Error("Unknown player");
    const output = this.takePendingEvents();
    this.matchState = resignMatch(this.matchState, playerId, reason, this.currentTime);
    this.shotContext = undefined;
    this.accumulator = 0;
    this.physics.loadBalls(this.matchState.balls);
    output.push({ type: "stateChanged", state: this.state });
    output.push({ type: "gameOver", result: createMatchResult(this.matchState) });
    return output;
  }

  pause(): void {
    this.assertOpen();
    if (this.matchState.phase === "paused" || this.matchState.phase === "gameOver") return;
    this.matchState.previousPhase = this.matchState.phase;
    this.matchState.phase = "paused";
    this.matchState.revision += 1;
    this.pendingEvents.push({ type: "stateChanged", state: this.state });
  }

  resume(): void {
    this.assertOpen();
    if (this.matchState.phase !== "paused") return;
    this.matchState.phase = this.matchState.previousPhase ?? "aiming";
    delete this.matchState.previousPhase;
    this.matchState.revision += 1;
    this.pendingEvents.push({ type: "stateChanged", state: this.state });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pendingEvents = [];
    this.physics.close();
  }

  private nextSeed(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState;
  }

  private takePendingEvents(): SessionEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Session is closed");
  }
}
