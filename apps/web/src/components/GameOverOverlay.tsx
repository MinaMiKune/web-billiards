import type { MatchResult, MatchState } from "@billiards/domain";
import { Modal } from "./Modal";

interface GameOverOverlayProps {
  state: MatchState;
  result?: MatchResult;
  localPlayerId?: string;
  onRematch: () => void;
  onExit: () => void;
  onLeaderboard: () => void;
}

const endReasons: Record<MatchResult["endReason"], string> = {
  eightPotted: "合法击入 8 号球",
  earlyEight: "提前击入 8 号球",
  eightWrongPocket: "8 号球进入错误袋口",
  eightWithFoul: "击打 8 号球时犯规",
  resign: "一方认输",
  disconnect: "连接中断",
  error: "对局异常结束"
};

export function GameOverOverlay({ state, result, localPlayerId, onRematch, onExit, onLeaderboard }: GameOverOverlayProps) {
  const winner = state.players.find((player) => player.id === state.winnerId);
  const localWon = Boolean(localPlayerId && state.winnerId === localPlayerId);
  return (
    <Modal title={localWon ? "漂亮的一战" : "本场对决落幕"} eyebrow="MATCH COMPLETE" className="game-over-modal">
      <div className="winner-emblem">8</div>
      <h3 className="winner-name">{winner ? `${winner.name} 获胜` : "本场平局 / 中止"}</h3>
      <p className="end-reason">{result ? endReasons[result.endReason] : state.endReason ? endReasons[state.endReason] : "对局结束"}</p>
      <div className="final-score">
        {state.players.map((player, index) => <div><span>{player.name}</span><strong>{state.stats.pocketed[index]}</strong><small>进球 · {state.stats.fouls[index]} 犯规 · {state.stats.turns[index]} 回合</small></div>)}
      </div>
      <div className="game-over-actions"><button className="btn btn-outline" onClick={onLeaderboard}>查看排行榜</button><button className="btn btn-outline" onClick={onExit}>返回大厅</button><button className="btn btn-primary" onClick={onRematch}>再来一局</button></div>
    </Modal>
  );
}
