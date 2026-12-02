import type { Vec2 } from "@billiards/domain";

type Gesture = "idle" | "aim" | "cue" | "orbit" | "pinch";
interface TrackedPointer { x: number; y: number; button: number }

interface GestureCallbacks {
  onAim: (point: Vec2) => void;
  onCueDrag: (point: Vec2) => void;
  onOrbit: (deltaX: number, deltaY: number) => void;
  onZoom: (delta: number) => void;
  toTablePoint: (x: number, y: number) => Vec2 | null;
  onMultiTouch: () => void;
  onAimStart?: () => void;
  onAimEnd?: () => void;
}

export class GestureStateMachine {
  private pointers = new Map<number, TrackedPointer>();
  private gesture: Gesture = "idle";
  private pinchDistance = 0;
  private pinchMidpoint = { x: 0, y: 0 };

  constructor(private readonly callbacks: GestureCallbacks) {}

  down(event: PointerEvent, ballInHand: boolean): void {
    if (this.pointers.size === 0) this.gesture = "idle";
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, button: event.button });
    if (this.pointers.size === 2) {
      this.gesture = "pinch";
      this.callbacks.onMultiTouch();
      this.resetPinch();
      return;
    }
    if (this.pointers.size > 2) return;
    if (event.button === 2 || event.button === 1) {
      this.gesture = "orbit";
    } else if (event.button === 0) {
      this.gesture = ballInHand ? "cue" : "aim";
      if (this.gesture === "aim") this.callbacks.onAimStart?.();
      this.movePoint(event, this.gesture);
    }
  }

  move(event: PointerEvent): void {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) return;
    const deltaX = event.clientX - previous.x;
    const deltaY = event.clientY - previous.y;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, button: previous.button });
    if (this.gesture === "pinch" && this.pointers.size >= 2) {
      const [first, second] = [...this.pointers.values()];
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      const midpoint = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      if (this.pinchDistance > 0) this.callbacks.onZoom((this.pinchDistance - distance) * 3);
      this.callbacks.onOrbit(midpoint.x - this.pinchMidpoint.x, midpoint.y - this.pinchMidpoint.y);
      this.pinchDistance = distance;
      this.pinchMidpoint = midpoint;
      return;
    }
    if (this.gesture === "orbit") this.callbacks.onOrbit(deltaX, deltaY);
    if (this.gesture === "aim" || this.gesture === "cue") this.movePoint(event, this.gesture);
  }

  up(event: PointerEvent): void {
    const wasAim = this.gesture === "aim";
    this.pointers.delete(event.pointerId);
    if (this.pointers.size === 0) this.gesture = "idle";
    else if (this.gesture === "pinch") this.gesture = "idle";
    if (wasAim && this.gesture !== "aim") this.callbacks.onAimEnd?.();
  }

  cancel(event?: PointerEvent): void {
    const wasAim = this.gesture === "aim";
    if (event) this.pointers.delete(event.pointerId);
    else this.pointers.clear();
    this.gesture = "idle";
    this.pinchDistance = 0;
    if (wasAim) this.callbacks.onAimEnd?.();
  }

  private movePoint(event: PointerEvent, gesture: "aim" | "cue"): void {
    const point = this.callbacks.toTablePoint(event.clientX, event.clientY);
    if (!point) return;
    if (gesture === "aim") this.callbacks.onAim(point);
    else this.callbacks.onCueDrag(point);
  }

  private resetPinch(): void {
    const [first, second] = [...this.pointers.values()];
    this.pinchDistance = Math.hypot(first.x - second.x, first.y - second.y);
    this.pinchMidpoint = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  }
}
