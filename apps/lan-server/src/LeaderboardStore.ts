import { open, mkdir, readFile, rename, copyFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import type { MatchResult } from "@billiards/domain";
import { MatchResultSchema, parseMatchResult } from "./ResultSchema";

export interface LeaderboardResultStore {
  list(limit?: number): MatchResult[];
  append(result: unknown): Promise<boolean>;
  flush(): Promise<void>;
}

type LoadResult =
  | { status: "missing" }
  | { status: "valid"; results: MatchResult[] }
  | { status: "invalid"; error: unknown };

async function loadFile(path: string, maxResults: number): Promise<LoadResult> {
  try {
    const parsed = z.array(MatchResultSchema).max(maxResults).parse(JSON.parse(await readFile(path, "utf8")));
    const unique = new Map<string, MatchResult>();
    for (const result of parsed as MatchResult[]) {
      if (!unique.has(result.matchId)) unique.set(result.matchId, result);
    }
    return {
      status: "valid",
      results: [...unique.values()].sort((a, b) => b.endedAt - a.endedAt).slice(0, maxResults)
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" };
    return { status: "invalid", error };
  }
}

export class LeaderboardStore implements LeaderboardResultStore {
  readonly filePath: string;
  private readonly backupPath: string;
  private results: MatchResult[] = [];
  private queue: Promise<void> = Promise.resolve();
  private tempCounter = 0;

  private constructor(dataDir: string, private readonly maxResults: number) {
    this.filePath = resolve(dataDir, "leaderboard.json");
    this.backupPath = `${this.filePath}.bak`;
  }

  static async open(dataDir: string, maxResults = 500): Promise<LeaderboardStore> {
    const store = new LeaderboardStore(dataDir, maxResults);
    const main = await loadFile(store.filePath, maxResults);
    if (main.status === "valid") {
      store.results = main.results;
      return store;
    }

    const backup = await loadFile(store.backupPath, maxResults);
    if (backup.status === "valid") {
      store.results = backup.results;
      // Restore a missing/corrupt main file without replacing the known-good backup.
      await store.writeAtomic(false);
      return store;
    }
    if (main.status === "missing" && backup.status === "missing") return store;
    throw new Error(`Unable to recover leaderboard from ${store.filePath} or ${store.backupPath}`, {
      cause: main.status === "invalid" ? main.error : backup.status === "invalid" ? backup.error : undefined
    });
  }

  list(limit = 100): MatchResult[] {
    const count = Number.isSafeInteger(limit) ? Math.max(0, Math.min(limit as number, this.maxResults)) : 100;
    return structuredClone(this.results.slice(0, count));
  }

  async append(input: unknown): Promise<boolean> {
    const result = parseMatchResult(input);
    return this.enqueue(async () => {
      if (this.results.some((existing) => existing.matchId === result.matchId)) return false;
      const previous = this.results;
      this.results = [...this.results, result].sort((a, b) => b.endedAt - a.endedAt).slice(0, this.maxResults);
      try {
        await this.writeAtomic(true);
        return true;
      } catch (error) {
        this.results = previous;
        throw error;
      }
    });
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  private enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async syncDirectory(path: string): Promise<void> {
    let handle;
    try {
      handle = await open(path, "r");
      await handle.sync();
    } catch {
      // Some Windows filesystems do not support directory fsync; file fsync still applies.
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  private async writeAtomic(backupCurrent: boolean): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const suffix = `${process.pid}.${Date.now()}.${this.tempCounter++}`;
    const temporary = `${this.filePath}.${suffix}.tmp`;
    const backupTemporary = `${this.backupPath}.${suffix}.tmp`;
    let handle;
    try {
      handle = await open(temporary, "wx");
      await handle.writeFile(`${JSON.stringify(this.results, null, 2)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;

      if (backupCurrent) {
        try {
          await copyFile(this.filePath, backupTemporary);
          const backupHandle = await open(backupTemporary, "r+");
          await backupHandle.sync();
          await backupHandle.close();
          await rename(backupTemporary, this.backupPath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }

      await rename(temporary, this.filePath);
      await this.syncDirectory(dirname(this.filePath));
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await Promise.all([
        rm(temporary, { force: true }).catch(() => undefined),
        rm(backupTemporary, { force: true }).catch(() => undefined)
      ]);
      throw error;
    }
  }
}
