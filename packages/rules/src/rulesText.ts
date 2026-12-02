import type { EndReason, FoulReason, PocketId } from "@billiards/domain";
import { POCKET_LABELS } from "@billiards/domain";

export const FOUL_TEXT: Record<FoulReason, string> = {
  scratch: "母球洗袋，对手获得自由球",
  noContact: "母球未碰到目标球",
  wrongFirstContact: "首碰球不合法",
  noRailAfterContact: "碰球后无球入袋且无人碰库",
  illegalBreak: "开球不合法：至少四颗目标球碰库，或有目标球入袋",
  ballOffTable: "有球飞出球桌"
};

export const END_TEXT: Record<EndReason, string> = {
  eightPotted: "合法打进8号球",
  earlyEight: "提前打进8号球",
  eightWrongPocket: "8号球进入未指定的袋口",
  eightWithFoul: "打进8号球同时犯规",
  resign: "一方认输",
  disconnect: "一方断线",
  error: "比赛因错误结束"
};

export function pocketText(pocket: PocketId): string {
  return POCKET_LABELS[pocket];
}
