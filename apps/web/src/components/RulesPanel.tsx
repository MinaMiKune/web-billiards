import { Modal } from "./Modal";

export function RulesPanel({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="WPA 八球通用规则" eyebrow="RULESET · WPA8-COMMON-V1" onClose={onClose} wide>
      <div className="rules-intro">本实现以常见 WPA 八球规则为基础。每次击球均由权威会话判定，客户端不会自行改判回合、犯规或胜负。</div>
      <div className="rules-grid">
        <section><h3>组别与合法目标</h3><p>开球后台面开放。开球后首个合法落袋的全色球（1–7）或花色球（9–15）确定双方组别；开放台面时不能先击 8 号。组别确定后，每杆必须先碰本组球，本组全部落袋后才可击 8 号。</p></section>
        <section><h3>开球</h3><p>合法开球须有球落袋，或至少 4 颗目标球碰库。未满足属于非法开球；对手可按局面提供的选项接受、重摆并选择开球方，或在适用时选择 8 号回点。开球落袋不等于确定组别。</p></section>
        <section><h3>继续与交换回合</h3><p>合法击入本组球可继续击球；未落袋、击入对方球或发生犯规时交换回合。开放台面时的合法首碰与落袋按权威规则处理。每杆的首次接触、库边和落袋事件都会记录。</p></section>
        <section><h3>一般犯规</h3><ul><li>白球落袋（洗袋）。</li><li>完全没有碰到目标球。</li><li>首先碰到对方组球或尚不合法的 8 号球。</li><li>合法碰球后，没有球落袋且没有任何球碰库。</li><li>球飞出球桌，或出现非法开球。</li></ul><p>一般犯规后对手获得自由球。白球落袋通常为全场自由球；开球相关局面可能限制在开球线后的 kitchen 区域，界面会明确提示。</p></section>
        <section><h3>8 号球与胜负</h3><p>清空本组后，击打 8 号前必须指定目标袋。合法将 8 号击入指定袋即获胜。提前击入 8 号、击入错误袋、击 8 号时同时犯规，均判负。认输或导致对局结束的断线也会直接结算。</p></section>
        <section><h3>自由球操作</h3><p>在台面拖动白球预览位置；有效位置不能越过开球限制线、压到其他球或落入袋口。点击“确认摆球”提交给权威会话，位置通过验证后才能瞄准击球。</p></section>
      </div>
      <div className="rules-note">规则界面与 <code>wpa8-common-v1</code> 同步。若对具体局面有疑问，以 HUD 的赛况消息及权威会话结果为准。</div>
    </Modal>
  );
}
