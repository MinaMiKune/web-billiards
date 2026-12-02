import { useState } from "preact/hooks";
import type { MatchMode } from "@billiards/domain";
import { Modal } from "./Modal";

interface PauseMenuProps {
  mode: MatchMode;
  paused: boolean;
  incomingRequest?: { fromId: string; fromName: string } | null;
  onResume: () => void;
  onPauseResponse?: (accept: boolean) => void;
  onResign: () => void;
  onExit: () => void;
  onSettings: () => void;
}

export function PauseMenu({ mode, paused, incomingRequest, onResume, onPauseResponse, onResign, onExit, onSettings }: PauseMenuProps) {
  const [confirm, setConfirm] = useState<"resign" | "exit" | null>(null);
  const online = mode === "lan-ws" || mode === "lan-p2p";
  return (
    <Modal title={incomingRequest ? "对方请求暂停" : paused ? "对局已暂停" : "球桌菜单"} eyebrow="TAKE A BREATH" onClose={paused && !incomingRequest ? undefined : onResume}>
      {incomingRequest ? (
        <div className="pause-request"><div className="pause-emblem">Ⅱ</div><h3>{incomingRequest.fromName} 希望暂停对局</h3><p>同意后，双方将进入同一暂停状态。你也可以拒绝并继续当前回合。</p><div className="pause-actions"><button className="btn btn-outline" onClick={() => onPauseResponse?.(false)}>拒绝</button><button className="btn btn-primary" onClick={() => onPauseResponse?.(true)}>同意暂停</button></div></div>
      ) : confirm ? (
        <div className="confirm-leave"><h3>{confirm === "exit" ? "确定离开这张球桌？" : "确定本场认输？"}</h3><p>{confirm === "exit" ? (online ? "离开在线房间可能按断线判负，且无法恢复当前本地操作。" : "未结束的比赛不会计入排行榜，当前进度将丢失。") : "认输会立即结束比赛，对方获胜，本场结果会记录。"}</p><div className="pause-actions"><button className="btn btn-outline" onClick={() => setConfirm(null)}>继续对局</button><button className="btn btn-danger" onClick={confirm === "exit" ? onExit : onResign}>确认{confirm === "exit" ? "离开" : "认输"}</button></div></div>
      ) : (
        <>
          <div className="pause-status"><div className="pause-emblem">Ⅱ</div><h3>{paused ? "球桌静候你的归来" : "需要稍作停留吗？"}</h3><p>{online ? "在线暂停由双方协商；继续操作会发送请求或由房主同步。" : "物理时钟已独立暂停，不会在后台偷偷推进。"}</p></div>
          <div className="pause-menu-list">
            <button className="btn btn-primary" onClick={onResume}>{paused ? (online ? "继续 / 请求继续" : "继续对局") : "返回球桌"}</button>
            <button className="btn btn-outline" onClick={onSettings}>音乐、音效与触感</button>
            <button className="btn btn-outline danger-text" onClick={() => setConfirm("resign")}>本场认输</button>
            <button className="btn btn-quiet" onClick={() => setConfirm("exit")}>退出到俱乐部大厅</button>
          </div>
        </>
      )}
    </Modal>
  );
}
