import type { CommandResult, GameSnapshot, MatchMode, Player, SessionCommand, SessionEvent } from "@billiards/domain";

export interface AuthorityInit {
  matchId?: string;
  mode: Extract<MatchMode, "solo" | "local" | "lan-p2p">;
  players: [Player, Player];
  seed?: number;
  now?: number;
}

export type AuthorityRequest =
  | { type: "init"; requestId: string; config: AuthorityInit }
  | { type: "command"; requestId: string; playerId: string; command: SessionCommand }
  | { type: "pause"; automatic?: boolean }
  | { type: "resume" }
  | { type: "resign"; playerId: string; reason?: "resign" | "disconnect" }
  | { type: "rematch"; requestId: string }
  | { type: "setHidden"; hidden: boolean }
  | { type: "close" };

export type AuthorityResponse =
  | { type: "ready"; requestId: string; snapshot: GameSnapshot }
  | { type: "update"; snapshot: GameSnapshot; events: SessionEvent[] }
  | { type: "commandResult"; requestId: string; result: CommandResult }
  | { type: "error"; message: string; fatal?: boolean }
  | { type: "closed" };
