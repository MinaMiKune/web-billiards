import { useEffect, useRef, useState } from "preact/hooks";
import { audioEngine } from "./audio/AudioEngine";
import { StartScreen } from "./components/StartScreen";
import { GameHud } from "./components/GameHud";
import { GameTable } from "./components/GameTable";
import { LobbyScreen } from "./components/LobbyScreen";
import { RulesPanel } from "./components/RulesPanel";
import { Tutorial } from "./components/Tutorial";
import { Leaderboard } from "./components/Leaderboard";
import { PauseMenu } from "./components/PauseMenu";
import { SettingsPanel } from "./components/SettingsPanel";
import { GameOverOverlay } from "./components/GameOverOverlay";
import { useGame } from "./hooks/useGame";
import type { PanelName } from "./types";

export function App() {
  const game = useGame();
  const [panel, setPanel] = useState<PanelName>(null);
  const settingsReturn = useRef<PanelName>(null);

  useEffect(() => {
    const unlock = () => void audioEngine.unlock();
    const click = (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest("button")) audioEngine.ui();
    };
    document.addEventListener("pointerdown", unlock, { once: true, capture: true });
    document.addEventListener("keydown", unlock, { once: true, capture: true });
    document.addEventListener("click", click);
    return () => {
      document.removeEventListener("pointerdown", unlock, { capture: true });
      document.removeEventListener("keydown", unlock, { capture: true });
      document.removeEventListener("click", click);
    };
  }, []);

  useEffect(() => {
    if (game.incomingPauseRequest) setPanel("pause");
  }, [game.incomingPauseRequest]);

  useEffect(() => {
    if (game.snapshot?.state.phase === "paused" && !game.result) setPanel("pause");
    if (game.result) setPanel(null);
  }, [game.snapshot?.state.phase, game.result]);

  const closeSettings = () => {
    setPanel(settingsReturn.current);
    settingsReturn.current = null;
  };
  const openSettings = () => {
    settingsReturn.current = panel === "pause" ? "pause" : null;
    setPanel("settings");
  };
  const exit = () => {
    setPanel(null);
    game.exit();
  };
  const networkLabel = game.mode === "lan-p2p"
    ? game.lanState.usingRelay ? "P2P · WS 中继" : "P2P · 直连"
    : game.mode === "lan-ws" ? "LAN · 权威服务" : undefined;

  return (
    <>
      {game.screen === "home" && (
        <StartScreen
          busy={game.busy}
          error={game.error}
          onStartLocal={(options) => { setPanel(null); void game.startLocal(options); }}
          onStartOnline={(options) => { setPanel(null); void game.startOnline(options); }}
          onOpenPanel={setPanel}
        />
      )}

      {game.screen === "lobby" && (
        <LobbyScreen lan={game.lanState} onReady={game.ready} onCancel={exit} />
      )}

      {game.screen === "game" && game.snapshot && (
        <main className="game-screen">
          <GameHud state={game.snapshot.state} localPlayerId={game.localPlayerId} networkLabel={networkLabel} />
          <GameTable
            snapshot={game.snapshot}
            controllableIds={game.controllableIds}
            onShoot={game.shoot}
            onPlaceCueBall={game.placeCueBall}
            onBreakOption={game.breakOption}
            onPause={() => { if (!game.result) { game.pause(); setPanel("pause"); } }}
            onError={game.reportError}
          />
        </main>
      )}

      {game.screen === "game" && !game.snapshot && (
        <main className="loading-screen"><div className="loading-rack"><i /><i /><i /></div><h1>正在布置球桌</h1><p>物理引擎与程序化球桌正在准备…</p>{game.error && <div className="inline-error">{game.error}</div>}<button className="btn btn-outline" onClick={exit}>返回大厅</button></main>
      )}

      {game.error && game.screen !== "home" && <div className="toast" role="alert"><span>!</span>{game.error}<button aria-label="关闭提示" onClick={game.clearError}>×</button></div>}
      {game.busy && game.screen !== "home" && <div className="busy-indicator"><span />同步球桌状态…</div>}

      {panel === "rules" && <RulesPanel onClose={() => setPanel(null)} />}
      {panel === "tutorial" && <Tutorial onClose={() => setPanel(null)} />}
      {panel === "leaderboard" && <Leaderboard networkResults={game.networkResults} onClose={() => setPanel(null)} onRefreshNetwork={game.refreshLeaderboard} />}
      {panel === "settings" && <SettingsPanel onClose={closeSettings} />}
      {panel === "pause" && !game.result && game.snapshot && (
        <PauseMenu
          mode={game.mode}
          paused={game.snapshot.state.phase === "paused"}
          incomingRequest={game.incomingPauseRequest}
          onResume={() => { game.resume(); setPanel(null); }}
          onPauseResponse={(accept) => { game.pauseResponse(accept); setPanel(null); }}
          onResign={() => { game.resign(); setPanel(null); }}
          onExit={exit}
          onSettings={openSettings}
        />
      )}
      {game.result && game.snapshot && !panel && (
        <GameOverOverlay
          state={game.snapshot.state}
          result={game.result}
          localPlayerId={game.localPlayerId}
          onRematch={() => { setPanel(null); game.rematch(); }}
          onExit={exit}
          onLeaderboard={() => setPanel("leaderboard")}
        />
      )}
    </>
  );
}
