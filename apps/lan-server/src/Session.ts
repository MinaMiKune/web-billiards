import type {
  CommandResult,
  GameSnapshot,
  MatchMode,
  MatchState,
  Player,
  SessionCommand,
  SessionEvent
} from "@billiards/domain";

export interface AuthoritativeSessionLike {
  readonly state: MatchState;
  getSnapshot(): GameSnapshot;
  dispatch(playerId: string, command: SessionCommand): CommandResult;
  advance(delta: number): SessionEvent[];
  resign(playerId: string, reason?: "resign" | "disconnect"): SessionEvent[] | void;
  pause(): void;
  resume(): void;
  close(): void;
}

export interface SessionCreateOptions {
  matchId: string;
  mode: MatchMode;
  players: [Player, Player];
  seed?: number;
  now?: number;
}

export type SessionFactory = (options: SessionCreateOptions) => Promise<AuthoritativeSessionLike>;
