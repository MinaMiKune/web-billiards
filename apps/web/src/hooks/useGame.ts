import { useEffect, useRef, useState } from "preact/hooks";
import {
  PROTOCOL_VERSION,
  type BreakOption,
  type Difficulty,
  type GameSnapshot,
  type MatchResult,
  type PocketId,
  type Player,
  type SessionEvent,
  type Vec2
} from "@billiards/domain";
import { makeServerMessage, type ClientMessage, type ServerMessage } from "@billiards/protocol";
import { AuthorityClient } from "../game/AuthorityClient";
import { LanSessionClient, type LanState } from "../net/LanSessionClient";
import { audioEngine } from "../audio/AudioEngine";
import { haptics } from "../audio/Haptics";
import { localLeaderboard } from "../storage/LocalLeaderboard";
import type { LocalGameOptions, OnlineGameOptions } from "../types";

export type GameScreen = "home" | "lobby" | "game";

export function useGame() {
  const authorityRef = useRef<AuthorityClient | null>(null);
  const lanRef = useRef<LanSessionClient | null>(null);
  if (!lanRef.current) lanRef.current = new LanSessionClient();
  const optionsRef = useRef<OnlineGameOptions | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const hostMatchKeyRef = useRef("");
  const processedResults = useRef(new Set<string>());
  const submittedResults = useRef(new Set<string>());
  const disconnectedResignations = useRef(new Set<string>());
  const lastBroadcastAt = useRef(0);
  const actionLock = useRef(false);
  const [screen, setScreen] = useState<GameScreen>("home");
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [lanState, setLanState] = useState<LanState>(lanRef.current.state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [networkResults, setNetworkResults] = useState<MatchResult[]>([]);
  const [incomingPauseRequest, setIncomingPauseRequest] = useState<{ fromId: string; fromName: string } | null>(null);

  const mode = snapshot?.state.mode ?? optionsRef.current?.mode ?? "solo";
  const localPlayerId = mode === "lan-ws" || mode === "lan-p2p" ? lanState.playerId : snapshot?.state.players.find((player) => !player.isAI)?.id;
  const onlineOperational = lanState.players.length >= 2 && lanState.players.every((player) => player.connected);
  const controllableIds = mode === "local"
    ? snapshot?.state.players.map((player) => player.id) ?? []
    : localPlayerId && (mode === "solo" || onlineOperational)
      ? [localPlayerId]
      : [];

  const applySnapshot = (next: GameSnapshot) => {
    if (snapshotRef.current?.state.matchId !== next.state.matchId) {
      setResult(null);
      setIncomingPauseRequest(null);
      actionLock.current = false;
      disconnectedResignations.current.clear();
    }
    snapshotRef.current = next;
    setSnapshot(next);
    setScreen("game");
  };

  const acceptResult = (matchResult: MatchResult) => {
    setResult(matchResult);
    if (processedResults.current.has(matchResult.matchId)) return;
    processedResults.current.add(matchResult.matchId);
    void localLeaderboard.save(matchResult).catch(() => undefined);
  };

  const processEvents = (events: SessionEvent[]) => {
    for (const event of events) {
      if (event.type === "shotStarted") {
        audioEngine.shoot(0.62);
        haptics.vibrateShot(0.62);
      } else if (event.type === "collision") {
        audioEngine.collision(event.impulse);
        haptics.vibrateCollision(event.impulse);
      } else if (event.type === "shotSettled") {
        if (event.events.railContacts.length > 0 || event.events.cueBallRail) audioEngine.rail(Math.min(1, event.events.maxImpulse / 5));
        for (let index = 0; index < event.events.pocketed.length; index += 1) audioEngine.pocket();
      } else if (event.type === "gameOver") {
        acceptResult(event.result);
      }
    }
  };

  const broadcastAuthority = (next: GameSnapshot, events: SessionEvent[]) => {
    const lan = lanRef.current;
    if (!lan?.isAuthorityHost || !lan.state.roomCode) return;
    const now = performance.now();
    if (events.length === 0 && lan.state.usingRelay && now - lastBroadcastAt.current < 65) return;
    lastBroadcastAt.current = now;
    const current = lan.state;
    const extra = { roomId: current.roomCode, matchId: next.state.matchId, senderId: current.playerId };
    lan.broadcast(makeServerMessage("state", { snapshot: next, roomCode: current.roomCode, transport: "p2p" }, extra));
    for (const event of events) {
      if (event.type === "shotStarted") lan.broadcast(makeServerMessage("shotStarted", { state: event.state }, extra));
      if (event.type === "shotSettled") lan.broadcast(makeServerMessage("shotSettled", { state: event.state }, extra));
      if (event.type === "collision") lan.broadcast(makeServerMessage("collision", { impulse: event.impulse }, extra));
      if (event.type === "gameOver") {
        lan.broadcast(makeServerMessage("gameOver", { result: event.result }, extra));
        if (!submittedResults.current.has(event.result.matchId)) {
          submittedResults.current.add(event.result.matchId);
          lan.send("submitP2pResult", { result: event.result });
        }
      }
    }
  };

  const handleAuthorityUpdate = (next: GameSnapshot, events: SessionEvent[]) => {
    applySnapshot(next);
    processEvents(events);
    broadcastAuthority(next, events);
  };

  const handleAuthorityError = (message: string, fatal: boolean) => {
    setError(message);
    if (fatal && !snapshotRef.current) setScreen(optionsRef.current ? "lobby" : "home");
  };

  const startAuthority = async (config: { matchId?: string; mode: "solo" | "local" | "lan-p2p"; players: [Player, Player]; difficulty?: Difficulty }) => {
    authorityRef.current?.close();
    const authority = new AuthorityClient();
    authorityRef.current = authority;
    await authority.create(config, { onUpdate: handleAuthorityUpdate, onError: handleAuthorityError });
  };

  const startLocal = async (options: LocalGameOptions) => {
    optionsRef.current = null;
    lanRef.current?.close();
    setBusy(true);
    setError("");
    setResult(null);
    setScreen("game");
    const players: [Player, Player] = [
      { id: "local-player-one", name: options.playerName, isAI: false, connected: true },
      {
        id: options.mode === "solo" ? "solo-ai" : "local-player-two",
        name: options.opponentName || (options.mode === "solo" ? "AI 对手" : "玩家二"),
        isAI: options.mode === "solo",
        difficulty: options.mode === "solo" ? options.difficulty : undefined,
        connected: true
      }
    ];
    try {
      await startAuthority({ mode: options.mode, players, difficulty: options.difficulty });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法创建本地对局");
      setScreen("home");
    } finally {
      setBusy(false);
    }
  };

  const startOnline = async (options: OnlineGameOptions) => {
    authorityRef.current?.close();
    authorityRef.current = null;
    hostMatchKeyRef.current = "";
    optionsRef.current = options;
    setBusy(true);
    setError("");
    setResult(null);
    setSnapshot(null);
    snapshotRef.current = null;
    setScreen("lobby");
    try {
      await lanRef.current!.open(options);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "联机失败");
    } finally {
      setBusy(false);
    }
  };

  const startP2pHost = async () => {
    const lan = lanRef.current;
    if (!lan?.isAuthorityHost || !lanState.matchId || lanState.players.length < 2 || !lanState.players.every((player) => player.connected)) return;
    const key = `${lanState.roomCode}:${lanState.matchId}:${lanState.players.map((player) => player.id).join(":")}`;
    if (hostMatchKeyRef.current === key) return;
    hostMatchKeyRef.current = key;
    setBusy(true);
    try {
      await startAuthority({ matchId: lanState.matchId, mode: "lan-p2p", players: [lanState.players[0], lanState.players[1]] });
    } catch (reason) {
      hostMatchKeyRef.current = "";
      setError(reason instanceof Error ? `房主无法创建对局：${reason.message}` : "房主无法创建对局");
    } finally {
      setBusy(false);
    }
  };

  const sendPeer = (message: ClientMessage) => {
    const withRoute = { ...message, roomId: lanState.roomCode || undefined, senderId: lanState.playerId || undefined } as ClientMessage;
    lanRef.current?.sendPeer(withRoute);
  };

  const currentPlayerId = () => {
    const state = snapshotRef.current?.state;
    return state?.players[state.currentPlayerIndex].id ?? "";
  };

  const shoot = (angle: number, power: number, calledPocket?: PocketId) => {
    if (actionLock.current) return;
    actionLock.current = true;
    window.setTimeout(() => { actionLock.current = false; }, 350);
    const playerId = currentPlayerId();
    if (mode === "lan-ws") {
      if (!lanRef.current?.send("shoot", { angle, power, calledPocket })) setError("连接已断开，击球未发送");
    } else if (mode === "lan-p2p" && !lanRef.current?.isAuthorityHost) {
      sendPeer(peerMessage("shoot", { angle, power, calledPocket }));
    } else {
      void authorityRef.current?.command(playerId, { type: "shoot", angle, power, calledPocket }).then((reply) => {
        if (!reply.accepted) setError(reply.reason ?? "击球被拒绝");
      });
    }
  };

  const placeCueBall = (position: Vec2) => {
    if (mode === "lan-ws") lanRef.current?.send("placeCueBall", { position });
    else if (mode === "lan-p2p" && !lanRef.current?.isAuthorityHost) sendPeer(peerMessage("placeCueBall", { position }));
    else void authorityRef.current?.command(currentPlayerId(), { type: "placeCueBall", position }).then((reply) => {
      if (!reply.accepted) setError(reply.reason ?? "自由球位置不合法");
    });
  };

  const breakOption = (option: BreakOption) => {
    if (mode === "lan-ws") lanRef.current?.send("breakOption", { option });
    else if (mode === "lan-p2p" && !lanRef.current?.isAuthorityHost) sendPeer(peerMessage("breakOption", { option }));
    else void authorityRef.current?.command(currentPlayerId(), { type: "breakOption", option });
  };

  const pause = () => {
    if (!snapshotRef.current || snapshotRef.current.state.phase === "gameOver") return;
    if (mode === "lan-ws") {
      lanRef.current?.send(snapshotRef.current.state.phase === "paused" ? "resumeRequest" : "pauseRequest", {});
    } else if (mode === "lan-p2p" && !lanRef.current?.isAuthorityHost) {
      sendPeer(peerMessage(snapshotRef.current.state.phase === "paused" ? "resumeRequest" : "pauseRequest", {}));
    } else if (snapshotRef.current.state.phase === "paused") {
      authorityRef.current?.resume();
    } else {
      authorityRef.current?.pause();
    }
  };

  const resume = () => {
    setIncomingPauseRequest(null);
    if (mode === "lan-ws") {
      if (snapshotRef.current?.state.phase === "paused") lanRef.current?.send("resumeRequest", {});
    } else if (mode === "lan-p2p" && !lanRef.current?.isAuthorityHost) {
      sendPeer(peerMessage("resumeRequest", {}));
    } else {
      authorityRef.current?.resume();
    }
  };

  const pauseResponse = (accept: boolean) => {
    const request = incomingPauseRequest;
    setIncomingPauseRequest(null);
    if (!request) return;
    if (mode === "lan-ws") {
      lanRef.current?.send("pauseResponse", { accept });
    } else if (lanRef.current?.isAuthorityHost) {
      if (accept) authorityRef.current?.pause();
      else if (snapshotRef.current) {
        lanRef.current.broadcast(makeServerMessage("commandRejected", { reason: "房主拒绝了暂停请求" }, { roomId: lanState.roomCode, matchId: snapshotRef.current.state.matchId }));
      }
    }
  };

  const resign = () => {
    const state = snapshotRef.current?.state;
    if (!state) return;
    const playerId = (mode === "solo" ? state.players.find((player) => !player.isAI)?.id : localPlayerId) ?? currentPlayerId();
    if (mode === "lan-ws") lanRef.current?.send("resign", {});
    else if (mode === "lan-p2p" && !lanRef.current?.isAuthorityHost) sendPeer(peerMessage("resign", {}));
    else authorityRef.current?.resign(playerId, "resign");
  };

  const rematch = () => {
    actionLock.current = false;
    if (mode === "lan-ws" || mode === "lan-p2p") lanRef.current?.send("rematch", {});
    else void authorityRef.current?.rematch().then((reply) => {
      if (!reply.accepted) setError(reply.reason ?? "无法重赛");
    });
  };

  const exit = () => {
    if (optionsRef.current) lanRef.current?.send("leave", {});
    authorityRef.current?.close();
    authorityRef.current = null;
    lanRef.current?.close();
    optionsRef.current = null;
    snapshotRef.current = null;
    hostMatchKeyRef.current = "";
    setSnapshot(null);
    setResult(null);
    setIncomingPauseRequest(null);
    setScreen("home");
    setError("");
  };

  const handleServerMessage = (message: ServerMessage) => {
    switch (message.type) {
      case "state": applySnapshot(message.payload.snapshot); break;
      case "shotStarted": audioEngine.shoot(0.62); haptics.vibrateShot(0.62); break;
      case "collision": audioEngine.collision(message.payload.impulse); haptics.vibrateCollision(message.payload.impulse); break;
      case "shotSettled": audioEngine.rail(0.4); break;
      case "commandRejected": setError(message.payload.reason); break;
      case "pauseRequested": setIncomingPauseRequest({ fromId: message.payload.fromId, fromName: message.payload.fromName }); break;
      case "leaderboard": setNetworkResults(message.payload.results); break;
      case "playerStatus":
        if (mode === "lan-p2p" && ["hostLeft", "hostDisconnected", "disconnectWindowExpired"].includes(message.payload.message ?? "")) {
          setError(lanRef.current?.state.statusText || "房主连接已结束，当前对局无法继续");
        }
        break;
      case "gameOver": acceptResult(message.payload.result); break;
      case "error": setError(message.payload.reason); break;
    }
  };

  const rejectPeerCommand = (reason: string, commandId?: string) => {
    if (!snapshotRef.current || !lanRef.current) return;
    lanRef.current.broadcast(makeServerMessage("commandRejected", { reason, commandId }, { roomId: lanState.roomCode, matchId: snapshotRef.current.state.matchId }));
  };

  const handlePeerCommand = (message: ClientMessage, fromId: string) => {
    if (!lanRef.current?.isAuthorityHost || !fromId) return;
    switch (message.type) {
      case "shoot":
        void authorityRef.current?.command(fromId, { type: "shoot", ...message.payload }).then((reply) => {
          if (!reply.accepted) rejectPeerCommand(reply.reason ?? "击球被拒绝", message.commandId);
        });
        break;
      case "placeCueBall":
        void authorityRef.current?.command(fromId, { type: "placeCueBall", ...message.payload }).then((reply) => {
          if (!reply.accepted) rejectPeerCommand(reply.reason ?? "摆球被拒绝", message.commandId);
        });
        break;
      case "breakOption":
        void authorityRef.current?.command(fromId, { type: "breakOption", ...message.payload }).then((reply) => {
          if (!reply.accepted) rejectPeerCommand(reply.reason ?? "选择被拒绝", message.commandId);
        });
        break;
      case "pauseRequest": {
        const player = lanState.players.find((item) => item.id === fromId);
        setIncomingPauseRequest({ fromId, fromName: player?.name ?? "对方" });
        break;
      }
      case "resumeRequest": authorityRef.current?.resume(); break;
      case "resign": authorityRef.current?.resign(fromId, "resign"); break;
      case "leave": authorityRef.current?.resign(fromId, "disconnect"); break;
      case "rematch": lanRef.current?.send("rematch", {}); break;
    }
  };

  const handleVisibility = () => {
    if (document.hidden) {
      if (mode === "solo" || mode === "local" || lanRef.current?.isAuthorityHost) authorityRef.current?.setHidden(true);
      else if (snapshotRef.current && snapshotRef.current.state.phase !== "paused" && snapshotRef.current.state.phase !== "gameOver") pause();
    } else {
      authorityRef.current?.setHidden(false);
    }
  };

  const handlersRef = useRef({ handleServerMessage, handlePeerCommand, handleVisibility });
  handlersRef.current = { handleServerMessage, handlePeerCommand, handleVisibility };

  useEffect(() => {
    const lan = lanRef.current!;
    const offState = lan.subscribe(setLanState);
    const offMessage = lan.onMessage((message) => handlersRef.current.handleServerMessage(message));
    const offPeer = lan.onPeerCommand((message, fromId) => handlersRef.current.handlePeerCommand(message, fromId));
    return () => {
      offState();
      offMessage();
      offPeer();
    };
  }, []);

  useEffect(() => {
    const listener = () => handlersRef.current.handleVisibility();
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  }, []);

  useEffect(() => {
    if (lanState.mode === "p2p" && lanState.players.length >= 2) void startP2pHost();
    if (lanState.snapshot && !lanRef.current?.isAuthorityHost) applySnapshot(lanState.snapshot);
  }, [lanState]);

  useEffect(() => {
    if (!lanRef.current?.isAuthorityHost || !snapshot || snapshot.state.phase === "gameOver") return;
    if (lanState.status === "reconnecting" && snapshot.state.phase !== "paused") authorityRef.current?.pause();
    for (const player of lanState.players) {
      if (!player.connected && !disconnectedResignations.current.has(player.id)) {
        disconnectedResignations.current.add(player.id);
        authorityRef.current?.pause();
      }
      if (player.connected) disconnectedResignations.current.delete(player.id);
    }
  }, [lanState.players, lanState.status, snapshot]);

  useEffect(() => {
    if (!error) return;
    const timeout = window.setTimeout(() => { setError(""); lanRef.current?.clearError(); }, 7000);
    return () => window.clearTimeout(timeout);
  }, [error]);

  useEffect(() => () => {
    authorityRef.current?.close();
    lanRef.current?.close();
  }, []);

  return {
    screen,
    snapshot,
    result,
    mode,
    localPlayerId,
    controllableIds,
    lanState,
    busy,
    error: error || (screen !== "home" ? lanState.error : ""),
    networkResults,
    incomingPauseRequest,
    startLocal,
    startOnline,
    shoot,
    placeCueBall,
    breakOption,
    pause,
    resume,
    pauseResponse,
    resign,
    rematch,
    exit,
    ready: (ready: boolean) => lanRef.current?.send("ready", { ready }),
    refreshLeaderboard: () => lanRef.current?.send("getLeaderboard", {}),
    clearError: () => { setError(""); lanRef.current?.clearError(); },
    reportError: (message: string) => setError(message)
  };
}

function peerMessage<T extends ClientMessage["type"]>(type: T, payload: Extract<ClientMessage, { type: T }>["payload"]): ClientMessage {
  return { protocolVersion: PROTOCOL_VERSION, type, payload } as ClientMessage;
}
