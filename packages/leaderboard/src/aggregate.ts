import type { MatchResult } from "@billiards/domain";
import { parseMatchResult } from "./schema";

export interface LeaderboardRow {
  playerId: string;
  name: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  currentStreak: number;
  bestStreak: number;
  lastPlayedAt: number;
}

export function deduplicateMatchResults(results: readonly unknown[]): MatchResult[] {
  const byMatchId = new Map<string, MatchResult>();
  for (const input of results) {
    const result = parseMatchResult(input);
    if (!byMatchId.has(result.matchId)) byMatchId.set(result.matchId, result);
  }
  return [...byMatchId.values()].sort((left, right) => left.endedAt - right.endedAt || left.matchId.localeCompare(right.matchId));
}

export function aggregateLeaderboard(results: readonly unknown[]): LeaderboardRow[] {
  const rows = new Map<string, LeaderboardRow>();
  for (const result of deduplicateMatchResults(results)) {
    for (const player of result.players) {
      const row = rows.get(player.id) ?? {
        playerId: player.id,
        name: player.name,
        games: 0,
        wins: 0,
        losses: 0,
        winRate: 0,
        currentStreak: 0,
        bestStreak: 0,
        lastPlayedAt: 0
      };
      row.name = player.name;
      row.games += 1;
      row.lastPlayedAt = Math.max(row.lastPlayedAt, result.endedAt);
      if (result.winnerId === player.id) {
        row.wins += 1;
        row.currentStreak += 1;
        row.bestStreak = Math.max(row.bestStreak, row.currentStreak);
      } else if (result.winnerId) {
        row.losses += 1;
        row.currentStreak = 0;
      }
      row.winRate = row.games === 0 ? 0 : row.wins / row.games;
      rows.set(row.playerId, row);
    }
  }
  return [...rows.values()].sort((left, right) =>
    right.wins - left.wins || right.winRate - left.winRate ||
    right.lastPlayedAt - left.lastPlayedAt || left.playerId.localeCompare(right.playerId)
  );
}
