import { PROTOCOL_VERSION } from "@billiards/domain";
import type { ClientMessage, ServerMessage } from "@billiards/protocol";

export type SocketStatus = "idle" | "connecting" | "open" | "closed" | "error";
type MessageType = ClientMessage["type"];
type Payload<T extends MessageType> = Extract<ClientMessage, { type: T }>["payload"];
type Extra = Partial<Pick<ClientMessage, "roomId" | "matchId" | "senderId" | "commandId" | "seq" | "expectedRevision">>;

const serverTypes = new Set([
  "welcome", "roomCreated", "joined", "state", "shotStarted", "shotSettled", "collision", "commandRejected",
  "playerStatus", "pauseRequested", "leaderboard", "gameOver", "relay", "rtcOffer", "rtcAnswer", "rtcCandidate", "pong", "error"
]);

export function parseServerMessage(input: unknown): ServerMessage {
  if (!input || typeof input !== "object") throw new Error("服务端消息不是对象");
  const value = input as { protocolVersion?: unknown; type?: unknown; payload?: unknown };
  if (value.protocolVersion !== PROTOCOL_VERSION) throw new Error("服务端协议版本不兼容");
  if (typeof value.type !== "string" || !serverTypes.has(value.type)) throw new Error("未知的服务端消息类型");
  if (!value.payload || typeof value.payload !== "object") throw new Error("服务端消息缺少数据");
  return input as ServerMessage;
}

export function normalizeWsUrl(value: string): string {
  const trimmed = value.trim();
  const fallbackHost = typeof location === "undefined" ? "localhost:8080" : location.host;
  const withScheme = /^[a-z]+:\/\//i.test(trimmed)
    ? trimmed
    : `${typeof location !== "undefined" && location.protocol === "https:" ? "wss" : "ws"}://${trimmed || fallbackHost}`;
  const url = new URL(withScheme);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") throw new Error("服务地址必须使用 ws、wss、http 或 https");
  if (!url.pathname || url.pathname === "/") url.pathname = "/ws";
  url.hash = "";
  url.search = "";
  return url.toString();
}

export class WsTransport {
  private socket: WebSocket | null = null;
  private intentionalClose = false;
  onMessage: ((message: ServerMessage) => void) | null = null;
  onStatus: ((status: SocketStatus) => void) | null = null;
  onClose: ((intentional: boolean) => void) | null = null;
  onProtocolError: ((message: string) => void) | null = null;

  constructor(readonly url: string) {}

  get isOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  async connect(timeoutMs = 8000): Promise<void> {
    this.close();
    this.intentionalClose = false;
    this.onStatus?.("connecting");
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const socket = new WebSocket(this.url);
      this.socket = socket;
      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        this.onStatus?.("error");
        reject(new Error("连接服务超时，请检查地址和局域网服务是否已启动"));
      }, timeoutMs);
      socket.onopen = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        this.onStatus?.("open");
        resolve();
      };
      socket.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          this.onStatus?.("error");
          reject(new Error("无法连接台球服务；静态托管仅支持单人和本地双人"));
        }
      };
      socket.onclose = () => {
        window.clearTimeout(timeout);
        if (!settled) {
          settled = true;
          reject(new Error("连接被服务关闭，请确认地址与端口"));
        }
        this.onStatus?.("closed");
        this.onClose?.(this.intentionalClose);
      };
      socket.onmessage = ({ data }) => {
        try {
          const parsed = parseServerMessage(JSON.parse(String(data)));
          if (parsed.type === "pong") return;
          this.onMessage?.(parsed);
        } catch (error) {
          this.onProtocolError?.(error instanceof Error ? error.message : "收到无法解析的服务端消息");
        }
      };
    });
  }

  send<T extends MessageType>(type: T, payload: Payload<T>, extra: Extra = {}): boolean {
    if (!this.isOpen) return false;
    const message = { protocolVersion: PROTOCOL_VERSION, type, payload, ...extra } as ClientMessage;
    this.socket?.send(JSON.stringify(message));
    return true;
  }

  close(): void {
    this.intentionalClose = true;
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onerror = null;
      this.socket.onclose = null;
      if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) this.socket.close(1000, "客户端离开");
    }
    this.socket = null;
  }
}
