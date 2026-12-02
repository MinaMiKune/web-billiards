import type { Vec2 } from "@billiards/domain";
import { CameraController } from "./CameraController";
import { GestureStateMachine } from "./GestureStateMachine";

interface InputCallbacks {
  canInteract: () => boolean;
  canShoot: () => boolean;
  isBallInHand: () => boolean;
  onAimPoint: (point: Vec2) => void;
  onCuePoint: (point: Vec2) => void;
  onAngleAdjust: (delta: number) => void;
  onShoot: (power: number) => void;
  onChargeStart: () => void;
  onChargeCancel: () => void;
  onPause: () => void;
}

export class InputController {
  private gesture: GestureStateMachine;
  private charging = false;
  private chargeStartedAt = 0;
  private chargePointer: number | null = null;
  private spaceCharging = false;
  private chargeButton: HTMLButtonElement | null = null;
  private listeners: Array<{ target: EventTarget; type: string; listener: EventListener; options?: AddEventListenerOptions }> = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: CameraController,
    private readonly callbacks: InputCallbacks
  ) {
    this.gesture = new GestureStateMachine({
      onAim: callbacks.onAimPoint,
      onCueDrag: callbacks.onCuePoint,
      onOrbit: (x, y) => camera.orbit(x, y),
      onZoom: (delta) => camera.zoom(delta),
      toTablePoint: (x, y) => camera.screenToTable(x, y),
      onMultiTouch: () => {
        this.cancelCharge();
        camera.unlockAim();
      },
      onAimStart: () => camera.lockAim(),
      onAimEnd: () => camera.unlockAim()
    });
    this.listen(canvas, "pointerdown", (event) => this.pointerDown(event as PointerEvent));
    this.listen(canvas, "pointermove", (event) => this.pointerMove(event as PointerEvent));
    this.listen(canvas, "pointerup", (event) => this.pointerUp(event as PointerEvent));
    this.listen(canvas, "pointercancel", (event) => this.cancelPointer(event as PointerEvent));
    this.listen(canvas, "lostpointercapture", (event) => this.cancelPointer(event as PointerEvent));
    this.listen(canvas, "contextmenu", (event) => event.preventDefault());
    this.listen(canvas, "wheel", (event) => {
      event.preventDefault();
      camera.zoom((event as WheelEvent).deltaY);
    }, { passive: false });
    this.listen(window, "keydown", (event) => this.keyDown(event as KeyboardEvent));
    this.listen(window, "keyup", (event) => this.keyUp(event as KeyboardEvent));
    this.listen(window, "blur", () => this.cancelAll());
    this.listen(window, "orientationchange", () => this.cancelAll());
    this.listen(window, "pointerdown", (event) => {
      if (this.charging && this.chargePointer !== null && (event as PointerEvent).pointerId !== this.chargePointer) this.cancelCharge();
    }, { capture: true });
    this.listen(document, "visibilitychange", () => {
      if (document.hidden) this.cancelAll();
    });
  }

  bindChargeButton(button: HTMLButtonElement): void {
    this.chargeButton = button;
    this.listen(button, "pointerdown", (event) => {
      const pointer = event as PointerEvent;
      if (pointer.button !== 0 || !this.callbacks.canShoot()) return;
      pointer.preventDefault();
      pointer.stopPropagation();
      this.chargePointer = pointer.pointerId;
      button.setPointerCapture(pointer.pointerId);
      this.startCharge();
    });
    this.listen(button, "pointerup", (event) => {
      const pointer = event as PointerEvent;
      if (pointer.pointerId !== this.chargePointer) return;
      pointer.preventDefault();
      this.releaseCharge();
    });
    this.listen(button, "pointercancel", () => this.cancelCharge());
    this.listen(button, "lostpointercapture", () => {
      if (this.chargePointer !== null) this.cancelCharge();
    });
    this.listen(button, "contextmenu", (event) => event.preventDefault());
  }

  getChargePower(): number {
    if (!this.charging) return 0;
    return Math.min(1, Math.max(0.02, (performance.now() - this.chargeStartedAt) / 1450));
  }

  get isCharging(): boolean {
    return this.charging;
  }

  cancelAll(): void {
    this.gesture.cancel();
    this.cancelCharge();
  }

  destroy(): void {
    this.cancelAll();
    for (const { target, type, listener, options } of this.listeners) target.removeEventListener(type, listener, options);
    this.listeners = [];
    this.chargeButton = null;
  }

  private pointerDown(event: PointerEvent): void {
    if (event.button === 0 && !this.callbacks.canInteract() && event.pointerType !== "touch") return;
    event.preventDefault();
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // 某些浏览器在指针已结束时拒绝捕获，直接取消即可。
      return;
    }
    this.gesture.down(event, this.callbacks.isBallInHand());
  }

  private pointerMove(event: PointerEvent): void {
    this.gesture.move(event);
  }

  private pointerUp(event: PointerEvent): void {
    this.gesture.up(event);
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
  }

  private cancelPointer(event: PointerEvent): void {
    this.gesture.cancel(event);
    this.cancelCharge();
  }

  private keyDown(event: KeyboardEvent): void {
    if (isTyping(event.target)) return;
    if (event.code === "Escape") {
      event.preventDefault();
      this.cancelAll();
      this.callbacks.onPause();
      return;
    }
    if (event.code === "KeyC") {
      event.preventDefault();
      this.camera.cycle();
      return;
    }
    if (!this.callbacks.canInteract()) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.code)) {
      event.preventDefault();
      const direction = event.code === "ArrowLeft" || event.code === "ArrowUp" ? -1 : 1;
      this.callbacks.onAngleAdjust(direction * (event.shiftKey ? 0.0015 : 0.008));
      return;
    }
    if (event.code === "Space" && !event.repeat && !this.spaceCharging) {
      event.preventDefault();
      this.spaceCharging = true;
      this.startCharge();
    }
  }

  private keyUp(event: KeyboardEvent): void {
    if (event.code !== "Space" || !this.spaceCharging) return;
    event.preventDefault();
    this.spaceCharging = false;
    this.releaseCharge();
  }

  private startCharge(): void {
    if (this.charging || !this.callbacks.canShoot()) return;
    this.charging = true;
    this.chargeStartedAt = performance.now();
    this.callbacks.onChargeStart();
  }

  private releaseCharge(): void {
    if (!this.charging) return;
    const power = this.getChargePower();
    const canShoot = this.callbacks.canShoot();
    this.cancelCharge();
    if (canShoot) this.callbacks.onShoot(power);
  }

  private cancelCharge(): void {
    if (!this.charging) {
      this.chargePointer = null;
      this.spaceCharging = false;
      return;
    }
    this.charging = false;
    this.chargePointer = null;
    this.spaceCharging = false;
    this.callbacks.onChargeCancel();
  }

  private listen(target: EventTarget, type: string, listener: EventListener, options?: AddEventListenerOptions): void {
    target.addEventListener(type, listener, options);
    this.listeners.push({ target, type, listener, options });
  }
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}
