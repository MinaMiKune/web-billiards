import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { PROTOCOL_VERSION } from "@billiards/domain";
import type {
  MatchResult,
  Player,
  PlayerIndex,
  SessionCommand,
  SessionEvent
} from "@billiards/domain";
import {
  makeServerMessage,
  type ClientMessage,
  type ServerMessage
} from "@billiards/protocol";
import { ClientError } from "./errors";
import { HostRelay } from "./HostRelay";
import type { LeaderboardResultStore } from "./LeaderboardStore";
import { parseMatchResult, plainDisplayNameSchema, resultFromState } from "./ResultSchema";
import { RtcSignaling } from "./RtcSignaling";
import type { AuthoritativeSessionLike, SessionFactory } from "./Session";
import { RECONNECT_WINDOW_MS, SNAPSHOT_INTERVAL_MS } from "./config";

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 6;

export interface ClientConnection {
  readonly connectionId: string;
  playerId: string;
  send(message: ServerMessage): void;
}

interface Seat {
  player: Player;
  reconnectToken: string;
  socket: ClientConnection | null;
  disconnectedAt?: number;
  disconnectTimer?: NodeJS.Timeout;
  rematch: boolean;
  lastCommandId?: string;
}

interface ConnectionContext {
  roomCode?: string;
  seatIndex?: PlayerIndex;
  preJoinToken: string;
}

interface Room {
  code: string;
  mode: "ws" | "p2p";
  seats: [Seat | null, Seat | null];
  createdAt: number;
  matchId?: string;
  startedAt?: number;
  session?: AuthoritativeSessionLike;
  starting?: Promise<void>;
  loop?: NodeJS.Timeout;
  generation: number;
  gameOver: boolean;
  lastResult?: MatchResult;
  autoPaused: boolean;
  pauseRequest?: { fromId: string; toId: string };
}

export interface RoomManagerOptions {
  maxRooms: number;
  leaderboard: LeaderboardResultStore;
  sessionFactory: SessionFactory;
  reconnectWindowMs?: number;
  snapshotIntervalMs?: number;
  now?: () => number;
}

export class RoomManager {
  readonly serverId = randomUUID();
  private readonly rooms = new Map<string, Room>();
  private readonly contexts = new WeakMap<ClientConnection, ConnectionContext>();
  private readonly reconnectWindowMs: number;
  private readonly snapshotIntervalMs: number;
  private readonly now: () => number;
  private readonly signaling = new RtcSignaling();
  private readonly relay = new HostRelay();

  constructor(private readonly options: RoomManagerOptions) {
    this.reconnectWindowMs = options.reconnectWindowMs ?? RECONNECT_WINDOW_MS;
    this.snapshotIntervalMs = options.snapshotIntervalMs ?? SNAPSHOT_INTERVAL_MS;
    this.now = options.now ?? Date.now;
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  register(client: ClientConnection): void {
    // Send welcome with create/join instead: the web client sends reconnect immediately
    // after opening a socket and must not have its saved token overwritten first.
    this.contexts.set(client, { preJoinToken: this.token() });
  }

  async handleMessage(client: ClientConnection, message: ClientMessage): Promise<void> {
    switch (message.type) {
      case "createRoom":
        await this.createRoom(client, message.payload.name, message.payload.mode);
        return;
      case "joinRoom":
        await this.joinRoom(client, message.payload.roomCode, message.payload.name, message.payload.reconnectToken);
        return;
      case "getLeaderboard":
        client.send(makeServerMessage("leaderboard", { results: this.options.leaderboard.list(100) }));
        return;
      case "pong":
        client.send(makeServerMessage("pong", {}));
        return;
      default:
        break;
    }

    const located = this.locate(client);
    if (!located) throw new ClientError("Join a room before sending this message");
    const { room, seat, seatIndex } = located;
    if (seat.socket !== client) throw new ClientError("This connection has been replaced by a reconnect");
    this.validateEnvelope(client, room, message);

    switch (message.type) {
      case "ready":
        this.broadcastStatus(room, "ready");
        return;
      case "shoot":
      case "placeCueBall":
      case "breakOption":
        this.dispatchCommand(room, seat, message);
        return;
      case "pauseRequest":
        this.pauseRequest(room, seat);
        return;
      case "pauseResponse":
        this.pauseResponse(room, seat, message.payload.accept);
        return;
      case "resumeRequest":
        this.resume(room, seat);
        return;
      case "resign":
        this.resign(room, seat);
        return;
      case "rematch":
        await this.rematch(room, seat);
        return;
      case "leave":
        this.leave(client);
        return;
      case "rtcOffer":
      case "rtcAnswer":
      case "rtcCandidate": {
        this.requireP2p(room);
        const target = this.target(room, seat, message.payload.targetId);
        this.signaling.forward(seat.player.id, target, message, this.messageExtra(room));
        return;
      }
      case "relay": {
        this.requireP2p(room);
        const target = this.target(room, seat, message.payload.targetId);
        this.relay.forward(seat.player.id, target, message.payload.payload, this.messageExtra(room));
        return;
      }
      case "submitP2pResult":
        await this.submitP2pResult(room, seatIndex, message.payload.result);
        return;
      default:
        throw new ClientError("Unsupported room message");
    }
  }

  disconnect(client: ClientConnection): void {
    const located = this.locate(client);
    this.contexts.delete(client);
    if (!located || located.seat.socket !== client) return;
    const { room, seat } = located;
    seat.socket = null;
    seat.player.connected = false;
    seat.disconnectedAt = this.now();
    seat.disconnectTimer = setTimeout(() => this.expireSeat(room, seat), this.reconnectWindowMs);
    seat.disconnectTimer.unref();

    if (room.mode === "ws" && room.session && !room.gameOver && room.session.state.phase !== "paused") {
      try {
        room.session.pause();
        room.autoPaused = true;
        this.broadcastSnapshot(room);
      } catch (error) {
        this.sessionFailure(room, error);
      }
    }
    this.broadcastStatus(room, "playerDisconnected");
    if (!room.seats.some((candidate) => candidate?.socket)) this.stopLoop(room);
  }

  leave(client: ClientConnection): void {
    const located = this.locate(client);
    const context = this.contexts.get(client);
    if (context) {
      context.roomCode = undefined;
      context.seatIndex = undefined;
      context.preJoinToken = this.token();
    }
    if (!located || located.seat.socket !== client) return;
    const { room, seat, seatIndex } = located;
    const opponent = this.opponent(room, seatIndex);

    if (!room.gameOver && room.startedAt && opponent) {
      if (room.mode === "ws" && room.session) {
        try {
          const events = room.session.resign(seat.player.id);
          this.handleEvents(room, events || []);
          if (!room.gameOver && room.session.state.phase === "gameOver") {
            this.finishGame(room, resultFromState(room.session.state, "resign", opponent.player.id, this.now()));
          }
        } catch (error) {
          this.sessionFailure(room, error);
        }
      } else if (room.mode === "p2p" && opponent.socket) {
        this.forwardP2pControl(room, seat, opponent, "leave", {}, "hostLeft");
        room.gameOver = true;
      }
    }

    this.clearDisconnect(seat);
    seat.socket = null;
    seat.player.connected = false;
    room.seats[seatIndex] = null;
    if (!room.seats.some(Boolean)) {
      this.destroyRoom(room);
      return;
    }
    room.generation += 1;
    room.gameOver = true;
    this.stopLoop(room);
    this.broadcastStatus(room, "playerLeft");
  }

  close(): void {
    for (const room of [...this.rooms.values()]) this.destroyRoom(room);
  }

  private async createRoom(client: ClientConnection, rawName: string, mode: "ws" | "p2p"): Promise<void> {
    if (this.locate(client)) throw new ClientError("Leave the current room first");
    if (this.rooms.size >= this.options.maxRooms) throw new ClientError("Server room limit reached");
    const context = this.contexts.get(client);
    if (!context) throw new ClientError("Connection is not registered");
    const name = plainDisplayNameSchema.parse(rawName);

    let code = "";
    for (let attempt = 0; attempt < 100; attempt += 1) {
      code = Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join("");
      if (!this.rooms.has(code)) break;
    }
    if (this.rooms.has(code)) throw new ClientError("Unable to allocate a room code");

    const seat = this.newSeat(client, name, context.preJoinToken);
    const room: Room = {
      code,
      mode,
      seats: [seat, null],
      createdAt: this.now(),
      generation: 0,
      gameOver: false,
      autoPaused: false
    };
    this.rooms.set(code, room);
    context.roomCode = code;
    context.seatIndex = 0;
    client.send(makeServerMessage("welcome", { playerId: seat.player.id, reconnectToken: seat.reconnectToken, serverId: this.serverId }, { roomId: code, senderId: seat.player.id }));
    client.send(makeServerMessage("roomCreated", { roomCode: code, playerId: seat.player.id, mode }, { roomId: code, senderId: seat.player.id }));
    this.broadcastStatus(room, "waitingForOpponent");
  }

  private async joinRoom(client: ClientConnection, rawCode: string, rawName: string, reconnectToken?: string): Promise<void> {
    if (this.locate(client)) throw new ClientError("Leave the current room first");
    const context = this.contexts.get(client);
    if (!context) throw new ClientError("Connection is not registered");
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) throw new ClientError("Room not found");

    if (reconnectToken !== undefined) {
      const seatIndex = room.seats.findIndex((seat) => seat?.reconnectToken === reconnectToken) as PlayerIndex;
      const seat = room.seats[seatIndex];
      if (!seat) throw new ClientError("Reconnect token is invalid or expired");
      if (seat.socket) throw new ClientError("Player is still connected");
      if (seat.disconnectedAt !== undefined && this.now() - seat.disconnectedAt > this.reconnectWindowMs) {
        this.expireSeat(room, seat);
        throw new ClientError("Reconnect window expired");
      }
      this.clearDisconnect(seat);
      seat.socket = client;
      seat.player.connected = true;
      seat.disconnectedAt = undefined;
      client.playerId = seat.player.id;
      context.roomCode = code;
      context.seatIndex = seatIndex;
      client.send(makeServerMessage("joined", { roomCode: code, playerId: seat.player.id, mode: room.mode }, this.messageExtra(room, seat.player.id)));
      // Repeat welcome so a reconnecting client learns its stable player id and active token.
      client.send(makeServerMessage("welcome", { playerId: seat.player.id, reconnectToken: seat.reconnectToken, serverId: this.serverId }, this.messageExtra(room, seat.player.id)));
      this.broadcastStatus(room, "playerReconnected");
      if (room.session) this.sendSnapshot(client, room);
      if (room.autoPaused && this.allConnected(room) && room.session && !room.gameOver) {
        room.session.resume();
        room.autoPaused = false;
        this.broadcastSnapshot(room);
      }
      if (room.session && !room.gameOver && !room.loop && this.allConnected(room)) {
        this.startLoop(room, room.generation);
      }
      return;
    }

    const name = plainDisplayNameSchema.parse(rawName);
    const seatIndex = room.seats.findIndex((seat) => seat === null) as PlayerIndex;
    if (seatIndex < 0) throw new ClientError("Room is full");
    const seat = this.newSeat(client, name, context.preJoinToken);
    room.seats[seatIndex] = seat;
    context.roomCode = code;
    context.seatIndex = seatIndex;
    client.send(makeServerMessage("welcome", { playerId: seat.player.id, reconnectToken: seat.reconnectToken, serverId: this.serverId }, { roomId: code, senderId: seat.player.id }));
    client.send(makeServerMessage("joined", { roomCode: code, playerId: seat.player.id, mode: room.mode }, { roomId: code, senderId: seat.player.id }));
    this.broadcastStatus(room, "playerJoined");
    if (room.seats.every(Boolean)) {
      const starting = this.startMatch(room);
      const startingGeneration = room.generation;
      await starting;
      // A leave/new-join race may have superseded an in-flight session creation.
      if (room.mode === "ws" && !room.session && startingGeneration !== room.generation &&
          this.rooms.has(room.code) && room.seats.every(Boolean)) {
        await this.startMatch(room);
      }
    }
  }

  private newSeat(client: ClientConnection, name: string, reconnectToken: string): Seat {
    return {
      player: { id: client.playerId, name, isAI: false, connected: true },
      reconnectToken,
      socket: client,
      rematch: false
    };
  }

  private startMatch(room: Room): Promise<void> {
    if (room.starting) return room.starting;
    const operation = this.initializeMatch(room).catch((error: unknown) => {
      room.gameOver = true;
      this.broadcast(room, makeServerMessage("error", { reason: `Unable to start match: ${error instanceof Error ? error.message : String(error)}` }, this.messageExtra(room)));
    });
    room.starting = operation;
    void operation.then(() => {
      if (room.starting === operation) room.starting = undefined;
    });
    return operation;
  }

  private async initializeMatch(room: Room): Promise<void> {
    const first = room.seats[0];
    const second = room.seats[1];
    if (!first || !second) return;
    this.stopLoop(room);
    room.session?.close();
    room.session = undefined;
    const generation = ++room.generation;
    room.matchId = randomUUID();
    room.startedAt = this.now();
    room.gameOver = false;
    room.lastResult = undefined;
    room.autoPaused = false;
    room.pauseRequest = undefined;
    first.rematch = false;
    second.rematch = false;

    if (room.mode === "p2p") {
      // Node deliberately has no P2P authority: the browser host owns this same matchId.
      this.broadcastStatus(room, "matchStarted");
      return;
    }

    const session = await this.options.sessionFactory({
      matchId: room.matchId,
      mode: "lan-ws",
      players: [first.player, second.player],
      now: room.startedAt
    });
    if (!this.rooms.has(room.code) || room.generation !== generation || room.matchId !== session.state.matchId) {
      session.close();
      return;
    }
    room.session = session;
    this.broadcastSnapshot(room);
    this.broadcastStatus(room, "matchStarted");
    this.startLoop(room, generation);
  }

  private startLoop(room: Room, generation: number): void {
    let previous = this.now();
    room.loop = setInterval(() => {
      const session = room.session;
      if (!session || room.generation !== generation || room.gameOver) return;
      const current = this.now();
      const delta = Math.min(0.25, Math.max(0, (current - previous) / 1000));
      previous = current;
      try {
        this.handleEvents(room, session.advance(delta));
        if (!room.gameOver) this.broadcastSnapshot(room);
      } catch (error) {
        this.sessionFailure(room, error);
      }
    }, this.snapshotIntervalMs);
    room.loop.unref();
  }

  private stopLoop(room: Room): void {
    if (room.loop) clearInterval(room.loop);
    room.loop = undefined;
  }

  private handleEvents(room: Room, events: SessionEvent[]): void {
    for (const event of events) {
      const extra = this.messageExtra(room);
      switch (event.type) {
        case "shotStarted":
          this.broadcast(room, makeServerMessage("shotStarted", { state: event.state }, extra));
          break;
        case "shotSettled":
          this.broadcast(room, makeServerMessage("shotSettled", { state: event.state }, extra));
          break;
        case "collision":
          this.broadcast(room, makeServerMessage("collision", { impulse: event.impulse }, extra));
          break;
        case "stateChanged":
          this.broadcastSnapshot(room);
          break;
        case "gameOver":
          this.finishGame(room, event.result);
          break;
      }
    }
  }

  private finishGame(room: Room, input: unknown): void {
    const result = parseMatchResult(input);
    if (result.matchId !== room.matchId) throw new Error("Session returned a result for the wrong match");
    if (room.lastResult?.matchId === result.matchId) return;
    room.gameOver = true;
    room.lastResult = result;
    room.autoPaused = false;
    room.pauseRequest = undefined;
    this.stopLoop(room);
    this.broadcast(room, makeServerMessage("gameOver", { result }, this.messageExtra(room)));
    void this.options.leaderboard.append(result).catch((error: unknown) => {
      console.error("Failed to persist match result", error);
      this.broadcast(room, makeServerMessage("error", { reason: "Match ended but the leaderboard could not be saved" }, this.messageExtra(room)));
    });
  }

  private sessionFailure(room: Room, error: unknown): void {
    console.error(`Authoritative session failed in room ${room.code}`, error);
    if (room.gameOver) return;
    const session = room.session;
    this.stopLoop(room);
    if (session) {
      try {
        this.finishGame(room, resultFromState(session.state, "error", undefined, this.now()));
      } catch (resultError) {
        console.error("Unable to create error result", resultError);
        room.gameOver = true;
      }
      session.close();
    } else {
      room.gameOver = true;
    }
    this.broadcast(room, makeServerMessage("error", { reason: "The authoritative session stopped unexpectedly" }, this.messageExtra(room)));
  }

  private dispatchCommand(
    room: Room,
    seat: Seat,
    message: Extract<ClientMessage, { type: "shoot" | "placeCueBall" | "breakOption" }>
  ): void {
    if (room.mode !== "ws") throw new ClientError("P2P commands must use the DataChannel or relay", message.commandId);
    const session = room.session;
    if (!session || room.gameOver) throw new ClientError("Match is not accepting commands", message.commandId);
    if (message.commandId && seat.lastCommandId === message.commandId) return;
    if (message.expectedRevision !== undefined && message.expectedRevision !== session.state.revision) {
      seat.socket?.send(makeServerMessage("commandRejected", { reason: "Stale state revision", commandId: message.commandId }, this.messageExtra(room)));
      return;
    }

    let command: SessionCommand;
    switch (message.type) {
      case "shoot":
        command = { type: "shoot", ...message.payload };
        break;
      case "placeCueBall":
        command = { type: "placeCueBall", position: message.payload.position };
        break;
      case "breakOption":
        command = { type: "breakOption", option: message.payload.option };
        break;
    }

    try {
      const result = session.dispatch(seat.player.id, command);
      if (!result.accepted) {
        seat.socket?.send(makeServerMessage("commandRejected", {
          reason: result.reason || "Command rejected",
          commandId: message.commandId
        }, this.messageExtra(room)));
        return;
      }
      seat.lastCommandId = message.commandId;
      this.broadcastSnapshot(room);
    } catch (error) {
      seat.socket?.send(makeServerMessage("commandRejected", {
        reason: error instanceof Error ? error.message : "Command rejected",
        commandId: message.commandId
      }, this.messageExtra(room)));
    }
  }

  private pauseRequest(room: Room, seat: Seat): void {
    if (!room.startedAt || room.gameOver) throw new ClientError("No active match");
    if (room.pauseRequest) throw new ClientError("A pause request is already pending");
    const opponent = room.seats.find((candidate) => candidate && candidate !== seat);
    if (!opponent?.socket) throw new ClientError("Opponent is not connected");
    room.pauseRequest = { fromId: seat.player.id, toId: opponent.player.id };
    opponent.socket.send(makeServerMessage("pauseRequested", {
      fromId: seat.player.id,
      fromName: seat.player.name
    }, this.messageExtra(room, seat.player.id)));
  }

  private pauseResponse(room: Room, seat: Seat, accept: boolean): void {
    const pending = room.pauseRequest;
    if (!pending || pending.toId !== seat.player.id) throw new ClientError("No pause request awaits your response");
    const requester = room.seats.find((candidate) => candidate?.player.id === pending.fromId);
    room.pauseRequest = undefined;
    if (room.mode === "p2p") {
      if (requester?.socket) {
        this.forwardP2pControl(room, seat, requester, "pauseResponse", { accept }, accept ? "pauseAccepted" : "pauseDeclined");
      }
      return;
    }
    if (accept && room.session && !room.gameOver) {
      room.session.pause();
      room.autoPaused = false;
      this.broadcastSnapshot(room);
      this.broadcastStatus(room, "paused");
    } else {
      this.broadcastStatus(room, "pauseDeclined");
    }
  }

  private resume(room: Room, seat: Seat): void {
    if (!room.startedAt || room.gameOver) throw new ClientError("No active match");
    if (room.mode === "p2p") {
      const opponent = room.seats.find((candidate) => candidate && candidate !== seat);
      if (!opponent?.socket) throw new ClientError("Opponent is not connected");
      this.forwardP2pControl(room, seat, opponent, "resumeRequest", {}, "resumed");
      return;
    }
    if (!room.session || room.session.state.phase !== "paused") throw new ClientError("Match is not paused");
    if (!this.allConnected(room)) throw new ClientError("Both players must be connected to resume");
    room.session.resume();
    room.autoPaused = false;
    room.pauseRequest = undefined;
    this.broadcastSnapshot(room);
    this.broadcastStatus(room, "resumed");
  }

  private resign(room: Room, seat: Seat): void {
    if (!room.startedAt || room.gameOver) throw new ClientError("No active match");
    if (room.mode === "p2p") {
      const opponent = room.seats.find((candidate) => candidate && candidate !== seat);
      if (!opponent?.socket) throw new ClientError("Opponent is not connected");
      this.forwardP2pControl(room, seat, opponent, "resign", {}, "hostResigned");
      return;
    }
    if (!room.session) throw new ClientError("Match is not active");
    const events = room.session.resign(seat.player.id);
    this.handleEvents(room, events || []);
    if (!room.gameOver && room.session.state.phase === "gameOver") {
      const opponent = room.seats.find((candidate) => candidate && candidate !== seat);
      this.finishGame(room, resultFromState(room.session.state, "resign", opponent?.player.id, this.now()));
    }
  }

  private async rematch(room: Room, seat: Seat): Promise<void> {
    if (room.mode === "ws" && !room.gameOver && room.session?.state.phase !== "gameOver") {
      throw new ClientError("Rematch is available after game over");
    }
    seat.rematch = true;
    this.broadcastStatus(room, "rematchRequested");
    if (room.seats.every((candidate) => candidate?.rematch) && this.allConnected(room)) {
      await this.startMatch(room);
    }
  }

  private async submitP2pResult(room: Room, seatIndex: PlayerIndex, input: unknown): Promise<void> {
    this.requireP2p(room);
    if (seatIndex !== 0) throw new ClientError("Only the P2P host may submit a match result");
    let result: MatchResult;
    try {
      result = parseMatchResult(input);
    } catch {
      throw new ClientError("Invalid match result");
    }
    const host = room.seats[0];
    const guest = room.seats[1];
    if (!host || !guest || !room.matchId) throw new ClientError("Match is not active");
    if (result.matchId !== room.matchId || result.mode !== "lan-p2p" || (result.transport && result.transport !== "p2p")) {
      throw new ClientError("Result does not belong to this P2P match");
    }
    if (result.players[0].id !== host.player.id || result.players[1].id !== guest.player.id ||
        result.players[0].name !== host.player.name || result.players[1].name !== guest.player.name) {
      throw new ClientError("Result players do not match the room");
    }

    // Trust boundary: a P2P host can report fabricated rule outcomes. Zod only proves shape,
    // ownership and finiteness; it cannot prove physics. Never accept results from the guest.
    await this.options.leaderboard.append(result);
    if (room.matchId !== result.matchId) return;
    room.gameOver = true;
    room.lastResult = result;
    this.broadcast(room, makeServerMessage("gameOver", { result }, this.messageExtra(room)));
    host.socket?.send(makeServerMessage("leaderboard", { results: this.options.leaderboard.list(100) }, this.messageExtra(room)));
  }

  private expireSeat(room: Room, seat: Seat): void {
    if (seat.socket || !room.seats.includes(seat)) return;
    const seatIndex = room.seats.indexOf(seat) as PlayerIndex;
    const opponent = this.opponent(room, seatIndex);
    if (!room.gameOver && room.startedAt && opponent) {
      if (room.mode === "ws" && room.session) {
        try {
          const events = room.session.resign(seat.player.id, "disconnect");
          this.handleEvents(room, events || []);
          if (!room.gameOver) {
            this.finishGame(room, resultFromState(room.session.state, "disconnect", opponent.player.id, this.now()));
          }
          room.session.close();
          room.session = undefined;
        } catch (error) {
          this.sessionFailure(room, error);
        }
      } else if (room.mode === "p2p" && opponent.socket) {
        this.forwardP2pControl(room, seat, opponent, "leave", {}, "hostDisconnected");
        room.gameOver = true;
      }
    }
    this.clearDisconnect(seat);
    room.seats[seatIndex] = null;
    if (!room.seats.some(Boolean)) {
      this.destroyRoom(room);
      return;
    }
    room.generation += 1;
    room.gameOver = true;
    this.stopLoop(room);
    this.broadcastStatus(room, "disconnectWindowExpired");
  }

  private locate(client: ClientConnection): { room: Room; seat: Seat; seatIndex: PlayerIndex } | undefined {
    const context = this.contexts.get(client);
    if (!context?.roomCode || context.seatIndex === undefined) return undefined;
    const room = this.rooms.get(context.roomCode);
    const seat = room?.seats[context.seatIndex];
    if (!room || !seat) return undefined;
    return { room, seat, seatIndex: context.seatIndex };
  }

  private validateEnvelope(client: ClientConnection, room: Room, message: ClientMessage): void {
    if (message.senderId !== undefined && message.senderId !== client.playerId) throw new ClientError("senderId does not match the connection");
    if (message.roomId !== undefined && message.roomId !== room.code) throw new ClientError("Message is for a different room");
    if (message.matchId !== undefined && message.matchId !== room.matchId) throw new ClientError("Message is for a different match");
  }

  private target(room: Room, sender: Seat, targetId: string): ClientConnection {
    const target = room.seats.find((seat) => seat?.player.id === targetId);
    if (!target || target === sender || !target.socket || !target.player.connected) {
      throw new ClientError("Target player is not connected in this room");
    }
    return target.socket;
  }

  private forwardP2pControl<T extends ClientMessage["type"]>(
    room: Room,
    sender: Seat,
    target: Seat,
    type: T,
    payload: Extract<ClientMessage, { type: T }>["payload"],
    statusForGuest: string
  ): void {
    if (!target.socket) return;
    if (room.seats[0] === target) {
      const command = {
        protocolVersion: PROTOCOL_VERSION,
        type,
        payload,
        roomId: room.code,
        matchId: room.matchId,
        senderId: sender.player.id
      } as ClientMessage;
      this.relay.forward(sender.player.id, target.socket, command, this.messageExtra(room));
      return;
    }
    target.socket.send(makeServerMessage("playerStatus", {
      players: this.playerList(room),
      message: statusForGuest
    }, this.messageExtra(room, sender.player.id)));
  }

  private requireP2p(room: Room): void {
    if (room.mode !== "p2p") throw new ClientError("This message is only valid in P2P rooms");
  }

  private allConnected(room: Room): boolean {
    return room.seats.every((seat) => seat?.socket && seat.player.connected);
  }

  private opponent(room: Room, index: PlayerIndex): Seat | null {
    return room.seats[index === 0 ? 1 : 0];
  }

  private clearDisconnect(seat: Seat): void {
    if (seat.disconnectTimer) clearTimeout(seat.disconnectTimer);
    seat.disconnectTimer = undefined;
  }

  private messageExtra(room: Room, senderId?: string): { roomId: string; matchId?: string; senderId?: string } {
    return { roomId: room.code, matchId: room.matchId, senderId };
  }

  private sendSnapshot(client: ClientConnection, room: Room): void {
    if (!room.session) return;
    client.send(makeServerMessage("state", {
      snapshot: room.session.getSnapshot(),
      roomCode: room.code,
      transport: room.mode
    }, this.messageExtra(room)));
  }

  private broadcastSnapshot(room: Room): void {
    if (!room.session) return;
    this.broadcast(room, makeServerMessage("state", {
      snapshot: room.session.getSnapshot(),
      roomCode: room.code,
      transport: room.mode
    }, this.messageExtra(room)));
  }

  private playerList(room: Room): Player[] {
    return room.seats.filter((seat): seat is Seat => Boolean(seat)).map((seat) => ({ ...seat.player }));
  }

  private broadcastStatus(room: Room, message: string): void {
    this.broadcast(room, makeServerMessage("playerStatus", { players: this.playerList(room), message }, this.messageExtra(room)));
  }

  private broadcast(room: Room, message: ServerMessage): void {
    for (const seat of room.seats) seat?.socket?.send(message);
  }

  private destroyRoom(room: Room): void {
    this.stopLoop(room);
    room.generation += 1;
    for (const seat of room.seats) {
      if (!seat) continue;
      this.clearDisconnect(seat);
      if (seat.socket) this.contexts.delete(seat.socket);
      seat.socket = null;
      seat.player.connected = false;
    }
    try {
      room.session?.close();
    } catch (error) {
      console.error(`Failed to close session in room ${room.code}`, error);
    }
    room.session = undefined;
    this.rooms.delete(room.code);
  }

  private token(): string {
    return randomBytes(24).toString("base64url");
  }
}
