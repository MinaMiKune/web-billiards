import type { ServerMessage } from "@billiards/protocol";
import type { WsTransport } from "./WsTransport";

interface RtcCallbacks {
  onData: (payload: unknown) => void;
  onStatus: (message: string) => void;
  onFallback: (message: string) => void;
}

export class RtcTransport {
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private targetId: string | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private relay = false;
  private closed = false;

  constructor(private readonly ws: WsTransport, private readonly callbacks: RtcCallbacks) {}

  get usingRelay(): boolean {
    return this.relay || this.channel?.readyState !== "open";
  }

  setTarget(targetId: string): void {
    this.targetId = targetId;
  }

  async createOffer(targetId: string): Promise<void> {
    this.targetId = targetId;
    this.relay = false;
    this.closed = false;
    if (!this.createPeer()) return;
    try {
      const channel = this.peer!.createDataChannel("billiards-authority", { ordered: true });
      this.bindChannel(channel);
      const offer = await this.peer!.createOffer();
      await this.peer!.setLocalDescription(offer);
      if (!offer.sdp) throw new Error("浏览器未生成 WebRTC 描述");
      this.ws.send("rtcOffer", { targetId, description: { type: "offer", sdp: offer.sdp } });
      this.callbacks.onStatus("正在建立 P2P 直连…");
    } catch (error) {
      this.fallback(error instanceof Error ? error.message : "WebRTC 提议失败");
    }
  }

  async handleSignal(message: Extract<ServerMessage, { type: "rtcOffer" | "rtcAnswer" | "rtcCandidate" }>): Promise<void> {
    try {
      if (message.type === "rtcOffer") {
        this.targetId = message.payload.fromId;
        this.closed = false;
        this.relay = false;
        if (!this.createPeer()) return;
        await this.peer!.setRemoteDescription(message.payload.description);
        await this.flushCandidates();
        const answer = await this.peer!.createAnswer();
        await this.peer!.setLocalDescription(answer);
        if (!answer.sdp) throw new Error("浏览器未生成 WebRTC 应答");
        this.ws.send("rtcAnswer", {
          targetId: message.payload.fromId,
          description: { type: "answer", sdp: answer.sdp }
        });
      } else if (message.type === "rtcAnswer") {
        if (this.peer && this.peer.signalingState !== "stable") {
          await this.peer.setRemoteDescription(message.payload.description);
          await this.flushCandidates();
        }
      } else {
        const candidate = message.payload.candidate;
        if (this.peer?.remoteDescription) await this.peer.addIceCandidate(candidate);
        else this.pendingCandidates.push(candidate);
      }
    } catch (error) {
      this.fallback(error instanceof Error ? error.message : "WebRTC 信令协商失败");
    }
  }

  send(payload: unknown): void {
    if (this.channel?.readyState === "open" && !this.relay) {
      this.channel.send(JSON.stringify(payload));
      return;
    }
    if (this.targetId && this.ws.isOpen) {
      this.ws.send("relay", { targetId: this.targetId, payload });
    }
  }

  handleRelay(payload: unknown): void {
    this.callbacks.onData(payload);
  }

  close(): void {
    this.closed = true;
    this.channel?.close();
    this.peer?.close();
    this.channel = null;
    this.peer = null;
    this.pendingCandidates = [];
  }

  private createPeer(): boolean {
    this.channel?.close();
    this.peer?.close();
    this.channel = null;
    this.peer = null;
    this.pendingCandidates = [];
    if (typeof RTCPeerConnection === "undefined") {
      this.fallback("当前浏览器不支持 WebRTC，已使用房间服务中继");
      return false;
    }
    const peer = new RTCPeerConnection({ iceServers: [] });
    this.peer = peer;
    peer.ondatachannel = ({ channel }) => this.bindChannel(channel);
    peer.onicecandidate = ({ candidate }) => {
      if (!candidate || !this.targetId) return;
      const value = candidate.toJSON();
      if (!value.candidate) return;
      this.ws.send("rtcCandidate", {
        targetId: this.targetId,
        candidate: {
          candidate: value.candidate,
          sdpMid: value.sdpMid,
          sdpMLineIndex: value.sdpMLineIndex
        }
      });
    };
    peer.onconnectionstatechange = () => {
      if (this.closed) return;
      if (peer.connectionState === "connected") this.callbacks.onStatus("P2P 直连已建立");
      if (peer.connectionState === "failed" || peer.connectionState === "closed") this.fallback("P2P 直连中断，已切换服务中继");
    };
    return true;
  }

  private bindChannel(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.onopen = () => {
      this.relay = false;
      this.callbacks.onStatus("P2P 数据通道已就绪");
    };
    channel.onmessage = ({ data }) => {
      try {
        this.callbacks.onData(JSON.parse(String(data)));
      } catch {
        this.callbacks.onStatus("忽略了无法解析的 P2P 数据");
      }
    };
    channel.onerror = () => this.fallback("P2P 数据通道异常，已切换服务中继");
    channel.onclose = () => {
      if (!this.closed) this.fallback("P2P 数据通道关闭，已切换服务中继");
    };
  }

  private async flushCandidates(): Promise<void> {
    if (!this.peer) return;
    const queued = this.pendingCandidates.splice(0);
    for (const candidate of queued) await this.peer.addIceCandidate(candidate);
  }

  private fallback(reason: string): void {
    if (this.closed) return;
    this.relay = true;
    this.callbacks.onFallback(`${reason}；对局将通过 WS 中继继续`);
  }
}
