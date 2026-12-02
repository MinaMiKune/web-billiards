import * as THREE from "three";
import { TABLE_LENGTH, TABLE_WIDTH, type Vec2 } from "@billiards/domain";

export type CameraMode = "aim" | "top" | "free";

export class CameraController {
  private mode: CameraMode = "aim";
  private cue: Vec2 = { x: -TABLE_LENGTH / 4, y: 0 };
  private angle = 0;
  private desiredPosition = new THREE.Vector3(0, 2.8, 2.2);
  private desiredTarget = new THREE.Vector3();
  private lookTarget = new THREE.Vector3();
  private theta = Math.PI / 2;
  private phi = 0.72;
  private distance = 3.25;
  private aspect = 1;
  private raycaster = new THREE.Raycaster();
  private tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private aimLocked = false;
  private lockedPosition = new THREE.Vector3();
  private lockedTarget = new THREE.Vector3();
  onModeChange: ((mode: CameraMode) => void) | null = null;

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly element: HTMLElement) {
    this.camera.position.copy(this.desiredPosition);
    this.camera.lookAt(0, 0, 0);
  }

  get currentMode(): CameraMode {
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.onModeChange?.(mode);
  }

  cycle(): void {
    const modes: CameraMode[] = ["aim", "top", "free"];
    this.setMode(modes[(modes.indexOf(this.mode) + 1) % modes.length]);
  }

  setAim(cue: Vec2, angle: number): void {
    this.cue = { ...cue };
    this.angle = angle;
  }

  /**
   * 瞄准拖动期间锁定相机。若不锁定，"角度→相机移动→射线拾取结果变化→角度跳变"
   * 会形成反馈环，导致视角乱转。
   */
  lockAim(): void {
    if (this.aimLocked) return;
    this.aimLocked = true;
    this.lockedPosition.copy(this.camera.position);
    this.lockedTarget.copy(this.lookTarget);
  }

  unlockAim(): void {
    this.aimLocked = false;
  }

  resize(width: number, height: number): void {
    this.aspect = Math.max(0.25, width / Math.max(1, height));
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  orbit(deltaX: number, deltaY: number): void {
    if (this.mode !== "free") this.setMode("free");
    this.theta -= deltaX * 0.006;
    this.phi = THREE.MathUtils.clamp(this.phi + deltaY * 0.005, 0.16, Math.PI / 2 - 0.06);
  }

  zoom(delta: number): void {
    this.distance = THREE.MathUtils.clamp(this.distance * Math.exp(delta * 0.001), 1.25, 6.5);
  }

  update(smoothing = 1): void {
    if (this.aimLocked) {
      // 拖动瞄准期间保持相机静止，避免射线拾取与相机跟随互相干扰。
      this.desiredPosition.copy(this.lockedPosition);
      this.desiredTarget.copy(this.lockedTarget);
    } else if (this.mode === "aim") {
      const direction = new THREE.Vector3(Math.cos(this.angle), 0, Math.sin(this.angle));
      const portrait = this.aspect < 0.9;
      const distance = portrait ? 1.48 : 1.08;
      const height = portrait ? 0.94 : 0.48;
      this.desiredPosition.set(this.cue.x, 0, this.cue.y).addScaledVector(direction, -distance);
      this.desiredPosition.y = height;
      this.desiredTarget.set(this.cue.x, 0.025, this.cue.y).addScaledVector(direction, portrait ? 0.28 : 0.46);
    } else if (this.mode === "top") {
      const verticalFov = THREE.MathUtils.degToRad(this.camera.fov);
      const fitWidth = (TABLE_LENGTH + 0.48) / (2 * Math.tan(verticalFov / 2) * this.aspect);
      const fitHeight = (TABLE_WIDTH + 0.48) / (2 * Math.tan(verticalFov / 2));
      const distance = Math.max(2.25, fitWidth, fitHeight) * 1.08;
      this.desiredPosition.set(0, distance, 0.001);
      this.desiredTarget.set(0, 0, 0);
    } else {
      const responsiveDistance = this.distance * (this.aspect < 0.8 ? 1.22 : 1);
      this.desiredPosition.set(
        responsiveDistance * Math.sin(this.phi) * Math.cos(this.theta),
        responsiveDistance * Math.cos(this.phi),
        responsiveDistance * Math.sin(this.phi) * Math.sin(this.theta)
      );
      this.desiredTarget.set(0, -0.04, 0);
    }
    const factor = smoothing >= 1 ? 1 : 1 - Math.pow(1 - smoothing, 2);
    this.camera.position.lerp(this.desiredPosition, factor);
    this.lookTarget.lerp(this.desiredTarget, factor);
    this.camera.lookAt(this.lookTarget);
  }

  screenToTable(clientX: number, clientY: number): Vec2 | null {
    const bounds = this.element.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((clientX - bounds.left) / bounds.width) * 2 - 1,
      -((clientY - bounds.top) / bounds.height) * 2 + 1
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const intersection = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.tablePlane, intersection)) return null;
    return { x: intersection.x, y: intersection.z };
  }
}
