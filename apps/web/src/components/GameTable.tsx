import { useEffect, useRef, useState } from "preact/hooks";
import {
  BALL_RADIUS,
  HEAD_STRING_X,
  POCKETS,
  POCKET_RADIUS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  remainingInGroup,
  type BreakOption,
  type GameSnapshot,
  type PocketId,
  type Vec2
} from "@billiards/domain";
import { TableRenderer, type QualityPreference, type RenderQuality } from "../game/TableRenderer";
import { InputController } from "../game/InputController";
import type { CameraMode } from "../game/CameraController";
import { GameControls } from "./GameControls";

interface GameTableProps {
  snapshot: GameSnapshot;
  controllableIds: string[];
  onShoot: (angle: number, power: number, calledPocket?: PocketId) => void;
  onPlaceCueBall: (position: Vec2) => void;
  onBreakOption: (option: BreakOption) => void;
  onPause: () => void;
  onError: (message: string) => void;
}

export function GameTable({ snapshot, controllableIds, onShoot, onPlaceCueBall, onBreakOption, onPause, onError }: GameTableProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const chargeButtonRef = useRef<HTMLButtonElement>(null);
  const rendererRef = useRef<TableRenderer | null>(null);
  const inputRef = useRef<InputController | null>(null);
  const angleRef = useRef(0);
  const powerRef = useRef(0);
  const cuePositionRef = useRef<Vec2 | undefined>(undefined);
  const latestRef = useRef({ snapshot, controllableIds, onShoot, onPlaceCueBall, onPause, onError });
  latestRef.current = { snapshot, controllableIds, onShoot, onPlaceCueBall, onPause, onError };
  const [angle, setAngle] = useState(0);
  const [power, setPower] = useState(0);
  const [charging, setCharging] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>("aim");
  const [quality, setQuality] = useState<RenderQuality>("high");
  const [qualityPreference, setQualityPreference] = useState<QualityPreference>("auto");
  const [cuePosition, setCuePosition] = useState<Vec2>();
  const [calledPocket, setCalledPocket] = useState<PocketId>();
  const [renderError, setRenderError] = useState("");
  cuePositionRef.current = cuePosition;

  const state = snapshot.state;
  const currentPlayer = state.players[state.currentPlayerIndex];
  const canControl = controllableIds.includes(currentPlayer.id) && !currentPlayer.isAI && currentPlayer.connected;
  const canAim = canControl && (state.phase === "aiming" || state.phase === "ballInHand");
  const group = state.groups[state.currentPlayerIndex];
  const needsCalledPocket = Boolean(group && remainingInGroup(state.balls, group) === 0);
  const canShoot = canControl && state.phase === "aiming" && (!needsCalledPocket || Boolean(calledPocket));
  const disabledReason = currentPlayer.isAI
    ? "AI 正在思考"
    : !canControl
      ? "等待对方击球"
      : state.phase === "shooting"
        ? "等待球静止"
        : state.phase === "ballInHand"
          ? "请先确认自由球"
          : needsCalledPocket && !calledPocket
            ? "请先选择目标袋"
            : "当前不可击球";
  const canAimRef = useRef(canAim);
  const canShootRef = useRef(canShoot);
  const needsPocketRef = useRef(needsCalledPocket);
  const calledPocketRef = useRef(calledPocket);
  canAimRef.current = canAim;
  canShootRef.current = canShoot;
  needsPocketRef.current = needsCalledPocket;
  calledPocketRef.current = calledPocket;

  useEffect(() => {
    if (!mountRef.current) return;
    let animation = 0;
    let previous = performance.now();
    let lastPowerUpdate = 0;
    try {
      const renderer = new TableRenderer(mountRef.current);
      rendererRef.current = renderer;
      renderer.onQualityChange = setQuality;
      renderer.cameraController.onModeChange = setCameraMode;
      renderer.update(latestRef.current.snapshot, { angle: angleRef.current, power: 0, canAim: canAimRef.current });
      const input = new InputController(renderer.renderer.domElement, renderer.cameraController, {
        canInteract: () => canAimRef.current,
        canShoot: () => canShootRef.current,
        isBallInHand: () => latestRef.current.snapshot.state.phase === "ballInHand",
        onAimPoint: (point) => {
          if (!canAimRef.current) return;
          const cue = latestRef.current.snapshot.state.balls.find((ball) => ball.id === 0);
          if (!cue) return;
          const next = Math.atan2(point.y - cue.position.y, point.x - cue.position.x);
          angleRef.current = next;
          setAngle(next);
        },
        onCuePoint: (point) => {
          if (!canAimRef.current || latestRef.current.snapshot.state.phase !== "ballInHand") return;
          const valid = constrainCuePosition(point, latestRef.current.snapshot);
          if (valid) {
            cuePositionRef.current = valid;
            setCuePosition(valid);
          }
        },
        onAngleAdjust: (delta) => {
          if (!canAimRef.current) return;
          const next = angleRef.current + delta;
          angleRef.current = next;
          setAngle(next);
        },
        onShoot: (shotPower) => {
          if (!canShootRef.current) return;
          if (needsPocketRef.current && !calledPocketRef.current) {
            latestRef.current.onError("击打 8 号球前必须选择目标袋");
            return;
          }
          latestRef.current.onShoot(angleRef.current, shotPower, calledPocketRef.current);
          powerRef.current = 0;
          setPower(0);
        },
        onChargeStart: () => setCharging(true),
        onChargeCancel: () => {
          powerRef.current = 0;
          setPower(0);
          setCharging(false);
        },
        onPause: () => latestRef.current.onPause()
      });
      inputRef.current = input;
      if (chargeButtonRef.current) input.bindChargeButton(chargeButtonRef.current);
      const frame = (now: number) => {
        const delta = (now - previous) / 1000;
        previous = now;
        const currentPower = input.getChargePower();
        powerRef.current = currentPower;
        if (input.isCharging && now - lastPowerUpdate > 32) {
          setPower(currentPower);
          lastPowerUpdate = now;
        }
        renderer.update(latestRef.current.snapshot, {
          angle: angleRef.current,
          power: currentPower,
          canAim: canAimRef.current,
          cueBallPosition: cuePositionRef.current,
          calledPocket: calledPocketRef.current
        });
        renderer.render(delta);
        animation = requestAnimationFrame(frame);
      };
      animation = requestAnimationFrame(frame);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法初始化 WebGL";
      setRenderError(`3D 渲染初始化失败：${message}`);
    }
    return () => {
      cancelAnimationFrame(animation);
      inputRef.current?.destroy();
      inputRef.current = null;
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    inputRef.current?.cancelAll();
    setCalledPocket(undefined);
    setCuePosition(undefined);
    cuePositionRef.current = undefined;
  }, [state.matchId, state.shotNumber, state.currentPlayerIndex]);

  useEffect(() => {
    if (state.phase !== "aiming" && state.phase !== "ballInHand") inputRef.current?.cancelAll();
  }, [state.phase]);

  return (
    <div className="table-experience">
      <div className="table-stage" ref={mountRef}>
        {renderError && <div className="render-error" role="alert">{renderError}<small>请开启浏览器硬件加速，或换用支持 WebGL 的浏览器。</small></div>}
        <div className="stage-top-actions">
          <span className="stage-hint">拖动瞄准 · 右键/双指环绕 · 滚轮/双指缩放</span>
          <span className="angle-readout">方向 {Math.round((((angle * 180) / Math.PI) % 360 + 360) % 360)}°</span>
        </div>
      </div>
      <GameControls
        phase={state.phase}
        power={power}
        charging={charging}
        canShoot={canShoot}
        disabledReason={disabledReason}
        cameraMode={cameraMode}
        quality={quality}
        qualityPreference={qualityPreference}
        needsCalledPocket={needsCalledPocket}
        calledPocket={calledPocket}
        cuePositionReady={Boolean(cuePosition)}
        showCueConfirm={canControl && state.phase === "ballInHand"}
        breakOptions={canControl ? state.pendingBreakOptions : undefined}
        chargeButtonRef={chargeButtonRef}
        onCalledPocket={setCalledPocket}
        onConfirmCue={() => {
          if (cuePosition) onPlaceCueBall(cuePosition);
          setCuePosition(undefined);
        }}
        onCycleCamera={() => rendererRef.current?.cameraController.cycle()}
        onQuality={(preference) => {
          setQualityPreference(preference);
          rendererRef.current?.setQualityPreference(preference);
        }}
        onBreakOption={onBreakOption}
        onPause={onPause}
      />
    </div>
  );
}

function constrainCuePosition(point: Vec2, snapshot: GameSnapshot): Vec2 | null {
  const margin = BALL_RADIUS * 1.15;
  const maxX = TABLE_LENGTH / 2 - margin;
  const minX = -maxX;
  const maxY = TABLE_WIDTH / 2 - margin;
  const position = {
    x: Math.min(maxX, Math.max(minX, point.x)),
    y: Math.min(maxY, Math.max(-maxY, point.y))
  };
  if (snapshot.state.ballInHand === "kitchen") position.x = Math.min(HEAD_STRING_X - BALL_RADIUS, position.x);
  for (const ball of snapshot.state.balls) {
    if (ball.id === 0 || ball.pocketed) continue;
    if (Math.hypot(ball.position.x - position.x, ball.position.y - position.y) < BALL_RADIUS * 2.15) return null;
  }
  for (const pocket of Object.values(POCKETS)) {
    if (Math.hypot(pocket.x - position.x, pocket.y - position.y) < POCKET_RADIUS + BALL_RADIUS) return null;
  }
  return position;
}
