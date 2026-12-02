import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CommandResult,
  GameSnapshot,
  MatchResult,
  MatchState,
  Player,
  SessionCommand,
  SessionEvent
} from "@billiards/domain";
import type { ClientMessage, ServerMessage } from "@billiards/protocol";
import { ClientError } from "../src/errors";
import type { LeaderboardResultStore } from "../src/LeaderboardStore";
import { parseMatchResult, resultFromState } from "../src/ResultSchema";
import { RoomManager, type ClientConnection } from "../src/RoomManager";
import type { AuthoritativeSessionLike, SessionFactory } from "../src/Session";

class FakeClient implements ClientConnection {
  readonly connectionId = randomUUID();
  playerId = randomUUID();
  messages: ServerMessage[] = [];

  send(message: ServerMessage): void {
    this.messages.push(structuredClone(message));
  }

  ofType<T extends ServerMessage["type"]>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.messages.filter((message) => message.type === type) as Extract<ServerMessage, { type: T }>[];
  }

  last<T extends ServerMessage["type"]>(type: T): Extract<ServerMessage, { type: T }> {
    const messages = this.ofType(type);
    if (!messages.length) throw new Error(`No ${type} message`);
    return messages[messages.length - 1];
  }
}

class MemoryLeaderboard implements LeaderboardResultStore {
  results: MatchResult[] = [];

  list(limit = 100): MatchResult[] {
    return structuredClone(this.results.slice(0, limit));
  }

  async append(input: unknown): Promise<boolean> {
    const result = parseMatchResult(input);
    if (this.results.some((existing) => existing.matchId === result.matchId)) return false;
    this.results.unshift(result);
    return true;
  }

  async flush(): Promise<void> {}
}

class FakeSession implements AuthoritativeSessionLike {
  state: MatchState;
  private pending: SessionEvent[] = [];
  closed = false;

  constructor(matchId: string, players: [Player, Player], now: number) {
    this.state = {
      matchId,
      rulesVersion: "wpa8-common-v1",
      mode: "lan-ws",
      phase: "aiming",
      balls: [],
      players: structuredClone(players),
      currentPlayerIndex: 0,
      groups: [null, null],
      openTable: true,
      breakShot: true,
      shotNumber: 0,
      revision: 0,
      message: "ready",
      ballInHand: "none",
      createdAt: now,
      startedAt: now,
      stats: { fouls: [0, 0], turns: [0, 0], pocketed: [0, 0] }
    };
  }

  getSnapshot(): GameSnapshot {
    return { version: 1, state: structuredClone(this.state), physicsTick: 0, rngState: 1 };
  }

  dispatch(playerId: string, command: SessionCommand): CommandResult {
    if (this.state.players[this.state.currentPlayerIndex].id !== playerId) return { accepted: false, reason: "Not the current player" };
    if (command.type !== "shoot") return { accepted: true };
    if (this.state.phase !== "aiming") return { accepted: false, reason: "Not aiming" };
    this.state.phase = "shooting";
    this.state.revision += 1;
    this.pending.push({ type: "shotStarted", state: structuredClone(this.state) });
    return { accepted: true };
  }

  advance(_delta: number): SessionEvent[] {
    const events = this.pending.splice(0);
    if (this.state.phase === "shooting") {
      this.state.phase = "aiming";
      this.state.currentPlayerIndex = 1;
      this.state.revision += 1;
      events.push({ type: "shotSettled", state: structuredClone(this.state), events: {
        pocketed: [], railContacts: [], cueBallRail: false, ballsOffTable: [], maxImpulse: 0
      } });
    }
    return events;
  }

  resign(playerId: string, reason: "resign" | "disconnect" = "resign"): SessionEvent[] {
    const winner = this.state.players.find((player) => player.id !== playerId);
    this.state.phase = "gameOver";
    this.state.winnerId = winner?.id;
    this.state.endReason = reason;
    this.state.endedAt = Date.now();
    const result = resultFromState(this.state, reason, winner?.id, this.state.endedAt);
    return [{ type: "gameOver", result }];
  }

  pause(): void {
    this.state.previousPhase = this.state.phase === "paused" ? "aiming" : this.state.phase;
    this.state.phase = "paused";
  }

  resume(): void {
    this.state.phase = this.state.previousPhase || "aiming";
    delete this.state.previousPhase;
  }

  close(): void {
    this.closed = true;
  }
}

function message<T extends ClientMessage["type"]>(
  type: T,
  payload: Extract<ClientMessage, { type: T }>["payload"]
): ClientMessage {
  return { protocolVersion: 1, type, payload } as ClientMessage;
}

function setup(mode: "ws" | "p2p" = "ws", reconnectWindowMs = 30_000) {
  const leaderboard = new MemoryLeaderboard();
  const sessions: FakeSession[] = [];
  const sessionFactory: SessionFactory = async ({ matchId, players, now }) => {
    if (mode === "p2p") throw new Error("P2P must not create a server session");
    const session = new FakeSession(matchId, players, now ?? Date.now());
    sessions.push(session);
    return session;
  };
  const rooms = new RoomManager({ maxRooms: 10, leaderboard, sessionFactory, reconnectWindowMs });
  const host = new FakeClient();
  const guest = new FakeClient();
  rooms.register(host);
  rooms.register(guest);
  return { rooms, leaderboard, sessions, host, guest, mode };
}

async function createAndJoin(context: ReturnType<typeof setup>): Promise<string> {
  await context.rooms.handleMessage(context.host, message("createRoom", { name: "Host", mode: context.mode }));
  const code = context.host.last("roomCreated").payload.roomCode;
  await context.rooms.handleMessage(context.guest, message("joinRoom", { roomCode: code, name: "Guest" }));
  return code;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.useRealTimers();
});

describe("RoomManager WS authority", () => {
  it("starts when two players arrive, validates turns and emits 20 Hz snapshots/events", async () => {
    vi.useFakeTimers();
    const context = setup("ws");
    cleanups.push(() => context.rooms.close());
    await createAndJoin(context);
    expect(context.sessions).toHaveLength(1);
    expect(context.host.last("playerStatus").payload.players.map((player) => player.name)).toEqual(["Host", "Guest"]);

    await context.rooms.handleMessage(context.guest, message("shoot", { angle: 0, power: 0.5 }));
    expect(context.guest.last("commandRejected").payload.reason).toBe("Not the current player");
    await context.rooms.handleMessage(context.host, message("shoot", { angle: 0, power: 0.5 }));
    const statesBefore = context.host.ofType("state").length;
    await vi.advanceTimersByTimeAsync(50);
    expect(context.host.ofType("shotStarted")).toHaveLength(1);
    expect(context.host.ofType("shotSettled")).toHaveLength(1);
    expect(context.host.ofType("state").length).toBeGreaterThan(statesBefore);
  });

  it("keeps the player identity on reconnect and expires disconnected seats after 30 seconds", async () => {
    vi.useFakeTimers();
    const context = setup("ws");
    cleanups.push(() => context.rooms.close());
    const code = await createAndJoin(context);
    const originalId = context.host.last("roomCreated").payload.playerId;
    const token = context.host.last("welcome").payload.reconnectToken;

    context.rooms.disconnect(context.host);
    const replacement = new FakeClient();
    context.rooms.register(replacement);
    await context.rooms.handleMessage(replacement, message("joinRoom", { roomCode: code, name: "Host", reconnectToken: token }));
    expect(replacement.last("joined").payload.playerId).toBe(originalId);
    expect(context.sessions).toHaveLength(1);

    context.rooms.disconnect(replacement);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(context.guest.last("gameOver").payload.result.endReason).toBe("disconnect");
    expect(context.leaderboard.results[0]?.endReason).toBe("disconnect");
  });

  it("supports negotiated pause, resume, resign and a fresh rematch", async () => {
    const context = setup("ws");
    cleanups.push(() => context.rooms.close());
    await createAndJoin(context);
    await context.rooms.handleMessage(context.host, message("pauseRequest", {}));
    expect(context.guest.last("pauseRequested").payload.fromName).toBe("Host");
    await context.rooms.handleMessage(context.guest, message("pauseResponse", { accept: true }));
    expect(context.sessions[0].state.phase).toBe("paused");
    await context.rooms.handleMessage(context.host, message("resumeRequest", {}));
    expect(context.sessions[0].state.phase).toBe("aiming");
    await context.rooms.handleMessage(context.host, message("resign", {}));
    const firstMatch = context.guest.last("gameOver").payload.result.matchId;
    await context.rooms.handleMessage(context.host, message("rematch", {}));
    await context.rooms.handleMessage(context.guest, message("rematch", {}));
    expect(context.sessions).toHaveLength(2);
    expect(context.sessions[1].state.matchId).not.toBe(firstMatch);
  });
});

describe("RoomManager P2P", () => {
  it("routes only same-room RTC/relay traffic and accepts only the host result", async () => {
    const context = setup("p2p");
    cleanups.push(() => context.rooms.close());
    const code = await createAndJoin(context);
    expect(context.sessions).toHaveLength(0);
    const hostId = context.host.last("roomCreated").payload.playerId;
    const guestId = context.guest.last("joined").payload.playerId;

    await context.rooms.handleMessage(context.host, message("rtcOffer", {
      targetId: guestId,
      description: { type: "offer", sdp: "offline-test" }
    }));
    expect(context.guest.last("rtcOffer").payload.fromId).toBe(hostId);
    await context.rooms.handleMessage(context.guest, message("relay", { targetId: hostId, payload: { type: "shoot", angle: 1 } }));
    expect(context.host.last("relay").payload.fromId).toBe(guestId);

    const matchId = context.host.last("playerStatus").matchId!;
    const result: MatchResult = {
      schemaVersion: 1,
      matchId,
      rulesVersion: "wpa8-common-v1",
      mode: "lan-p2p",
      transport: "p2p",
      startedAt: 1_000,
      endedAt: 2_000,
      players: [{ id: hostId, name: "Host" }, { id: guestId, name: "Guest" }],
      winnerId: hostId,
      endReason: "eightPotted",
      fouls: [0, 0],
      turns: [1, 0],
      pocketed: [8, 7],
      durationMs: 1_000
    };
    await expect(context.rooms.handleMessage(context.guest, message("submitP2pResult", { result }))).rejects.toBeInstanceOf(ClientError);
    await context.rooms.handleMessage(context.host, message("submitP2pResult", { result }));
    await context.rooms.handleMessage(context.host, message("submitP2pResult", { result }));
    expect(context.leaderboard.results).toHaveLength(1);
    expect(context.guest.last("gameOver").payload.result.matchId).toBe(matchId);
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
  });
});
