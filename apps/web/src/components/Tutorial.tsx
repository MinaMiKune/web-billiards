import { Modal } from "./Modal";

export function Tutorial({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="从第一杆开始" eyebrow="CLUB ACADEMY · 完整操作教程" onClose={onClose} wide>
      <div className="tutorial-steps">
        <section><span className="step-number">01</span><div><h3>瞄准，不要急着出杆</h3><p>在球桌上按住左键或单指拖动，只会调整白球瞄准线，不会直接击球。方向键可细调，按住 Shift 再按方向键可更精细调整。</p></div></section>
        <section><span className="step-number">02</span><div><h3>独立蓄力，松开出杆</h3><p>按住画面下方的“按住蓄力”按钮或键盘 Space，力量会从低到高增加；松开即提交击球。台面拖动与蓄力完全分离，不会误触出杆。</p></div></section>
        <section><span className="step-number">03</span><div><h3>切换适合你的视角</h3><p>按 C 或点击视角按钮，在瞄准、俯视、自由视角间切换。右键拖动可环绕，滚轮缩放；触屏使用双指拖动环绕、双指捏合缩放。横竖屏会自动调整取景。</p></div></section>
        <section><span className="step-number">04</span><div><h3>自由球与 8 号选袋</h3><p>获得自由球时，在台面拖动半透明白球，确认无重叠后点击“确认摆球”。轮到合法的 8 号球时，先从六个袋口按钮中指定目标袋，再蓄力击球。</p></div></section>
        <section><span className="step-number">05</span><div><h3>暂停、取消与联机</h3><p>Esc 打开暂停菜单。在线对局可能向对方发送暂停请求，需对方同意。P2P 房主负责权威计算，直连失败会自动转为 WS 中继。</p></div></section>
      </div>
      <div className="safety-controls"><h3>安全取消</h3><p>出现第二根手指、指针被系统取消、丢失 pointer capture、窗口失焦、页面隐藏或屏幕旋转时，当前手势与蓄力会安全取消，不会在恢复时突然击球。击球提交后，需等待所有球静止。</p></div>
      <div className="shortcut-grid"><span><kbd>Space</kbd> 按住 / 松开击球</span><span><kbd>←</kbd><kbd>→</kbd> 微调方向</span><span><kbd>Shift</kbd> 精细调整</span><span><kbd>C</kbd> 切换相机</span><span><kbd>Esc</kbd> 暂停</span><span><kbd>右键</kbd> 环绕视角</span></div>
    </Modal>
  );
}
