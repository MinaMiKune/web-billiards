import { AuthoritativeSession } from "@billiards/session";
import { FIXED_DT, type GameSnapshot, type PocketId, type SessionEvent } from "@billiards/domain";
import type { AuthorityInit, AuthorityRequest, AuthorityResponse } from "./authorityProtocol";

interface AiResponse {
  requestId: number;
  shot?: { angle: number; power: number; calledPocket?: PocketId; cueBallPosition?: { x: number; y: number } };
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<AuthorityRequest>) => void) | null;
  postMessage: (message: AuthorityResponse) => void;
  close: () => void;
};

let session: AuthoritativeSession | null = null;
let config: AuthorityInit | null = null;
let accumulator = 0;
let previousTime = performance.now();
let lastSnapshotAt = 0;
let generation = 0;
let hidden = false;
let aiPending = false;
let aiSequence = 0;
let aiKey = "";
let lastAiErrorAt = 0;

// ---- Lazy AI Worker management ----
let aiWorkerInstance: Worker | null = null;
let aiWorkerFailedAt = 0;
let aiRetryTimer: ReturnType<typeof setTimeout> | null = null;
const AI_WORKER_RETRY_COOLDOWN_MS = 5000;

function post(message: AuthorityResponse): void {
  workerScope.postMessage(message);
}

function snapshot(): GameSnapshot | null {
  return session?.getSnapshot() ?? null;
}

function publish(events: SessionEvent[] = [], force = true): void {
  const current = snapshot();
  if (!current) return;
  const now = performance.now();
  if (!force && events.length === 0 && now - lastSnapshotAt < 1000 / 30) return;
  lastSnapshotAt = now;
  post({ type: "update", snapshot: current, events });
  scheduleAi(current);
}

function resetClock(): void {
  accumulator = 0;
  previousTime = performance.now();
}

function clearAiRetry(): void {
  if (aiRetryTimer !== null) {
    clearTimeout(aiRetryTimer);
    aiRetryTimer = null;
  }
}

function handleAiMessage({ data }: MessageEvent<AiResponse>): void {
  if (!session || !aiPending) return;
  aiPending = false;
  if (data.error || !data.shot) {
    const now = Date.now();
    if (now - lastAiErrorAt > 4000) {
      post({ type: "error", message: `AI 击球失败：${data.error ?? "未知原因"}` });
      lastAiErrorAt = now;
    }
    aiKey = "";
    return;
  }
  const state = session.state;
  const player = state.players[state.currentPlayerIndex];
  if (!player?.isAI || (state.phase !== "aiming" && state.phase !== "ballInHand")) return;
  if (data.shot.cueBallPosition && state.phase === "ballInHand") {
    const placed = session.dispatch(player.id, { type: "placeCueBall", position: data.shot.cueBallPosition });
    if (!placed.accepted) {
      publish();
      return;
    }
  }
  const result = session.dispatch(player.id, {
    type: "shoot",
    angle: data.shot.angle,
    power: data.shot.power,
    calledPocket: data.shot.calledPocket
  });
  if (!result.accepted) post({ type: "error", message: result.reason ?? "AI 击球被规则拒绝" });
  resetClock();
  publish();
}

function handleAiError(event: ErrorEvent): void {
  aiPending = false;
  aiKey = "";
  const now = Date.now();
  if (now - lastAiErrorAt > 4000) {
    post({ type: "error", message: event.message || "AI 线程运行失败" });
    lastAiErrorAt = now;
  }
}

/**
 * Lazily create (or return) the nested AI Worker.
 * Returns null when creation fails or is in cooldown — callers must treat
 * this as a non-fatal condition so the authority session keeps running.
 */
function getAiWorker(): Worker | null {
  if (aiWorkerInstance) return aiWorkerInstance;
  const now = Date.now();
  if (aiWorkerFailedAt > 0 && now - aiWorkerFailedAt < AI_WORKER_RETRY_COOLDOWN_MS) return null;
  try {
    const worker = new Worker(new URL("./ai.worker.ts", import.meta.url), { type: "module", name: "billiards-ai" });
    worker.onmessage = handleAiMessage;
    worker.onerror = handleAiError;
    aiWorkerInstance = worker;
    aiWorkerFailedAt = 0;
    return worker;
  } catch (error) {
    aiWorkerFailedAt = now;
    const detail = error instanceof Error ? error.message : "未知原因";
    post({ type: "error", message: `AI 线程启动失败：${detail}，AI 对手暂时不可用，稍后自动重试` });
    return null;
  }
}

function terminateAiWorker(): void {
  if (aiWorkerInstance) {
    aiWorkerInstance.terminate();
    aiWorkerInstance = null;
  }
  aiWorkerFailedAt = 0;
}

async function initialize(nextConfig: AuthorityInit): Promise<void> {
  generation += 1;
  const ownGeneration = generation;
  aiPending = false;
  aiKey = "";
  clearAiRetry();
  aiWorkerFailedAt = 0;
  session?.close();
  session = null;
  config = nextConfig;
  try {
    const created = await AuthoritativeSession.create({
      matchId: nextConfig.matchId,
      mode: nextConfig.mode,
      players: nextConfig.players,
      seed: nextConfig.seed,
      now: nextConfig.now
    });
    if (ownGeneration !== generation) {
      created.close();
      return;
    }
    session = created;
    resetClock();
  } catch (error) {
    // Post once here; do NOT re-throw to avoid a second report from the
    // outer onmessage catch block.
    post({ type: "error", message: error instanceof Error ? `无法创建对局：${error.message}` : "无法创建对局", fatal: true });
  }
}

function scheduleAi(current: GameSnapshot): void {
  const state = current.state;
  const player = state.players[state.currentPlayerIndex];
  if (!session || hidden || aiPending || state.phase === "paused" || state.phase === "shooting" || state.phase === "gameOver" || state.phase === "error") return;
  if (!player?.isAI) return;
  if (state.phase === "breakOption" && state.pendingBreakOptions?.length) {
    const key = `break:${state.matchId}:${state.shotNumber}:${state.revision}`;
    if (aiKey === key) return;
    aiKey = key;
    aiPending = true;
    const ownGeneration = generation;
    const playerId = player.id;
    const options = [...state.pendingBreakOptions];
    setTimeout(() => {
      if (!session || ownGeneration !== generation || session.state.phase !== "breakOption" || session.state.players[session.state.currentPlayerIndex].id !== playerId) {
        aiPending = false;
        return;
      }
      const option = options.includes("accept") ? "accept" : options[0];
      const result = session.dispatch(playerId, { type: "breakOption", option });
      aiPending = false;
      if (!result.accepted) {
        aiKey = "";
        post({ type: "error", message: result.reason ?? "AI 无法处理开球选择" });
      }
      resetClock();
      publish();
    }, 450);
    return;
  }
  if (state.phase !== "aiming" && state.phase !== "ballInHand") return;
  const key = `${state.matchId}:${state.shotNumber}:${state.revision}`;
  if (aiKey === key) return;

  // Lazily create the AI Worker only when an AI decision is actually needed.
  const worker = getAiWorker();
  if (!worker) {
    // Non-fatal: schedule a retry instead of failing the authority session.
    if (aiRetryTimer === null) {
      aiRetryTimer = setTimeout(() => {
        aiRetryTimer = null;
        const retrySnapshot = snapshot();
        if (retrySnapshot) scheduleAi(retrySnapshot);
      }, AI_WORKER_RETRY_COOLDOWN_MS);
    }
    return;
  }

  aiKey = key;
  aiPending = true;
  aiSequence += 1;
  worker.postMessage({
    requestId: aiSequence,
    state,
    difficulty: player.difficulty ?? "medium",
    seed: (current.rngState ^ state.shotNumber ^ state.revision) >>> 0
  });
}

const timer = setInterval(() => {
  if (!session) return;
  const now = performance.now();
  const elapsed = Math.min(0.1, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (hidden || session.state.phase !== "shooting") {
    accumulator = 0;
    return;
  }

  accumulator += elapsed;
  const events: SessionEvent[] = [];
  let steps = 0;
  while (accumulator >= FIXED_DT && steps < 12 && session?.state.phase === "shooting") {
    events.push(...session.advance(FIXED_DT));
    accumulator -= FIXED_DT;
    steps += 1;
  }
  if (steps === 12) accumulator = 0;
  if (events.length > 0 || now - lastSnapshotAt >= 1000 / 30) publish(events, events.length > 0);
}, 1000 / 120);

workerScope.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case "init": {
        await initialize(data.config);
        const current = snapshot();
        if (current) {
          post({ type: "ready", requestId: data.requestId, snapshot: current });
          scheduleAi(current);
        }
        break;
      }
      case "command": {
        if (!session) {
          post({ type: "commandResult", requestId: data.requestId, result: { accepted: false, reason: "对局尚未准备好" } });
          break;
        }
        const result = session.dispatch(data.playerId, data.command);
        post({ type: "commandResult", requestId: data.requestId, result });
        if (result.accepted) resetClock();
        publish();
        break;
      }
      case "pause": {
        if (session && session.state.phase !== "gameOver" && session.state.phase !== "paused") {
          session.pause();
          publish();
        }
        break;
      }
      case "resume": {
        if (session?.state.phase === "paused") {
          hidden = false;
          session.resume();
          resetClock();
          publish();
        }
        break;
      }
      case "resign": {
        if (session && session.state.phase !== "gameOver") {
          const events = session.resign(data.playerId, data.reason);
          publish(events);
        }
        break;
      }
      case "rematch": {
        if (!config) {
          post({ type: "commandResult", requestId: data.requestId, result: { accepted: false, reason: "没有可重赛的对局" } });
          break;
        }
        await initialize({
          ...config,
          matchId: undefined,
          seed: (config.seed ?? Date.now()) + 1,
          now: Date.now()
        });
        if (!session) {
          post({ type: "commandResult", requestId: data.requestId, result: { accepted: false, reason: "无法创建对局" } });
          break;
        }
        post({ type: "commandResult", requestId: data.requestId, result: { accepted: true } });
        publish();
        break;
      }
      case "setHidden": {
        hidden = data.hidden;
        if (hidden && session && session.state.phase !== "paused" && session.state.phase !== "gameOver") {
          session.pause();
          publish();
        }
        resetClock();
        break;
      }
      case "close": {
        generation += 1;
        session?.close();
        session = null;
        clearInterval(timer);
        clearAiRetry();
        terminateAiWorker();
        post({ type: "closed" });
        workerScope.close();
        break;
      }
    }
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : "权威线程发生未知错误", fatal: true });
  }
};
