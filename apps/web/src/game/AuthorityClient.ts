import type { CommandResult, GameSnapshot, SessionCommand, SessionEvent } from "@billiards/domain";
import type { AuthorityInit, AuthorityRequest, AuthorityResponse } from "./authorityProtocol";

interface AuthorityCallbacks {
  onUpdate: (snapshot: GameSnapshot, events: SessionEvent[]) => void;
  onError: (message: string, fatal: boolean) => void;
}

export class AuthorityClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private pending = new Map<string, { resolve: (value: CommandResult) => void; reject: (reason: Error) => void }>();
  private callbacks: AuthorityCallbacks | null = null;

  /**
   * Create the authoritative session worker and wait for the ready signal.
   * On failure, automatically retries once before giving up.
   * Fatal errors from the first attempt are suppressed so the retry has a
   * chance to succeed without kicking the UI back to the home screen.
   */
  async create(config: AuthorityInit, callbacks: AuthorityCallbacks): Promise<GameSnapshot> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // Suppress fatal onError during creation; non-fatal (e.g. AI worker
      // degradation) still flows through so the user sees the message.
      let creationSettled = false;
      const wrapped: AuthorityCallbacks = {
        onUpdate: callbacks.onUpdate,
        onError: (message, fatal) => {
          if (fatal && !creationSettled) return; // deferred – reported after retry
          callbacks.onError(message, fatal);
        }
      };
      try {
        const result = await this.createOnce(config, wrapped);
        creationSettled = true;
        return result;
      } catch (reason) {
        creationSettled = true;
        lastError = reason instanceof Error ? reason : new Error("无法创建对局");
      }
    }
    // Both attempts failed – report once and propagate.
    callbacks.onError(lastError?.message || "无法创建对局", true);
    throw lastError;
  }

  private async createOnce(config: AuthorityInit, callbacks: AuthorityCallbacks): Promise<GameSnapshot> {
    this.close();
    this.callbacks = callbacks;
    this.worker = new Worker(new URL("./authority.worker.ts", import.meta.url), { type: "module", name: "billiards-authority" });
    const requestId = this.nextId();
    const ready = new Promise<GameSnapshot>((resolve, reject) => {
      if (!this.worker) return reject(new Error("无法创建权威线程"));
      // `settled` only guards the initial promise; it must NOT prevent
      // ongoing message handling (updates, command results, errors).
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("物理引擎启动超时，请刷新重试"));
        }
      }, 20000);
      this.worker.onmessage = ({ data }: MessageEvent<AuthorityResponse>) => {
        if (data.type === "ready" && data.requestId === requestId && !settled) {
          settled = true;
          window.clearTimeout(timeout);
          resolve(data.snapshot);
          callbacks.onUpdate(data.snapshot, []);
          return;
        }
        if (data.type === "error" && data.fatal && !settled) {
          settled = true;
          window.clearTimeout(timeout);
          reject(new Error(data.message));
          return; // do not forward during creation – caller decides
        }
        this.handleMessage(data, callbacks);
      };
      this.worker.onerror = (event) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          reject(new Error(event.message || "权威线程运行失败"));
        }
      };
      this.worker.postMessage({ type: "init", requestId, config } satisfies AuthorityRequest);
    });
    return ready;
  }

  command(playerId: string, command: SessionCommand): Promise<CommandResult> {
    const requestId = this.nextId();
    return new Promise((resolve, reject) => {
      if (!this.worker) return resolve({ accepted: false, reason: "对局尚未开始" });
      this.pending.set(requestId, { resolve, reject });
      this.worker.postMessage({ type: "command", requestId, playerId, command } satisfies AuthorityRequest);
    });
  }

  pause(automatic = false): void {
    this.worker?.postMessage({ type: "pause", automatic } satisfies AuthorityRequest);
  }

  resume(): void {
    this.worker?.postMessage({ type: "resume" } satisfies AuthorityRequest);
  }

  resign(playerId: string, reason: "resign" | "disconnect" = "resign"): void {
    this.worker?.postMessage({ type: "resign", playerId, reason } satisfies AuthorityRequest);
  }

  rematch(): Promise<CommandResult> {
    const requestId = this.nextId();
    return new Promise((resolve, reject) => {
      if (!this.worker) return resolve({ accepted: false, reason: "对局尚未开始" });
      this.pending.set(requestId, { resolve, reject });
      this.worker.postMessage({ type: "rematch", requestId } satisfies AuthorityRequest);
    });
  }

  setHidden(hidden: boolean): void {
    this.worker?.postMessage({ type: "setHidden", hidden } satisfies AuthorityRequest);
  }

  close(): void {
    if (this.worker) {
      this.worker.postMessage({ type: "close" } satisfies AuthorityRequest);
      this.worker.terminate();
    }
    this.worker = null;
    this.callbacks = null;
    for (const pending of this.pending.values()) pending.reject(new Error("对局已关闭"));
    this.pending.clear();
  }

  private handleMessage(data: AuthorityResponse, callbacks: AuthorityCallbacks): void {
    if (data.type === "update") callbacks.onUpdate(data.snapshot, data.events);
    if (data.type === "error") callbacks.onError(data.message, Boolean(data.fatal));
    if (data.type === "commandResult") {
      const pending = this.pending.get(data.requestId);
      this.pending.delete(data.requestId);
      pending?.resolve(data.result);
    }
  }

  private nextId(): string {
    this.sequence += 1;
    return `web-${Date.now().toString(36)}-${this.sequence}`;
  }
}
