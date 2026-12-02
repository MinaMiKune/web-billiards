import type { RefObject } from "preact";
import { POCKET_LABELS, type BreakOption, type GamePhase, type PocketId } from "@billiards/domain";
import type { CameraMode } from "../game/CameraController";
import type { QualityPreference, RenderQuality } from "../game/TableRenderer";

interface GameControlsProps {
  phase: GamePhase;
  power: number;
  charging: boolean;
  canShoot: boolean;
  disabledReason: string;
  cameraMode: CameraMode;
  quality: RenderQuality;
  qualityPreference: QualityPreference;
  needsCalledPocket: boolean;
  calledPocket?: PocketId;
  cuePositionReady: boolean;
  showCueConfirm: boolean;
  breakOptions?: BreakOption[];
  chargeButtonRef: RefObject<HTMLButtonElement>;
  onCalledPocket: (pocket: PocketId) => void;
  onConfirmCue: () => void;
  onCycleCamera: () => void;
  onQuality: (quality: QualityPreference) => void;
  onBreakOption: (option: BreakOption) => void;
  onPause: () => void;
}

const cameraLabels: Record<CameraMode, string> = { aim: "瞄准", top: "俯视", free: "自由" };
const breakLabels: Record<BreakOption, string> = {
  accept: "接受局面",
  rerackBreaker: "重摆，我开球",
  rerackOpponent: "重摆，对方开球",
  spotEight: "8号回点，继续"
};

export function GameControls(props: GameControlsProps) {
  return (
    <div className="game-controls">
      {props.phase === "breakOption" && props.breakOptions && (
        <div className="break-options" role="group" aria-label="开球犯规选择">
          <span className="control-eyebrow">请选择开球后的处理方式</span>
          <div className="break-option-grid">
            {props.breakOptions.map((option) => (
              <button className="btn btn-small btn-outline" onClick={() => props.onBreakOption(option)}>{breakLabels[option]}</button>
            ))}
          </div>
        </div>
      )}
      {props.needsCalledPocket && props.phase === "aiming" && (
        <div className="pocket-picker" role="group" aria-label="选择8号球目标袋">
          <span className="control-eyebrow">击打 8 号球，请先选袋</span>
          <div className="pocket-grid">
            {(Object.keys(POCKET_LABELS) as PocketId[]).map((pocket) => (
              <button
                className={`pocket-choice ${props.calledPocket === pocket ? "selected" : ""}`}
                aria-pressed={props.calledPocket === pocket}
                onClick={() => props.onCalledPocket(pocket)}
              >
                {POCKET_LABELS[pocket]}
              </button>
            ))}
          </div>
        </div>
      )}
      {props.showCueConfirm && (
        <div className="cue-confirm-row">
          <span>在台面拖动自由球，避开其他球与袋口</span>
          <button className="btn btn-small btn-gold" disabled={!props.cuePositionReady} onClick={props.onConfirmCue}>确认摆球</button>
        </div>
      )}
      <div className="controls-main-row">
        <div className="control-cluster left-controls">
          <button className="icon-text-button" onClick={props.onCycleCamera} title="快捷键 C">
            <span className="control-icon">◎</span><span>{cameraLabels[props.cameraMode]}视角</span>
          </button>
          <label className="quality-select" title="自动模式会在低帧率时降档">
            <span>画质</span>
            <select value={props.qualityPreference} onChange={(event) => props.onQuality(event.currentTarget.value as QualityPreference)}>
              <option value="auto">自动{props.qualityPreference === "auto" ? ` · ${props.quality === "high" ? "高" : "低"}` : ""}</option>
              <option value="high">高</option>
              <option value="low">低</option>
            </select>
          </label>
        </div>

        <div className={`charge-wrap ${props.charging ? "is-charging" : ""}`}>
          <div className="power-track" aria-hidden="true"><span style={{ width: `${Math.round(props.power * 100)}%` }} /></div>
          <button
            ref={props.chargeButtonRef}
            className="shoot-button"
            disabled={!props.canShoot}
            aria-label="按住蓄力，松开击球"
            title="按住蓄力，松开击球（Space）"
          >
            <span className="shoot-ring" />
            <strong>{props.charging ? `${Math.round(props.power * 100)}%` : "按住蓄力"}</strong>
            <small>{props.canShoot ? "松开击球 · SPACE" : props.disabledReason}</small>
          </button>
        </div>

        <div className="control-cluster right-controls">
          <span className="fine-tune-hint">方向键<br />微调方向</span>
          <button className="icon-text-button pause-button" onClick={props.onPause} title="快捷键 Esc">
            <span className="control-icon">Ⅱ</span><span>暂停</span>
          </button>
        </div>
      </div>
    </div>
  );
}
