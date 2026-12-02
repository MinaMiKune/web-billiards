import { groupForBall, remainingInGroup, type BallGroup, type MatchState } from "@billiards/domain";

interface GameHudProps {
  state: MatchState;
  localPlayerId?: string;
  networkLabel?: string;
}

const groupNames: Record<BallGroup, string> = { solids: "全色球 · 1–7", stripes: "花色球 · 9–15" };

export function GameHud({ state, localPlayerId, networkLabel }: GameHudProps) {
  const current = state.players[state.currentPlayerIndex];
  return (
    <header className="game-hud">
      <div className="hud-topline">
        <div className="mini-brand"><span className="brand-mark small"><i /><i /><i /></span><span>黑曜 <small>八球室</small></span></div>
        <div className="turn-banner"><span className="turn-pulse" /><strong>{state.phase === "gameOver" ? "对局结束" : state.phase === "paused" ? "对局暂停" : `${current.name} 的回合`}</strong><small>第 {state.shotNumber + 1} 杆{state.breakShot ? " · 开球" : ""}</small></div>
        <div className="hud-badges">{networkLabel && <span className="network-badge">{networkLabel}</span>}<span className="rules-badge">WPA 8 BALL</span></div>
      </div>
      <div className="hud-players">
        {state.players.map((player, index) => {
          const group = state.groups[index];
          const onEight = Boolean(group && remainingInGroup(state.balls, group) === 0);
          return (
            <section className={`player-panel ${state.currentPlayerIndex === index ? "active" : ""} ${!player.connected ? "disconnected" : ""}`}>
              <div className={`player-avatar ${player.isAI ? "ai" : ""}`}>{player.isAI ? "AI" : player.name.trim().slice(0, 1).toUpperCase()}</div>
              <div className="player-info"><div className="player-name"><strong>{player.name}</strong>{player.id === localPlayerId && <span>你</span>}{player.isAI && <span>{player.difficulty === "hard" ? "大师" : player.difficulty === "easy" ? "轻松" : "职业"}</span>}</div><small>{group ? groupNames[group] : "组别未定"}{onEight ? " · 击打 8 号" : ""}</small></div>
              <div className="player-stats"><span><b>{state.stats.pocketed[index]}</b>进球</span><span><b>{state.stats.fouls[index]}</b>犯规</span></div>
            </section>
          );
        })}
        <div className="pocketed-tray" aria-label="已落袋球">
          {state.balls.filter((ball) => ball.id > 0 && ball.pocketed).map((ball) => <span className={`pocketed-ball ball-${ball.id} ${groupForBall(ball.id) === "stripes" ? "striped" : ""}`}>{ball.id}</span>)}
        </div>
      </div>
      <div className={`match-message ${state.foul ? "foul" : ""}`} role="status"><span>{state.foul ? "犯规" : "赛况"}</span>{state.message || "瞄准后按住蓄力，松开击球"}</div>
    </header>
  );
}
