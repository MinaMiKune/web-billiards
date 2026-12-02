import type { GameSnapshot, Player } from "@billiards/domain";
import { safeParseClientMessage, type ClientMessage, type ServerMessage } from "@billiards/protocol";
import { normalizeWsUrl, parseServerMessage, WsTransport } from "./WsTransport";
import { RtcTransport } from "./RtcTransport";
import type { OnlineGameOptions } from "../types";

export type LanStatus = "idle" | "connecting" | "waiting" | "connected" | "reconnecting" | "error" | "closed";

export interface LanState {
  status: LanStatus;
  statusText: string;
  mode: "ws" | "p2p" | null;
  roomCode: string;
  matchId: string;
  playerId: string;
  players: Player[];
  snapshot: GameSnapshot | null;
  reconnectToken: string;
  usingRelay: boolean;
  error: string;
}

type ClientType = ClientMessage["type"];
type Payload<T extends ClientType> = Extract<ClientMessage, { type: T }>["payload"];

const statusTranslations: Record<string, string> = {
  waitingForOpponent: "已入座，等待另一位玩家…",
  playerJoined: "双方已入座，正在准备球桌…",
  playerReconnected: "玩家已重新连接",
  playerDisconnected: "对方连接中断，等待重连…",
  playerLeft: "对方已离开房间",
  matchStarted: "双方已入座，对局同步中",
  ready: "准备状态已更新",
  paused: "对局已暂停",
  pauseDeclined: "对方拒绝了暂停请求",
  pauseAccepted: "对方已同意暂停",
  resumed: "对局继续",
  rematchRequested: "已记录重赛请求，等待双方确认…",
  hostLeft: "房主已离开，对局结束",
  hostResigned: "房主已认输",
  hostDisconnected: "房主连接已断开",
  disconnectWindowExpired: "重连窗口已结束"
};

const initialState: LanState = {
  status: "idle",
  statusText: "尚未连接",
  mode: null,
  roomCode: "",
  matchId: "",
  playerId: "",
  players: [],
  snapshot: null,
  reconnectToken: "",
  usingRelay: false,
  error: ""
};

export class LanSessionClient {
  private ws: WsTransport | null = null;
  private rtc: RtcTransport | null = null;
  private options: OnlineGameOptions | null = null;
  private listeners = new Set<(state: LanState) => void>();
  private messageListeners = new Set<(message: ServerMessage) => void>();
  private peerCommandListeners = new Set<(message: ClientMessage, fromId: string) => void>();
  private manuallyClosed = true;
  private reconnectAttempts = 0;
  private reconnectTimer = 0;
  private rtcTarget = "";
  private offeredTarget = "";
  state: LanState = { ...initialState };

  subscribe(listener: (state: LanState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  onMessage(listener: (message: ServerMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onPeerCommand(listener: (message: ClientMessage, fromId: string) => void): () => void {
    this.peerCommandListeners.add(listener);
    return () => this.peerCommandListeners.delete(listener);
  }

  get isAuthorityHost(): boolean {
    return this.state.mode === "p2p" && this.state.players[0]?.id === this.state.playerId;
  }

  async open(options: OnlineGameOptions): Promise<void> {
    this.close();
    this.manuallyClosed = false;
    this.options = { ...options, roomCode: options.roomCode.trim().toUpperCase() };
    this.patch({
      status: "connecting",
      statusText: "正在连接局域网服务…",
      mode: options.mode === "lan-p2p" ? "p2p" : "ws",
      roomCode: this.options.roomCode,
      players: [],
      snapshot: null,
      error: "",
      usingRelay: false
    });
    try {
      await this.connectSocket();
      if (options.action === "create") {
        this.send("createRoom", { name: options.playerName, mode: this.state.mode! });
      } else {
        const reconnectToken = this.readToken(this.options.roomCode) || undefined;
        this.send("joinRoom", { roomCode: this.options.roomCode, name: options.playerName, reconnectToken });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "联机连接失败";
      this.patch({ status: "error", statusText: "连接失败", error: message });
      throw error;
    }
  }

  send<T extends ClientType>(type: T, payload: Payload<T>): boolean {
    return this.ws?.send(type, payload as never, {
      roomId: this.state.roomCode || undefined,
      senderId: this.state.playerId || undefined
    }) ?? false;
  }

  sendPeer(message: ClientMessage): boolean {
    if (!this.rtc || this.state.mode !== "p2p") return false;
    this.rtc.send(message);
    return true;
  }

  broadcast(message: ServerMessage): void {
    if (this.isAuthorityHost) this.rtc?.send(message);
  }

  clearError(): void {
    if (this.state.error) this.patch({ error: "" });
  }

  close(): void {
    this.manuallyClosed = true;
    window.clearTimeout(this.reconnectTimer);
    this.rtc?.close();
    this.rtc = null;
    this.ws?.close();
    this.ws = null;
    this.rtcTarget = "";
    this.offeredTarget = "";
    this.reconnectAttempts = 0;
    this.state = { ...initialState, status: "closed", statusText: "已离开房间" };
    this.emit();
  }

  private async connectSocket(): Promise<void> {
    if (!this.options) return;
    this.rtc?.close();
    this.rtc = null;
    const transport = new WsTransport(normalizeWsUrl(this.options.serverUrl));
    this.ws = transport;
    transport.onMessage = (message) => this.handleMessage(message);
    transport.onProtocolError = (error) => this.patch({ error });
    transport.onClose = (intentional) => {
      if (this.ws !== transport || intentional || this.manuallyClosed) return;
      this.scheduleReconnect();
    };
    await transport.connect();
  }

  private scheduleReconnect(): void {
    if (!this.options?.roomCode || this.reconnectAttempts >= 8) {
      this.patch({ status: "error", statusText: "连接已断开", error: "重连次数已达上限，请返回后重新加入" });
      return;
    }
    this.reconnectAttempts += 1;
    const delay = Math.min(5000, 600 * this.reconnectAttempts);
    this.patch({ status: "reconnecting", statusText: `连接中断，${Math.ceil(delay / 1000)} 秒后重连…`, usingRelay: false });
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => {
      void this.reconnect();
    }, delay);
  }

  private async reconnect(): Promise<void> {
    if (!this.options || this.manuallyClosed) return;
    try {
      await this.connectSocket();
      const token = this.state.reconnectToken || this.readToken(this.state.roomCode) || undefined;
      this.send("joinRoom", { roomCode: this.state.roomCode, name: this.options.playerName, reconnectToken: token });
    } catch {
      this.scheduleReconnect();
    }
  }

  private handleMessage(message: ServerMessage): void {
    if (message.matchId && message.matchId !== this.state.matchId) this.patch({ matchId: message.matchId });
    switch (message.type) {
      case "welcome": {
        const reconnectToken = message.payload.reconnectToken;
        this.patch({ playerId: message.payload.playerId, reconnectToken });
        if (this.state.roomCode) this.saveToken(this.state.roomCode, reconnectToken);
        break;
      }
      case "roomCreated":
      case "joined": {
        this.reconnectAttempts = 0;
        this.patch({
          roomCode: message.payload.roomCode,
          playerId: message.payload.playerId,
          mode: message.payload.mode,
          status: "waiting",
          statusText: "已入座，等待另一位玩家…",
          error: ""
        });
        if (this.state.reconnectToken) this.saveToken(message.payload.roomCode, this.state.reconnectToken);
        break;
      }
      case "playerStatus": {
        const players = message.payload.players;
        this.patch({
          players,
          status: players.length >= 2 && players.every((player) => player.connected) ? "connected" : "waiting",
          statusText: (message.payload.message && statusTranslations[message.payload.message]) || message.payload.message || (players.length >= 2 ? "双方已入座" : "等待另一位玩家…")
        });
        this.ensureRtc();
        break;
      }
      case "state": {
        this.patch({ snapshot: message.payload.snapshot, status: "connected", statusText: message.payload.transport === "p2p" ? "P2P 对局同步中" : "权威服务对局同步中" });
        break;
      }
      case "error": {
        this.patch({ error: message.payload.reason });
        break;
      }
      case "rtcOffer":
      case "rtcAnswer":
      case "rtcCandidate": {
        this.ensureRtc();
        void this.rtc?.handleSignal(message);
        return;
      }
      case "relay": {
        this.rtc?.handleRelay(message.payload.payload);
        return;
      }
    }
    for (const listener of this.messageListeners) listener(message);
  }

  private ensureRtc(): void {
    if (this.state.mode !== "p2p" || !this.ws || !this.state.playerId) return;
    const target = this.state.players.find((player) => player.id !== this.state.playerId);
    if (!target) return;
    if (!this.rtc || this.rtcTarget !== target.id) {
      this.rtc?.close();
      this.rtcTarget = target.id;
      this.offeredTarget = "";
      this.rtc = new RtcTransport(this.ws, {
        onData: (payload) => this.handlePeerData(payload),
        onStatus: (statusText) => this.patch({ statusText }),
        onFallback: (statusText) => this.patch({ usingRelay: true, statusText, error: statusText })
      });
      this.rtc.setTarget(target.id);
    }
    if (this.isAuthorityHost && this.offeredTarget !== target.id && !this.state.usingRelay) {
      this.offeredTarget = target.id;
      void this.rtc.createOffer(target.id);
    }
  }

  private handlePeerData(payload: unknown): void {
    if (this.isAuthorityHost) {
      const parsed = safeParseClientMessage(payload);
      if (!parsed.success) {
        this.patch({ error: "忽略了格式不正确的 P2P 命令" });
        return;
      }
      const fromId = this.state.players.find((player) => player.id !== this.state.playerId)?.id ?? "";
      for (const listener of this.peerCommandListeners) listener(parsed.data, fromId);
      return;
    }
    try {
      this.handleMessage(parseServerMessage(payload));
    } catch {
      this.patch({ error: "忽略了无法解析的房主快照" });
    }
  }

  private patch(patch: Partial<LanState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }

  private saveToken(roomCode: string, token: string): void {
    try {
      sessionStorage.setItem(`billiards:reconnect:${roomCode}`, token);
    } catch {
      // 隐私模式下内存中的 token 仍可用于当前页面重连。
    }
  }

  private readToken(roomCode: string): string {
    try {
      return sessionStorage.getItem(`billiards:reconnect:${roomCode}`) ?? "";
    } catch {
      return "";
    }
  }
}
