import type { MatchResult } from "@billiards/domain";

const DB_NAME = "obsidian-billiards";
const STORE_NAME = "match-results";
const STORAGE_KEY = "billiards:match-results:v1";
const memory = new Map<string, MatchResult>();

export interface LeaderboardRow {
  key: string;
  name: string;
  matches: number;
  wins: number;
  pocketed: number;
  fouls: number;
  turns: number;
  durationMs: number;
}

export function aggregateResults(results: MatchResult[]): LeaderboardRow[] {
  const rows = new Map<string, LeaderboardRow>();
  for (const result of results) {
    result.players.forEach((player, index) => {
      const key = player.id || player.name;
      const row = rows.get(key) ?? { key, name: player.name, matches: 0, wins: 0, pocketed: 0, fouls: 0, turns: 0, durationMs: 0 };
      row.name = player.name;
      row.matches += 1;
      row.wins += result.winnerId === player.id ? 1 : 0;
      row.pocketed += result.pocketed[index] ?? 0;
      row.fouls += result.fouls[index] ?? 0;
      row.turns += result.turns[index] ?? 0;
      row.durationMs += result.durationMs;
      rows.set(key, row);
    });
  }
  return [...rows.values()].sort((a, b) => b.wins - a.wins || b.pocketed - a.pocketed || a.fouls - b.fouls);
}

export class LocalLeaderboard {
  private database: Promise<IDBDatabase> | null = null;

  async save(result: MatchResult): Promise<void> {
    if (!result.matchId) return;
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).put(result);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("保存比赛失败"));
        transaction.onabort = () => reject(transaction.error ?? new Error("保存比赛被中止"));
      });
      memory.set(result.matchId, result);
      return;
    } catch {
      this.database = null;
    }

    try {
      const current = this.readLocalStorage();
      current.set(result.matchId, result);
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...current.values()]));
      memory.set(result.matchId, result);
      return;
    } catch {
      memory.set(result.matchId, result);
    }
  }

  async list(): Promise<MatchResult[]> {
    try {
      const db = await this.open();
      const results = await new Promise<MatchResult[]>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve(request.result as MatchResult[]);
        request.onerror = () => reject(request.error ?? new Error("读取比赛失败"));
      });
      for (const result of results) memory.set(result.matchId, result);
      return this.sorted(results);
    } catch {
      this.database = null;
    }

    try {
      const stored = this.readLocalStorage();
      for (const [id, result] of stored) memory.set(id, result);
    } catch {
      // 最后使用当前会话的内存记录。
    }
    return this.sorted([...memory.values()]);
  }

  private open(): Promise<IDBDatabase> {
    if (this.database) return this.database;
    this.database = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("浏览器不支持 IndexedDB"));
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME, { keyPath: "matchId" });
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error ?? new Error("无法打开本地比赛数据库"));
      request.onblocked = () => reject(new Error("本地比赛数据库被其他页面占用"));
    });
    return this.database;
  }

  private readLocalStorage(): Map<string, MatchResult> {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    const values = Array.isArray(parsed) ? parsed.filter((item): item is MatchResult => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Partial<MatchResult>;
      return typeof candidate.matchId === "string" && Array.isArray(candidate.players);
    }) : [];
    return new Map(values.map((result) => [result.matchId, result]));
  }

  private sorted(results: MatchResult[]): MatchResult[] {
    const unique = new Map(results.map((result) => [result.matchId, result]));
    return [...unique.values()].sort((a, b) => b.endedAt - a.endedAt);
  }
}

export const localLeaderboard = new LocalLeaderboard();
