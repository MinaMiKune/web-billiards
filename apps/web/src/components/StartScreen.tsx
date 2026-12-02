import { useMemo, useState } from "preact/hooks";
import type { Difficulty, MatchMode } from "@billiards/domain";
import type { LocalGameOptions, NetworkAction, OnlineGameOptions, PanelName } from "../types";

interface StartScreenProps {
  busy: boolean;
  error: string;
  onStartLocal: (options: LocalGameOptions) => void;
  onStartOnline: (options: OnlineGameOptions) => void;
  onOpenPanel: (panel: Exclude<PanelName, "pause" | null>) => void;
}

const modeOptions: { id: MatchMode; name: string; detail: string }[] = [
  { id: "solo", name: "单人挑战", detail: "与 AI 切磋" },
  { id: "local", name: "本地双人", detail: "同屏轮流击球" },
  { id: "lan-ws", name: "房间联机", detail: "Node 权威对局" },
  { id: "lan-p2p", name: "P2P 直连", detail: "房主权威计算" }
];

function savedName(): string {
  try {
    return localStorage.getItem("billiards:player-name") || "俱乐部新客";
  } catch {
    return "俱乐部新客";
  }
}

export function StartScreen({ busy, error, onStartLocal, onStartOnline, onOpenPanel }: StartScreenProps) {
  const [mode, setMode] = useState<MatchMode>("solo");
  const [playerName, setPlayerName] = useState(savedName);
  const [opponentName, setOpponentName] = useState("好友");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [action, setAction] = useState<NetworkAction>("create");
  const [serverUrl, setServerUrl] = useState(() => `${location.hostname || "localhost"}:8080`);
  const [roomCode, setRoomCode] = useState("");
  const online = mode === "lan-ws" || mode === "lan-p2p";
  const title = useMemo(() => modeOptions.find((item) => item.id === mode)?.name ?? "", [mode]);

  const rememberName = () => {
    try {
      localStorage.setItem("billiards:player-name", playerName.trim());
    } catch {
      // 无需阻止开局。
    }
  };

  const submit = () => {
    const name = playerName.trim();
    if (!name) return;
    rememberName();
    if (mode === "solo" || mode === "local") {
      onStartLocal({ mode, playerName: name, opponentName: opponentName.trim() || (mode === "solo" ? "AI 对手" : "玩家二"), difficulty });
    } else {
      onStartOnline({ mode, action, playerName: name, serverUrl, roomCode: roomCode.trim().toUpperCase() });
    }
  };

  return (
    <main className="start-screen">
      <div className="ambient-glow glow-one" /><div className="ambient-glow glow-two" />
      <header className="club-header">
        <a className="club-brand" href="#" onClick={(event) => event.preventDefault()} aria-label="黑曜台球俱乐部首页">
          <span className="brand-mark"><i /><i /><i /></span>
          <span><strong>黑曜台球俱乐部</strong><small>OBSIDIAN BILLIARDS CLUB</small></span>
        </a>
        <nav className="header-nav" aria-label="俱乐部服务">
          <button onClick={() => onOpenPanel("leaderboard")}>排行榜</button>
          <button onClick={() => onOpenPanel("tutorial")}>操作教程</button>
          <button onClick={() => onOpenPanel("rules")}>八球规则</button>
          <button className="sound-unlock" onClick={() => onOpenPanel("settings")}>声音设置</button>
        </nav>
      </header>

      <div className="start-layout">
        <section className="hero-copy">
          <span className="eyebrow"><span /> PRIVATE TABLE · SINCE 2026</span>
          <h1>每一杆，<br /><em>都有分量。</em></h1>
          <p>拟真物理、完整 WPA 八球规则与沉稳俱乐部氛围。<br />无论独自练习，还是与好友隔桌相对，都由这一杆开始。</p>
          <div className="hero-features">
            <span><b>120</b> Hz 权威物理</span><span><b>3</b> 种沉浸视角</span><span><b>4</b> 种对局方式</span>
          </div>
          <div className="hero-table" aria-hidden="true">
            <div className="mini-rail"><div className="mini-cloth"><i className="mini-ball cue" /><i className="mini-ball eight">8</i><i className="mini-ball color" /><span className="mini-line" /></div></div>
          </div>
        </section>

        <section className="match-card">
          <div className="card-heading"><div><span className="eyebrow">RESERVE A TABLE</span><h2>开一张球桌</h2></div><span className="table-number">08</span></div>
          <div className="mode-tabs" role="tablist" aria-label="对局模式">
            {modeOptions.map((option) => (
              <button
                role="tab"
                aria-selected={mode === option.id}
                className={mode === option.id ? "active" : ""}
                onClick={() => setMode(option.id)}
              ><strong>{option.name}</strong><small>{option.detail}</small></button>
            ))}
          </div>

          <div className="match-form">
            <label className="field"><span>你的玩家名</span><input value={playerName} maxLength={24} onInput={(event) => setPlayerName(event.currentTarget.value)} placeholder="输入俱乐部昵称" /></label>
            {!online && (
              <label className="field"><span>{mode === "solo" ? "对手名称" : "玩家二名称"}</span><input value={opponentName} maxLength={24} onInput={(event) => setOpponentName(event.currentTarget.value)} placeholder={mode === "solo" ? "AI 对手" : "好友昵称"} /></label>
            )}
            {mode === "solo" && (
              <fieldset className="difficulty-field"><legend>AI 球技</legend><div className="segmented-control">
                {([{ id: "easy", label: "轻松" }, { id: "medium", label: "职业" }, { id: "hard", label: "大师" }] as const).map((item) => (
                  <button className={difficulty === item.id ? "active" : ""} onClick={() => setDifficulty(item.id)}>{item.label}</button>
                ))}
              </div></fieldset>
            )}
            {online && (
              <div className="online-fields">
                <div className="segmented-control room-action"><button className={action === "create" ? "active" : ""} onClick={() => setAction("create")}>创建房间</button><button className={action === "join" ? "active" : ""} onClick={() => setAction("join")}>加入房间</button></div>
                <label className="field"><span>LAN 服务地址</span><input value={serverUrl} onInput={(event) => setServerUrl(event.currentTarget.value)} placeholder="192.168.1.10:8080 或 ws://主机/ws" spellcheck={false} /></label>
                {action === "join" && <label className="field"><span>房间码</span><input className="room-code-input" value={roomCode} maxLength={8} onInput={(event) => setRoomCode(event.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder="4–8 位房间码" /></label>}
                <p className="network-note">{mode === "lan-p2p" ? "WebRTC 失败时自动复用 WS 中继；房主负责物理与规则。" : "由 Node 服务统一计算物理与规则，页面只做显示和操作。"}</p>
              </div>
            )}
          </div>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <button className="btn btn-primary start-match" disabled={busy || !playerName.trim() || (online && action === "join" && roomCode.length < 4)} onClick={submit}>
            <span>{busy ? "正在连接球桌…" : online ? `${action === "create" ? "创建" : "加入"}${title}` : `开始${title}`}</span><b>→</b>
          </button>
          <p className="form-footnote"><span className="status-dot" /> 单人及本地模式无需服务，断网也能玩</p>
        </section>
      </div>
      <footer className="club-footer"><span>WPA 八球通用规则 · wpa8-common-v1</span><span>精准瞄准，绅士竞技</span></footer>
    </main>
  );
}
