import * as THREE from "three";
import {
  BALL_RADIUS,
  POCKETS,
  POCKET_RADIUS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  type GameSnapshot,
  type PocketId,
  type Vec2
} from "@billiards/domain";
import { ProceduralAssets } from "./ProceduralAssets";
import { CameraController } from "./CameraController";

export type RenderQuality = "high" | "low";
export type QualityPreference = "auto" | "high" | "low";

export interface TableRenderState {
  angle: number;
  power: number;
  canAim: boolean;
  cueBallPosition?: Vec2;
  calledPocket?: PocketId;
}

interface BallVisual {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  target: THREE.Vector3;
  pocketed: boolean;
  pocketedAt: number;
}

export class TableRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.015, 40);
  readonly cameraController: CameraController;
  private readonly assets = new ProceduralAssets();
  private readonly balls = new Map<number, BallVisual>();
  private readonly pocketRings = new Map<PocketId, THREE.Mesh>();
  private readonly cue = new THREE.Group();
  private readonly aimLine: THREE.Line;
  private readonly targetRing: THREE.Mesh;
  private readonly ghostCue: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  private readonly selectedPocket: THREE.Mesh;
  private readonly mainLight: THREE.DirectionalLight;
  private snapshot: GameSnapshot | null = null;
  private renderState: TableRenderState = { angle: 0, power: 0, canAim: false };
  private strikeAt = 0;
  private wasShooting = false;
  private quality: RenderQuality = "high";
  private preference: QualityPreference = "auto";
  private frameTime = 0;
  private frameCount = 0;
  private resizeObserver: ResizeObserver;
  private disposed = false;
  onQualityChange: ((quality: RenderQuality) => void) | null = null;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = "table-canvas";
    this.renderer.domElement.setAttribute("aria-label", "三维台球桌，拖动瞄准，使用独立蓄力按钮击球");
    this.container.appendChild(this.renderer.domElement);
    this.cameraController = new CameraController(this.camera, this.renderer.domElement);
    this.assets.cloth.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.assets.wood.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.scene.background = new THREE.Color("#07120f");
    this.scene.fog = new THREE.Fog("#07120f", 5.5, 12);

    const ambient = new THREE.HemisphereLight("#d8eee4", "#172019", 1.25);
    this.scene.add(ambient);
    this.mainLight = new THREE.DirectionalLight("#fff1d2", 3.4);
    this.mainLight.position.set(-1.6, 3.8, 1.9);
    this.mainLight.castShadow = true;
    this.mainLight.shadow.mapSize.set(2048, 2048);
    this.mainLight.shadow.camera.left = -2;
    this.mainLight.shadow.camera.right = 2;
    this.mainLight.shadow.camera.top = 1.6;
    this.mainLight.shadow.camera.bottom = -1.6;
    this.mainLight.shadow.bias = -0.0003;
    this.scene.add(this.mainLight);
    const fill = new THREE.DirectionalLight("#9bc8d8", 1.15);
    fill.position.set(2.1, 1.5, -2.4);
    this.scene.add(fill);
    const rim = new THREE.PointLight("#d8ab5f", 8, 6, 2);
    rim.position.set(0, 1.7, -1.5);
    this.scene.add(rim);

    this.buildClubTable();
    this.buildBalls();
    this.buildCue();
    this.ghostCue = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 24, 16),
      new THREE.MeshStandardMaterial({ color: "#e9fff4", transparent: true, opacity: 0.46, roughness: 0.3, depthWrite: false })
    );
    this.ghostCue.visible = false;
    this.scene.add(this.ghostCue);

    const aimGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
    this.aimLine = new THREE.Line(aimGeometry, new THREE.LineDashedMaterial({ color: "#f4df9d", dashSize: 0.055, gapSize: 0.035, transparent: true, opacity: 0.82 }));
    this.aimLine.renderOrder = 4;
    this.scene.add(this.aimLine);
    this.targetRing = new THREE.Mesh(
      new THREE.RingGeometry(BALL_RADIUS * 0.85, BALL_RADIUS * 1.18, 32),
      new THREE.MeshBasicMaterial({ color: "#f5d785", transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false })
    );
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.renderOrder = 5;
    this.scene.add(this.targetRing);
    this.selectedPocket = new THREE.Mesh(
      new THREE.TorusGeometry(POCKET_RADIUS * 1.13, 0.006, 8, 40),
      new THREE.MeshBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.95 })
    );
    this.selectedPocket.rotation.x = Math.PI / 2;
    this.selectedPocket.visible = false;
    this.scene.add(this.selectedPocket);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    this.setQualityPreference("auto");
    this.cameraController.update(1);
  }

  update(snapshot: GameSnapshot, renderState: TableRenderState): void {
    this.snapshot = snapshot;
    this.renderState = { ...renderState };
    const now = performance.now();
    const shooting = snapshot.state.phase === "shooting";
    if (shooting && !this.wasShooting) this.strikeAt = now;
    this.wasShooting = shooting;
    const activeIds = new Set(snapshot.state.balls.map((ball) => ball.id));
    for (const [id, visual] of this.balls) {
      if (!activeIds.has(id)) visual.mesh.visible = false;
    }
    for (const ball of snapshot.state.balls) {
      const visual = this.balls.get(ball.id);
      if (!visual) continue;
      visual.target.set(ball.position.x, BALL_RADIUS, ball.position.y);
      if (visual.pocketed !== ball.pocketed) {
        visual.pocketed = ball.pocketed;
        visual.pocketedAt = now;
        if (!ball.pocketed) {
          visual.mesh.visible = true;
          visual.mesh.scale.setScalar(1);
          visual.shadow.visible = this.quality === "low";
          visual.mesh.position.copy(visual.target);
        }
      }
      if (!visual.mesh.visible && !ball.pocketed) {
        visual.mesh.visible = true;
        visual.mesh.position.copy(visual.target);
        visual.mesh.scale.setScalar(1);
        visual.shadow.visible = this.quality === "low";
      }
    }
  }

  render(deltaSeconds: number): void {
    if (this.disposed) return;
    const delta = Math.min(0.05, Math.max(0.001, deltaSeconds));
    const blend = 1 - Math.exp(-delta * 22);
    const now = performance.now();
    const cueBall = this.snapshot?.state.balls.find((ball) => ball.id === 0 && !ball.pocketed);

    for (const visual of this.balls.values()) {
      if (visual.pocketed) {
        const progress = Math.min(1, (now - visual.pocketedAt) / 300);
        visual.mesh.scale.setScalar(1 - progress * 0.82);
        visual.mesh.position.y = BALL_RADIUS - progress * 0.12;
        visual.shadow.visible = false;
        if (progress >= 1) visual.mesh.visible = false;
        continue;
      }
      if (!visual.mesh.visible) continue;
      const previous = visual.mesh.position.clone();
      visual.mesh.position.lerp(visual.target, blend);
      const dx = visual.mesh.position.x - previous.x;
      const dz = visual.mesh.position.z - previous.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 0.000001) {
        const axis = new THREE.Vector3(dz, 0, -dx).normalize();
        visual.mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, distance / BALL_RADIUS));
      }
      visual.shadow.position.set(visual.mesh.position.x, 0.002, visual.mesh.position.z);
    }

    const cuePosition = cueBall ? { x: cueBall.position.x, y: cueBall.position.y } : { x: -TABLE_LENGTH / 4, y: 0 };
    this.cameraController.setAim(cuePosition, this.renderState.angle);
    this.cameraController.update(1 - Math.exp(-delta * 8));
    this.updateAim(cuePosition);
    this.updatePocketSelection();
    this.renderer.render(this.scene, this.camera);
    this.monitorPerformance(delta);
  }

  setQualityPreference(preference: QualityPreference): void {
    this.preference = preference;
    this.setQuality(preference === "low" ? "low" : "high");
    this.frameCount = 0;
    this.frameTime = 0;
  }

  get currentQuality(): RenderQuality {
    return this.quality;
  }

  dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material.dispose();
      }
    });
    this.assets.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private buildClubTable(): void {
    const clothMaterial = new THREE.MeshStandardMaterial({ map: this.assets.cloth, color: "#b8d7c8", roughness: 0.94, metalness: 0 });
    const woodMaterial = new THREE.MeshStandardMaterial({ map: this.assets.wood, color: "#d4a57d", roughness: 0.38, metalness: 0.04 });
    const cushionMaterial = new THREE.MeshStandardMaterial({ map: this.assets.cloth, color: "#82b09b", roughness: 0.86 });
    const darkMaterial = new THREE.MeshStandardMaterial({ color: "#080b0a", roughness: 0.72 });
    const brass = new THREE.MeshStandardMaterial({ color: "#c5a563", metalness: 0.72, roughness: 0.28 });

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 9), new THREE.MeshStandardMaterial({ color: "#111a17", roughness: 0.94 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.82;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const body = new THREE.Mesh(new THREE.BoxGeometry(TABLE_LENGTH + 0.3, 0.18, TABLE_WIDTH + 0.3), woodMaterial);
    body.position.y = -0.11;
    body.castShadow = body.receiveShadow = true;
    this.scene.add(body);
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(TABLE_LENGTH, 0.032, TABLE_WIDTH), clothMaterial);
    cloth.position.y = -0.016;
    cloth.receiveShadow = true;
    this.scene.add(cloth);

    const railHeight = 0.09;
    const railWidth = 0.105;
    for (const side of [-1, 1]) {
      const longRail = new THREE.Mesh(new THREE.BoxGeometry(TABLE_LENGTH + 0.14, railHeight, railWidth), woodMaterial);
      longRail.position.set(0, 0.025, side * (TABLE_WIDTH / 2 + railWidth / 2));
      longRail.castShadow = longRail.receiveShadow = true;
      this.scene.add(longRail);
      const endRail = new THREE.Mesh(new THREE.BoxGeometry(railWidth, railHeight, TABLE_WIDTH + 0.14), woodMaterial);
      endRail.position.set(side * (TABLE_LENGTH / 2 + railWidth / 2), 0.025, 0);
      endRail.castShadow = endRail.receiveShadow = true;
      this.scene.add(endRail);
    }

    const segmentLength = TABLE_LENGTH / 2 - POCKET_RADIUS * 1.25;
    for (const zSide of [-1, 1]) {
      for (const xSide of [-1, 1]) {
        const cushion = new THREE.Mesh(new THREE.BoxGeometry(segmentLength, 0.055, 0.048), cushionMaterial);
        cushion.position.set(xSide * (TABLE_LENGTH / 4 + POCKET_RADIUS * 0.28), 0.027, zSide * (TABLE_WIDTH / 2 - 0.012));
        cushion.castShadow = true;
        this.scene.add(cushion);
      }
    }
    for (const xSide of [-1, 1]) {
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.055, TABLE_WIDTH - POCKET_RADIUS * 2.2), cushionMaterial);
      cushion.position.set(xSide * (TABLE_LENGTH / 2 - 0.012), 0.027, 0);
      cushion.castShadow = true;
      this.scene.add(cushion);
    }

    for (const [id, position] of Object.entries(POCKETS) as [PocketId, Vec2][]) {
      const pocket = new THREE.Mesh(new THREE.CylinderGeometry(POCKET_RADIUS, POCKET_RADIUS * 0.75, 0.105, 36), darkMaterial);
      pocket.position.set(position.x, -0.035, position.y);
      this.scene.add(pocket);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(POCKET_RADIUS * 0.98, 0.008, 8, 40), brass);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(position.x, 0.009, position.y);
      this.pocketRings.set(id, ring);
      this.scene.add(ring);
    }

    for (const x of [-0.95, -0.64, -0.32, 0.32, 0.64, 0.95]) {
      for (const side of [-1, 1]) {
        const sight = new THREE.Mesh(new THREE.OctahedronGeometry(0.012, 0), brass);
        sight.scale.y = 0.25;
        sight.position.set(x, 0.073, side * (TABLE_WIDTH / 2 + 0.052));
        this.scene.add(sight);
      }
    }
    for (const xSide of [-1, 1]) {
      for (const z of [-0.32, 0, 0.32]) {
        const sight = new THREE.Mesh(new THREE.OctahedronGeometry(0.012, 0), brass);
        sight.scale.y = 0.25;
        sight.position.set(xSide * (TABLE_LENGTH / 2 + 0.052), 0.073, z);
        this.scene.add(sight);
      }
    }

    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.16), woodMaterial);
        leg.position.set(x * (TABLE_LENGTH / 2 - 0.12), -0.48, z * (TABLE_WIDTH / 2 - 0.06));
        leg.castShadow = true;
        this.scene.add(leg);
      }
    }
  }

  private buildBalls(): void {
    for (let id = 0; id <= 15; id += 1) {
      const material = new THREE.MeshStandardMaterial({ map: this.assets.ballTexture(id), roughness: 0.2, metalness: 0.02 });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 32, 22), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.position.set(0, BALL_RADIUS, 0);
      this.scene.add(mesh);
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(BALL_RADIUS * 3.2, BALL_RADIUS * 3.2),
        new THREE.MeshBasicMaterial({ map: this.assets.blobShadow, transparent: true, depthWrite: false, opacity: 0.75 })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.visible = false;
      this.scene.add(shadow);
      this.balls.set(id, { mesh, shadow, target: mesh.position.clone(), pocketed: false, pocketedAt: 0 });
    }
  }

  private buildCue(): void {
    const shaftMaterial = new THREE.MeshStandardMaterial({ color: "#d9b984", roughness: 0.36 });
    const buttMaterial = new THREE.MeshStandardMaterial({ map: this.assets.wood, color: "#7a4b34", roughness: 0.3 });
    const wrapMaterial = new THREE.MeshStandardMaterial({ color: "#17251f", roughness: 0.75 });
    const tipMaterial = new THREE.MeshStandardMaterial({ color: "#377d82", roughness: 0.8 });
    const addPart = (length: number, radiusTop: number, radiusBottom: number, y: number, material: THREE.Material) => {
      const part = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 16), material);
      part.position.y = y;
      part.castShadow = true;
      this.cue.add(part);
    };
    addPart(0.82, 0.006, 0.009, -0.43, shaftMaterial);
    addPart(0.52, 0.009, 0.013, -1.1, buttMaterial);
    addPart(0.25, 0.0125, 0.013, -1.0, wrapMaterial);
    addPart(0.018, 0.0058, 0.006, -0.009, tipMaterial);
    this.cue.visible = false;
    this.scene.add(this.cue);
  }

  private updateAim(cuePosition: Vec2): void {
    const state = this.snapshot?.state;
    const shooting = state?.phase === "shooting";
    const strikeElapsed = shooting ? performance.now() - this.strikeAt : Number.POSITIVE_INFINITY;
    // 出杆瞬间保留约 180ms 的击打动画，随后隐藏球杆，避免"凭空消失"。
    const striking = shooting && strikeElapsed < 180;
    const show = Boolean(this.renderState.canAim && cueBallVisible(state?.balls ?? []) && state?.phase !== "shooting" && state?.phase !== "paused" && state?.phase !== "gameOver") || striking;
    this.cue.visible = show;
    this.aimLine.visible = show && !striking;
    this.targetRing.visible = show && !striking;
    this.ghostCue.visible = Boolean(this.renderState.cueBallPosition && state?.phase === "ballInHand");
    if (this.renderState.cueBallPosition) {
      this.ghostCue.position.set(this.renderState.cueBallPosition.x, BALL_RADIUS, this.renderState.cueBallPosition.y);
    }
    if (!show) return;

    const direction = new THREE.Vector3(Math.cos(this.renderState.angle), 0, Math.sin(this.renderState.angle));
    // 蓄力时球杆后拉；击球瞬间沿击球方向快速前送。
    const pullBack = striking ? -0.08 * (1 - strikeElapsed / 180) : this.renderState.power * 0.26;
    this.cue.position.set(cuePosition.x, BALL_RADIUS * 1.04, cuePosition.y).addScaledVector(direction, -(BALL_RADIUS + 0.018 + pullBack));
    this.cue.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);

    if (striking) return;
    const hitDistance = this.calculateAimDistance(cuePosition, this.renderState.angle);
    const start = new THREE.Vector3(cuePosition.x, 0.006, cuePosition.y);
    const end = start.clone().addScaledVector(direction, hitDistance);
    this.aimLine.geometry.setFromPoints([start, end]);
    this.aimLine.computeLineDistances();
    this.targetRing.position.copy(end);
    this.targetRing.position.y = 0.008;
  }

  private calculateAimDistance(origin: Vec2, angle: number): number {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let distance = 4;
    if (dx > 0.0001) distance = Math.min(distance, (TABLE_LENGTH / 2 - BALL_RADIUS - origin.x) / dx);
    if (dx < -0.0001) distance = Math.min(distance, (-TABLE_LENGTH / 2 + BALL_RADIUS - origin.x) / dx);
    if (dy > 0.0001) distance = Math.min(distance, (TABLE_WIDTH / 2 - BALL_RADIUS - origin.y) / dy);
    if (dy < -0.0001) distance = Math.min(distance, (-TABLE_WIDTH / 2 + BALL_RADIUS - origin.y) / dy);
    for (const ball of this.snapshot?.state.balls ?? []) {
      if (ball.id === 0 || ball.pocketed) continue;
      const rx = ball.position.x - origin.x;
      const ry = ball.position.y - origin.y;
      const projection = rx * dx + ry * dy;
      if (projection <= 0) continue;
      const perpendicularSquared = rx * rx + ry * ry - projection * projection;
      const combined = BALL_RADIUS * 2;
      if (perpendicularSquared > combined * combined) continue;
      distance = Math.min(distance, projection - Math.sqrt(Math.max(0, combined * combined - perpendicularSquared)));
    }
    return Math.max(BALL_RADIUS, distance);
  }

  private updatePocketSelection(): void {
    const pocket = this.renderState.calledPocket;
    this.selectedPocket.visible = Boolean(pocket && this.renderState.canAim);
    if (pocket) {
      const position = POCKETS[pocket];
      this.selectedPocket.position.set(position.x, 0.025, position.y);
      this.selectedPocket.rotation.z = performance.now() * 0.0005;
    }
  }

  private setQuality(quality: RenderQuality): void {
    this.quality = quality;
    const dpr = Math.min(window.devicePixelRatio || 1, quality === "high" ? 1.75 : 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = quality === "high";
    this.mainLight.castShadow = quality === "high";
    for (const visual of this.balls.values()) {
      visual.mesh.castShadow = quality === "high";
      visual.shadow.visible = quality === "low" && visual.mesh.visible && !visual.pocketed;
    }
    this.resize();
    this.onQualityChange?.(quality);
  }

  private monitorPerformance(delta: number): void {
    if (this.preference !== "auto" || this.quality === "low") return;
    this.frameTime += delta;
    this.frameCount += 1;
    if (this.frameCount < 150) return;
    if (this.frameTime / this.frameCount > 0.027) this.setQuality("low");
    this.frameCount = 0;
    this.frameTime = 0;
  }

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.cameraController.resize(width, height);
  }
}

function cueBallVisible(balls: { id: number; pocketed: boolean }[]): boolean {
  return balls.some((ball) => ball.id === 0 && !ball.pocketed);
}
