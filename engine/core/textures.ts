import * as THREE from 'three';
import { tileFbm2, tileNoise2, hash3, seededRandom } from './noise';

// All textures are generated as DataTextures so the same code runs on web
// (WebGL2) and on Android through expo-gl, which has no 2D canvas.

type Pixel = (u: number, v: number, x: number, y: number) => [number, number, number, number?];

const cache = new Map<string, THREE.Texture>();

export function makeTexture(
  key: string,
  size: number,
  fn: Pixel,
  opts: { srgb?: boolean; repeat?: [number, number]; clampEdges?: boolean } = {}
): THREE.DataTexture {
  const cached = cache.get(key) as THREE.DataTexture | undefined;
  if (cached) return cached;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 1] = fn(x / size, y / size, x, y);
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, r * 255));
      data[i + 1] = Math.max(0, Math.min(255, g * 255));
      data[i + 2] = Math.max(0, Math.min(255, b * 255));
      data[i + 3] = Math.max(0, Math.min(255, a * 255));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = opts.clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  if (opts.srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  tex.needsUpdate = true;
  cache.set(key, tex);
  return tex;
}

/** Converts a tileable height function into a tangent-space normal map. */
export function normalFromHeight(
  key: string,
  size: number,
  height: (u: number, v: number) => number,
  strength: number
): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  return makeTexture(key, size, (_u, _v, x, y) => {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
    const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    return [(-dx / l) * 0.5 + 0.5, (-dy / l) * 0.5 + 0.5, 1 / l * 0.5 + 0.5, 1];
  });
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const hex = (c: string): [number, number, number] => {
  const col = new THREE.Color(c);
  return [col.r, col.g, col.b];
};

// ---------------------------------------------------------------- Wood floor
const PLANKS = 6;
function plankInfo(u: number, v: number) {
  const row = Math.floor(v * PLANKS);
  const offset = hash3(row, 3, 7) * 0.7;
  const along = u + offset;
  const seg = Math.floor(along * 1.5);
  const id = row * 31 + seg;
  const lu = (along * 1.5) % 1;
  const lv = (v * PLANKS) % 1;
  return { id, lu, lv };
}
function woodHeight(u: number, v: number) {
  const { lu, lv } = plankInfo(u, v);
  const gapV = Math.min(lv, 1 - lv) < 0.025 ? 0 : 1;
  const gapU = Math.min(lu, 1 - lu) < 0.006 ? 0 : 1;
  return gapV * gapU * (0.85 + 0.15 * tileFbm2(u * 64, v * 6, 64, 3, 5));
}
export function woodFloor() {
  const base = hex('#9a6a43');
  const map = makeTexture(
    'wood-albedo',
    512,
    (u, v) => {
      const { id, lu, lv } = plankInfo(u, v);
      const tone = hash3(id, 1, 2);
      const grain = tileFbm2(u * 48 + id * 3.1, v * 5, 48, 4, id % 9);
      const rings = 0.5 + 0.5 * Math.sin((v * PLANKS * 14 + grain * 6 + hash3(id, 9, 9) * 20) * Math.PI);
      const k = 0.72 + tone * 0.32 + (rings - 0.5) * 0.12 + (grain - 0.5) * 0.25;
      const edge = Math.min(lv, 1 - lv) < 0.025 || Math.min(lu, 1 - lu) < 0.006 ? 0.45 : 1;
      return [base[0] * k * edge, base[1] * k * edge * (0.96 + tone * 0.05), base[2] * k * edge * 0.95];
    },
    { srgb: true }
  );
  const roughnessMap = makeTexture('wood-rough', 256, (u, v) => {
    const r = 0.38 + tileFbm2(u * 32, v * 4, 32, 3, 11) * 0.3;
    return [r, r, r];
  });
  const normalMap = normalFromHeight('wood-normal', 512, woodHeight, 9);
  return { map, roughnessMap, normalMap };
}

// ---------------------------------------------------------------- Plaster
export function plaster() {
  const map = makeTexture(
    'plaster-albedo',
    256,
    (u, v) => {
      const n = tileFbm2(u * 8, v * 8, 8, 5, 3);
      const k = 0.93 + n * 0.07;
      return [k, k, k];
    },
    { srgb: true }
  );
  const normalMap = normalFromHeight('plaster-normal', 256, (u, v) => tileFbm2(u * 16, v * 16, 16, 4, 21), 2.2);
  return { map, normalMap };
}

// ---------------------------------------------------------------- Fabrics
export function fabricWeave() {
  const h = (u: number, v: number) => {
    const s = 96;
    const a = Math.sin(u * s * Math.PI * 2) * 0.5 + 0.5;
    const b = Math.sin(v * s * Math.PI * 2) * 0.5 + 0.5;
    const over = (Math.floor(u * s) + Math.floor(v * s)) % 2 === 0;
    return (over ? a : b) * 0.7 + tileNoise2(u * 48, v * 48, 48, 2) * 0.3;
  };
  const normalMap = normalFromHeight('weave-normal', 256, h, 3.5);
  const map = makeTexture(
    'weave-albedo',
    256,
    (u, v) => {
      const k = 0.88 + h(u, v) * 0.12 + (tileFbm2(u * 6, v * 6, 6, 3, 4) - 0.5) * 0.08;
      return [k, k, k];
    },
    { srgb: true }
  );
  return { map, normalMap };
}

export function knit() {
  const h = (u: number, v: number) => {
    const cu = (u * 40) % 1, cv = (v * 28) % 1;
    const vx = Math.abs(cu - 0.5) * 2;
    const loop = 1 - Math.abs(vx - (cv * 0.8 + 0.1));
    return Math.max(0, loop) ** 2;
  };
  const normalMap = normalFromHeight('knit-normal', 256, h, 4);
  return { normalMap };
}

export function velvet() {
  const normalMap = normalFromHeight('velvet-normal', 256, (u, v) => tileFbm2(u * 24, v * 24, 24, 3, 8), 1.6);
  return { normalMap };
}

// ---------------------------------------------------------------- Rug
export function rug(primary: string, secondary: string, accent: string) {
  const p = hex(primary), s = hex(secondary), a = hex(accent);
  const map = makeTexture(
    `rug-${primary}-${secondary}-${accent}`,
    512,
    (u, v) => {
      const bx = Math.min(u, 1 - u), by = Math.min(v, 1 - v);
      const border = Math.min(bx, by);
      let c = p;
      if (border < 0.04) c = s;
      else if (border < 0.055) c = a;
      else if (border < 0.11) {
        const m = Math.sin(u * 80) * Math.sin(v * 80) > 0.2 ? a : s;
        c = m;
      } else {
        const cx = u - 0.5, cy = v - 0.5;
        const r = Math.hypot(cx * 1.3, cy);
        const petals = Math.cos(Math.atan2(cy, cx) * 8) * 0.03;
        if (Math.abs(r - 0.18 - petals) < 0.012) c = a;
        else if (r < 0.06) c = s;
        else if (Math.abs(((u * 12) % 1) - 0.5) < 0.03 && Math.abs(((v * 12) % 1) - 0.5) < 0.03) c = a;
      }
      const fuzz = 0.9 + tileNoise2(u * 200, v * 200, 200, 4) * 0.12;
      return [c[0] * fuzz, c[1] * fuzz, c[2] * fuzz];
    },
    { srgb: true }
  );
  const normalMap = normalFromHeight('rug-normal', 256, (u, v) => tileNoise2(u * 128, v * 128, 128, 3), 2.5);
  return { map, normalMap };
}

// ---------------------------------------------------------------- Stone
export function marble() {
  const map = makeTexture(
    'marble',
    256,
    (u, v) => {
      const n = tileFbm2(u * 4, v * 4, 4, 5, 2);
      const vein = Math.abs(Math.sin((u * 3 + v * 2 + n * 4) * Math.PI));
      const k = 0.9 + 0.08 * vein ** 0.3;
      const dark = vein < 0.06 ? 0.7 : 1;
      return [k * dark, k * dark, k * dark * 1.01];
    },
    { srgb: true }
  );
  return { map };
}

// ---------------------------------------------------------------- Skin / hair / eyes
export function skinDetail() {
  const normalMap = normalFromHeight(
    'skin-normal',
    256,
    (u, v) => tileNoise2(u * 90, v * 90, 90, 6) * 0.6 + tileFbm2(u * 12, v * 12, 12, 3, 7) * 0.4,
    1.1
  );
  return { normalMap };
}

export function hairStrands() {
  const h = (u: number, v: number) => {
    const s = tileNoise2(u * 220, v * 3, 220, 1) * 0.7 + tileNoise2(u * 90, v * 2, 90, 2) * 0.3;
    return s;
  };
  const normalMap = normalFromHeight('hair-normal', 256, h, 5);
  const map = makeTexture(
    'hair-albedo',
    256,
    (u, v) => {
      const k = 0.78 + h(u, v) * 0.35;
      return [k, k, k];
    },
    { srgb: true }
  );
  return { map, normalMap };
}

/** Eyeball texture in SphereGeometry UV space with the iris facing +Z. */
export function eyeTexture(irisHex: string) {
  const iris = hex(irisHex);
  return makeTexture(
    `eye-${irisHex}`,
    256,
    (u, v) => {
      const phi = u * Math.PI * 2;
      const theta = v * Math.PI;
      const dx = -Math.cos(phi) * Math.sin(theta);
      const dy = Math.cos(theta);
      const dz = Math.sin(phi) * Math.sin(theta);
      const ang = Math.acos(Math.max(-1, Math.min(1, dz)));
      const irisR = 0.62, pupilR = 0.24;
      if (ang < pupilR) return [0.02, 0.02, 0.025];
      if (ang < irisR) {
        const t = (ang - pupilR) / (irisR - pupilR);
        const spoke = 0.75 + 0.25 * Math.sin(Math.atan2(dy, dx) * 38 + t * 3) * tileNoise2(t * 8, 0.5, 8, 1);
        const ring = t > 0.86 ? 0.35 : 1;
        const light = mix(1.25, 0.8, t) * spoke * ring;
        return [iris[0] * light, iris[1] * light, iris[2] * light];
      }
      // sclera with faint vessels toward the sides
      const vessel = ang > 1.1 && tileNoise2(phi * 12, theta * 12, 76, 3) > 0.82 ? 0.88 : 1;
      return [0.96, 0.93 * vessel, 0.92 * vessel];
    },
    { srgb: true, clampEdges: false }
  );
}

// ---------------------------------------------------------------- Outdoor views
export function cityView(night: boolean) {
  const rnd = seededRandom(42);
  const buildings: { x0: number; x1: number; h: number; tone: number }[] = [];
  let x = 0;
  while (x < 1) {
    const w = 0.03 + rnd() * 0.07;
    buildings.push({ x0: x, x1: x + w, h: 0.25 + rnd() * 0.45, tone: rnd() });
    x += w + rnd() * 0.01;
  }
  return makeTexture(
    `city-${night ? 'night' : 'day'}`,
    512,
    (u, v) => {
      const yUp = 1 - v;
      const b = buildings.find((bb) => u >= bb.x0 && u < bb.x1);
      if (b && yUp < b.h) {
        const wx = Math.floor((u - b.x0) * 260), wy = Math.floor(yUp * 140);
        const lit = (wx % 3 !== 0) && (wy % 3 !== 0) && hash3(wx, wy, Math.floor(b.tone * 100)) > (night ? 0.55 : 0.98);
        if (lit && night) return [1.0, 0.82, 0.5];
        const t = 0.25 + b.tone * 0.25;
        return night ? [t * 0.18, t * 0.16, t * 0.3] : [t * 1.1, t * 1.15, t * 1.3];
      }
      return [0, 0, 0, 0];
    },
    { srgb: true, clampEdges: true }
  );
}
