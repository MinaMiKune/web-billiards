import { useState } from "preact/hooks";
import type { LanState } from "../net/LanSessionClient";

interface LobbyScreenProps {
  lan: LanState;
  onReady: (ready: boolean) => void;
  onCancel: () => void;
}

export function LobbyScreen({ lan, onReady, onCancel }: LobbyScreenProps) {
  const [ready, setReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(lan.roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <main className="lobby-screen">
      <section className="lobby-card">
        <span className="eyebrow">{lan.mode === "p2p" ? "P2P PRIVATE TABLE" : "LAN PRIVATE TABLE"}</span>
        <h1>{lan.status === "reconnecting" ? "正在回到球桌" : "球桌已预订"}</h1>
        <p>{lan.statusText}</p>
        <div className="room-code-display"><span>房间码</span><strong>{lan.roomCode || "····"}</strong><button onClick={copyCode} disabled={!lan.roomCode}>{copied ? "已复制" : "复制"}</button></div>
        <div className="lobby-seats">
          {[0, 1].map((index) => {
            const player = lan.players[index];
            return <div className={`lobby-seat ${player ? "occupied" : ""}`}><div className="player-avatar">{player ? player.name.slice(0, 1) : "?"}</div><div><strong>{player?.name ?? "等待球友入座"}</strong><span>{index === 0 ? (lan.mode === "p2p" ? "房主 · 权威计算" : "玩家一") : "玩家二"}{player ? ` · ${player.connected ? "在线" : "离线"}` : ""}</span></div><i className={player?.connected ? "online" : ""} /></div>;
          })}
        </div>
        {lan.usingRelay && <div className="relay-notice">P2P 不可用，当前通过 WS 服务中继，操作仍可继续。</div>}
        {lan.error && <div className="inline-error">{lan.error}</div>}
        <div className="lobby-actions"><button className="btn btn-outline" onClick={onCancel}>离开房间</button><button className="btn btn-primary" disabled={lan.players.length < 2 || lan.status === "reconnecting"} onClick={() => { setReady(!ready); onReady(!ready); }}>{ready ? "取消准备" : "准备开局"}</button></div>
        <small className="lobby-tip">双方入座后自动同步对局；房间码仅供本次私人对局使用。</small>
      </section>
    </main>
  );
}
