import { useState } from "preact/hooks";
import { audioEngine } from "../audio/AudioEngine";
import { haptics } from "../audio/Haptics";
import { Modal } from "./Modal";

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [music, setMusic] = useState(audioEngine.musicVolume);
  const [effects, setEffects] = useState(audioEngine.effectsVolume);
  const [vibration, setVibration] = useState(haptics.enabled);
  return (
    <Modal title="氛围与触感" eyebrow="CLUB PREFERENCES" onClose={onClose}>
      <div className="settings-list">
        <label><span><strong>背景音乐</strong><small>轻量合成的俱乐部循环音乐</small></span><input type="range" min="0" max="1" step="0.01" value={music} onInput={async (event) => { await audioEngine.unlock(); const value = Number(event.currentTarget.value); setMusic(value); audioEngine.setMusicVolume(value); }} /><b>{Math.round(music * 100)}%</b></label>
        <label><span><strong>击球与音效</strong><small>击球、碰撞、库边、落袋和 UI</small></span><input type="range" min="0" max="1" step="0.01" value={effects} onInput={async (event) => { await audioEngine.unlock(); const value = Number(event.currentTarget.value); setEffects(value); audioEngine.setEffectsVolume(value); audioEngine.ui(); }} /><b>{Math.round(effects * 100)}%</b></label>
        <label className="toggle-setting"><span><strong>触感反馈</strong><small>支持的移动设备上，击球与碰撞短震动</small></span><input type="checkbox" checked={vibration} onChange={(event) => { const value = event.currentTarget.checked; setVibration(value); haptics.setEnabled(value); }} /><i /></label>
      </div>
      <p className="storage-note">浏览器要求首次用户手势后才能播放声音。若设备不支持音频或振动，相关功能会静默降级，不影响对局。</p>
    </Modal>
  );
}
