import * as THREE from "three";

const BALL_COLORS = [
  "#f4f1df", "#e4b62e", "#275da8", "#c73b32", "#68408e", "#df7528", "#23704d", "#7b2025",
  "#111514", "#e4b62e", "#275da8", "#c73b32", "#68408e", "#df7528", "#23704d", "#7b2025"
];

function canvasTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建程序化纹理");
  draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createClothTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(512, 512, (context) => {
    context.fillStyle = "#17634f";
    context.fillRect(0, 0, 512, 512);
    const image = context.getImageData(0, 0, 512, 512);
    let seed = 9137;
    for (let index = 0; index < image.data.length; index += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = ((seed >>> 24) / 255 - 0.5) * 18;
      image.data[index] = Math.max(0, image.data[index] + noise * 0.35);
      image.data[index + 1] = Math.max(0, image.data[index + 1] + noise);
      image.data[index + 2] = Math.max(0, image.data[index + 2] + noise * 0.7);
    }
    context.putImageData(image, 0, 0);
    context.globalAlpha = 0.055;
    context.strokeStyle = "#d8f3df";
    for (let line = 0; line < 512; line += 3) {
      context.beginPath();
      context.moveTo(0, line);
      context.lineTo(512, line + 1);
      context.stroke();
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(5, 3);
  return texture;
}

export function createWoodTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(768, 256, (context) => {
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "#3c1d12");
    gradient.addColorStop(0.45, "#6f3921");
    gradient.addColorStop(1, "#2d150e");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 768, 256);
    let seed = 4201;
    for (let line = 0; line < 115; line += 1) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const y = (seed % 25600) / 100;
      context.strokeStyle = line % 3 === 0 ? "rgba(12,4,2,.24)" : "rgba(236,151,87,.09)";
      context.lineWidth = 0.5 + (seed % 17) / 10;
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x <= 768; x += 24) {
        context.lineTo(x, y + Math.sin(x * 0.022 + line) * (2 + (line % 5)));
      }
      context.stroke();
    }
    for (let knot = 0; knot < 8; knot += 1) {
      context.strokeStyle = "rgba(24,7,3,.18)";
      context.beginPath();
      context.ellipse((knot * 137 + 80) % 768, (knot * 67 + 32) % 256, 44, 8, 0, 0, Math.PI * 2);
      context.stroke();
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  return texture;
}

export function createBallTexture(ballId: number): THREE.CanvasTexture {
  return canvasTexture(512, 256, (context) => {
    const color = BALL_COLORS[ballId] ?? "#ffffff";
    const striped = ballId >= 9;
    context.fillStyle = striped || ballId === 0 ? "#eeeadd" : color;
    context.fillRect(0, 0, 512, 256);
    if (striped) {
      context.fillStyle = color;
      context.fillRect(0, 53, 512, 150);
    }
    if (ballId > 0) {
      for (const x of [128, 384]) {
        context.beginPath();
        context.arc(x, 128, 37, 0, Math.PI * 2);
        context.fillStyle = "#f7f4e9";
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = "rgba(0,0,0,.18)";
        context.stroke();
        context.fillStyle = "#111";
        context.font = `700 ${ballId > 9 ? 39 : 45}px Arial, sans-serif`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(String(ballId), x, 132);
      }
    } else {
      context.fillStyle = "rgba(155,32,27,.6)";
      for (const [x, y] of [[90, 80], [310, 166], [450, 72]]) {
        context.beginPath();
        context.arc(x, y, 4, 0, Math.PI * 2);
        context.fill();
      }
    }
    const shine = context.createLinearGradient(0, 0, 0, 256);
    shine.addColorStop(0, "rgba(255,255,255,.18)");
    shine.addColorStop(0.45, "rgba(255,255,255,0)");
    shine.addColorStop(1, "rgba(0,0,0,.14)");
    context.fillStyle = shine;
    context.fillRect(0, 0, 512, 256);
  });
}

export function createBlobShadowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (context) => {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, "rgba(0,0,0,.48)");
    gradient.addColorStop(0.5, "rgba(0,0,0,.22)");
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  });
}

export class ProceduralAssets {
  readonly cloth = createClothTexture();
  readonly wood = createWoodTexture();
  readonly blobShadow = createBlobShadowTexture();
  private ballTextures = new Map<number, THREE.CanvasTexture>();

  ballTexture(id: number): THREE.CanvasTexture {
    let texture = this.ballTextures.get(id);
    if (!texture) {
      texture = createBallTexture(id);
      this.ballTextures.set(id, texture);
    }
    return texture;
  }

  dispose(): void {
    this.cloth.dispose();
    this.wood.dispose();
    this.blobShadow.dispose();
    for (const texture of this.ballTextures.values()) texture.dispose();
    this.ballTextures.clear();
  }
}
