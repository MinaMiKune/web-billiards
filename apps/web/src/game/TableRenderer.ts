import * as THREE from "three";
import {
  BALL_RADIUS,
  POCKETS,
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
  velocity: THREE.Vector2;
  updatedAt: number;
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
      visual.velocity.set(ball.velocity.x, ball.velocity.y);
      visual.updatedAt = now;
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
      // 按最近一次物理速度前推快照目标：减速过程会平滑呈现，而非"匀速追点然后突然停"。
      const extrapolate = Math.min(0.08, Math.max(0, (now - visual.updatedAt) / 1000));
      visual.mesh.position.x += (visual.target.x + visual.velocity.x * extrapolate - visual.mesh.position.x) * blend;
      visual.mesh.position.z += (visual.target.z + visual.velocity.y * extrapolate - visual.mesh.position.z) * blend;
      visual.mesh.position.y += (visual.target.y - visual.mesh.position.y) * blend;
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
    const L = TABLE_LENGTH;
    const W = TABLE_WIDTH;
    const halfL = L / 2;
    const halfW = W / 2;
    const bedY = 0;
    const floorY = -0.76;
    // WPA: 库边鼻线高为球径 63.5%；库边含胶宽 10–19cm；角袋口 4.5in，中袋口 5in。
    const cushionNoseHeight = BALL_RADIUS * 2 * 0.635;
    const cushionFaceWidth = 0.052;
    const woodRailWidth = 0.105;
    const railHeight = 0.088;
    const cornerGap = 0.082;
    const sideGap = 0.065;
    const cornerPocketRadius = 0.066;
    const sidePocketRadius = 0.058;

    const clothMaterial = new THREE.MeshStandardMaterial({ map: this.assets.cloth, color: "#b8d7c8", roughness: 0.94, metalness: 0 });
    const cushionMaterial = new THREE.MeshStandardMaterial({ map: this.assets.cloth, color: "#7fb49d", roughness: 0.82, metalness: 0 });
    const woodMaterial = new THREE.MeshStandardMaterial({ map: this.assets.wood, color: "#c8956c", roughness: 0.42, metalness: 0.03 });
    const darkWoodMaterial = new THREE.MeshStandardMaterial({ map: this.assets.wood, color: "#6e4229", roughness: 0.52, metalness: 0.02 });
    const metalMaterial = new THREE.MeshStandardMaterial({ color: "#c5a563", metalness: 0.75, roughness: 0.25 });
    const pocketMaterial = new THREE.MeshStandardMaterial({ color: "#0d0f0e", roughness: 0.85, metalness: 0.05 });

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 11), new THREE.MeshStandardMaterial({ color: "#0f1714", roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = floorY;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // 桌腿（含脚垫）
    const legHeight = 0.52;
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, legHeight, 0.17), darkWoodMaterial);
        leg.position.set(x * (halfL - 0.18), floorY + legHeight / 2, z * (halfW - 0.08));
        leg.castShadow = true;
        leg.receiveShadow = true;
        this.scene.add(leg);
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.04, 0.21), darkWoodMaterial);
        foot.position.set(x * (halfL - 0.18), floorY + 0.02, z * (halfW - 0.08));
        this.scene.add(foot);
      }
    }

    // 柜体 + 石板 + 台呢
    const outerL = L + 2 * (cushionFaceWidth + woodRailWidth);
    const outerW = W + 2 * (cushionFaceWidth + woodRailWidth);
    const body = new THREE.Mesh(new THREE.BoxGeometry(outerL - 0.02, 0.17, outerW - 0.02), darkWoodMaterial);
    body.position.y = -0.01 - 0.085;
    body.castShadow = body.receiveShadow = true;
    this.scene.add(body);
    const apron = new THREE.Mesh(new THREE.BoxGeometry(outerL + 0.01, 0.06, outerW + 0.01), woodMaterial);
    apron.position.y = -0.03;
    apron.castShadow = apron.receiveShadow = true;
    this.scene.add(apron);
    const slate = new THREE.Mesh(new THREE.BoxGeometry(L + 2 * cushionFaceWidth, 0.024, W + 2 * cushionFaceWidth), new THREE.MeshStandardMaterial({ color: "#2a2f2d", roughness: 0.8 }));
    slate.position.y = -0.013;
    slate.receiveShadow = true;
    this.scene.add(slate);
    const cloth = new THREE.Mesh(new THREE.BoxGeometry(L + 2 * cushionFaceWidth, 0.012, W + 2 * cushionFaceWidth), clothMaterial);
    cloth.position.y = bedY - 0.0055;
    cloth.receiveShadow = true;
    this.scene.add(cloth);

    // 六段库边：每长边两段（角袋与中袋之间）、每短边一段，袋口处留空避免穿模。
    const buildLongRail = (zSide: number, xSide: number) => {
      const start = xSide > 0 ? sideGap : -(halfL - cornerGap);
      const end = xSide > 0 ? halfL - cornerGap : -sideGap;
      const length = end - start;
      const cx = (start + end) / 2;
      const railZ = zSide * (halfW + cushionFaceWidth + woodRailWidth / 2);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(length, railHeight, woodRailWidth), woodMaterial);
      rail.position.set(cx, railHeight / 2, railZ);
      rail.castShadow = rail.receiveShadow = true;
      this.scene.add(rail);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(length, 0.018, woodRailWidth + 0.02), darkWoodMaterial);
      cap.position.set(cx, railHeight + 0.009, railZ);
      cap.castShadow = true;
      this.scene.add(cap);
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(length, cushionNoseHeight, cushionFaceWidth), cushionMaterial);
      cushion.position.set(cx, cushionNoseHeight / 2, zSide * (halfW + cushionFaceWidth / 2));
      cushion.castShadow = cushion.receiveShadow = true;
      this.scene.add(cushion);
      const nose = new THREE.Mesh(new THREE.BoxGeometry(length, cushionNoseHeight * 0.55, 0.012), cushionMaterial);
      nose.position.set(cx, cushionNoseHeight * 0.72, zSide * (halfW - 0.004));
      nose.castShadow = true;
      this.scene.add(nose);
    };
    for (const zSide of [-1, 1]) for (const xSide of [-1, 1]) buildLongRail(zSide, xSide);

    const buildShortRail = (xSide: number) => {
      const start = -(halfW - cornerGap);
      const end = halfW - cornerGap;
      const length = end - start;
      const railX = xSide * (halfL + cushionFaceWidth + woodRailWidth / 2);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(woodRailWidth, railHeight, length), woodMaterial);
      rail.position.set(railX, railHeight / 2, 0);
      rail.castShadow = rail.receiveShadow = true;
      this.scene.add(rail);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(woodRailWidth + 0.02, 0.018, length), darkWoodMaterial);
      cap.position.set(railX, railHeight + 0.009, 0);
      cap.castShadow = true;
      this.scene.add(cap);
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(cushionFaceWidth, cushionNoseHeight, length), cushionMaterial);
      cushion.position.set(xSide * (halfL + cushionFaceWidth / 2), cushionNoseHeight / 2, 0);
      cushion.castShadow = cushion.receiveShadow = true;
      this.scene.add(cushion);
      const nose = new THREE.Mesh(new THREE.BoxGeometry(0.012, cushionNoseHeight * 0.55, length), cushionMaterial);
      nose.position.set(xSide * (halfL - 0.004), cushionNoseHeight * 0.72, 0);
      nose.castShadow = true;
      this.scene.add(nose);
    };
    for (const xSide of [-1, 1]) buildShortRail(xSide);

    // 六个球袋：袋口黄铜圈 + 深色袋斗，尺寸贴近 WPA 袋口规格
    for (const [id, position] of Object.entries(POCKETS) as [PocketId, Vec2][]) {
      const isCorner = Math.abs(position.x) > 0.1;
      const radius = isCorner ? cornerPocketRadius : sidePocketRadius;
      const throat = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.82, 0.17, 28), pocketMaterial);
      throat.position.set(position.x, -0.07, position.y);
      this.scene.add(throat);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.008, 0.007, 8, 36), metalMaterial);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(position.x, 0.006, position.y);
      this.pocketRings.set(id, rim);
      this.scene.add(rim);
      const casting = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.017, 0.011, 8, 36), pocketMaterial);
      casting.rotation.x = Math.PI / 2;
      casting.position.set(position.x, -0.002, position.y);
      this.scene.add(casting);
    }

    // 18 颗钻石点：每长边 6 颗、每短边 3 颗，间距 12.5 英寸
    const diamondGeo = new THREE.OctahedronGeometry(0.011, 0);
    const diamondY = railHeight + 0.021;
    for (const x of [-0.9525, -0.635, -0.3175, 0.3175, 0.635, 0.9525]) {
      for (const zSide of [-1, 1]) {
        const d = new THREE.Mesh(diamondGeo, metalMaterial);
        d.scale.y = 0.28;
        d.position.set(x, diamondY, zSide * (halfW + cushionFaceWidth + woodRailWidth / 2));
        this.scene.add(d);
      }
    }
    for (const z of [-0.3175, 0, 0.3175]) {
      for (const xSide of [-1, 1]) {
        const d = new THREE.Mesh(diamondGeo, metalMaterial);
        d.scale.y = 0.28;
        d.position.set(xSide * (halfL + cushionFaceWidth + woodRailWidth / 2), diamondY, z);
        this.scene.add(d);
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
      this.balls.set(id, { mesh, shadow, target: mesh.position.clone(), velocity: new THREE.Vector2(), updatedAt: 0, pocketed: false, pocketedAt: 0 });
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
