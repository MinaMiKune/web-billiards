import type { PocketId, Vec2 } from "./types";

export const TABLE_LENGTH = 2.54;
export const TABLE_WIDTH = 1.27;
export const BALL_RADIUS = 0.028575;
export const POCKET_RADIUS = 0.078;
export const HEAD_STRING_X = -TABLE_LENGTH / 4;
export const RACK_X = TABLE_LENGTH / 4;
export const FIXED_DT = 1 / 120;
export const MAX_SHOT_SPEED = 7.5;
export const STOP_SPEED = 0.018;
export const STOP_TICKS = 24;
export const MAX_SHOT_SECONDS = 35;
/** 台呢库仑摩擦：与速度无关的恒定减速（m/s²），让滚动过程稳定变慢。 */
export const TABLE_FRICTION_DECELERATION = 1.35;
export const PHYSICS_SCALE = 100;
export const PROTOCOL_VERSION = 1 as const;
export const RULESET_ID = "wpa8-common-v1" as const;

export const POCKETS: Record<PocketId, Vec2> = {
  topLeft: { x: -TABLE_LENGTH / 2, y: TABLE_WIDTH / 2 },
  topMiddle: { x: 0, y: TABLE_WIDTH / 2 },
  topRight: { x: TABLE_LENGTH / 2, y: TABLE_WIDTH / 2 },
  bottomLeft: { x: -TABLE_LENGTH / 2, y: -TABLE_WIDTH / 2 },
  bottomMiddle: { x: 0, y: -TABLE_WIDTH / 2 },
  bottomRight: { x: TABLE_LENGTH / 2, y: -TABLE_WIDTH / 2 }
};

export const POCKET_LABELS: Record<PocketId, string> = {
  topLeft: "左上袋",
  topMiddle: "中上袋",
  topRight: "右上袋",
  bottomLeft: "左下袋",
  bottomMiddle: "中下袋",
  bottomRight: "右下袋"
};
