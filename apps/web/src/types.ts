import type { Difficulty, MatchMode, Player } from "@billiards/domain";

export type LocalMode = Extract<MatchMode, "solo" | "local">;
export type OnlineMode = Extract<MatchMode, "lan-ws" | "lan-p2p">;
export type NetworkAction = "create" | "join";
export type PanelName = "rules" | "tutorial" | "leaderboard" | "pause" | "settings" | null;

export interface LocalGameOptions {
  mode: LocalMode;
  playerName: string;
  opponentName: string;
  difficulty: Difficulty;
}

export interface OnlineGameOptions {
  mode: OnlineMode;
  action: NetworkAction;
  playerName: string;
  serverUrl: string;
  roomCode: string;
}

export interface LobbyInfo {
  mode: OnlineMode;
  roomCode: string;
  players: Player[];
  playerId: string;
  status: string;
  usingRelay: boolean;
}

export const emptyPlayers: [Player, Player] = [
  { id: "player-one", name: "玩家一", isAI: false, connected: true },
  { id: "player-two", name: "玩家二", isAI: false, connected: true }
];
