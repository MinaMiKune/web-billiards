import { useCallback, useEffect, useState } from "preact/hooks";
import type { MatchResult } from "@billiards/domain";
import { aggregateResults, localLeaderboard, type LeaderboardRow } from "../storage/LocalLeaderboard";
import { Modal } from "./Modal";

interface LeaderboardProps {
  networkResults: MatchResult[];
  onClose: () => void;
  onRefreshNetwork?: () => void;
}

export function Leaderboard({ networkResults, onClose, onRefreshNetwork }: LeaderboardProps) {
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [matches, setMatches] = useState(0);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const local = await localLeaderboard.list();
    const unique = new Map<string, MatchResult>();
    for (const result of [...local, ...networkResults]) unique.set(result.matchId, result);
    const results = [...unique.values()];
    setRows(aggregateResults(results));
    setMatches(results.length);
    setLoading(false);
  }, [networkResults]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Modal title="俱乐部排行榜" eyebrow="HALL OF FAME · 本机与已同步战绩" onClose={onClose} wide>
      <div className="leaderboard-summary"><div><strong>{matches}</strong><span>已记录对局</span></div><p>按胜场、进球数排序。比赛以 matchId 去重，刷新不会重复计数。</p><button className="btn btn-small btn-outline" onClick={() => { onRefreshNetwork?.(); void load(); }}>刷新</button></div>
      {loading ? <div className="empty-state">正在翻阅俱乐部战绩…</div> : rows.length === 0 ? <div className="empty-state"><strong>榜首虚位以待</strong><p>完成一场对局后，成绩会安全保存在本机。</p></div> : (
        <div className="leaderboard-table-wrap"><table className="leaderboard-table"><thead><tr><th>排名 / 玩家</th><th>胜场</th><th>场次</th><th>胜率</th><th>进球</th><th>犯规</th><th>总用时</th></tr></thead><tbody>
          {rows.map((row, index) => <tr><td><span className={`rank rank-${index + 1}`}>{index + 1}</span><strong>{row.name}</strong></td><td>{row.wins}</td><td>{row.matches}</td><td>{Math.round((row.wins / row.matches) * 100)}%</td><td>{row.pocketed}</td><td>{row.fouls}</td><td>{formatDuration(row.durationMs)}</td></tr>)}
        </tbody></table></div>
      )}
      <p className="storage-note">优先使用 IndexedDB 事务存储；不可用时回退 localStorage，最后降级为当前页面内存。局域网榜单仅在服务提供时同步。</p>
    </Modal>
  );
}

function formatDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}时${minutes % 60}分` : `${Math.max(1, minutes)}分钟`;
}
