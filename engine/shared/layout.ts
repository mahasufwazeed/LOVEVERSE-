// Apartment layout shared by the renderer, the navigation/collision code and
// the authoritative world server. Pure data + math, no imports, so it runs in
// React Native, the browser and Node (type-stripped) alike.
//
// Coordinate system: metres, +Y up, floor at y = 0. Yaw 0 faces +Z.

export interface Footprint {
  id: string;
  kind: string;
  x: number;
  z: number;
  w: number; // extent along local X
  d: number; // extent along local Z
  yaw: number;
  h: number; // height (for camera occlusion)
  zone: 'living' | 'bedroom' | 'kitchen' | 'dining' | 'entry';
  interactive?: boolean;
}

export interface Slot {
  id: string;
  furniture: string;
  /** where the character's root stands/sits */
  x: number;
  z: number;
  yaw: number; // facing
  pose: 'sit' | 'lie' | 'stand';
  /** seat/lying surface height */
  surface: number;
}

export const ROOM = { minX: -4.5, maxX: 4.5, minZ: -3.5, maxZ: 3.5, height: 2.8 };

export const FURNITURE: Footprint[] = [
  // living room - sofa faces the fireplace/TV wall (-X)
  { id: 'sofa', kind: 'sofa', x: -1.55, z: -0.1, w: 2.3, d: 0.95, yaw: -Math.PI / 2, h: 0.85, zone: 'living', interactive: true },
  { id: 'coffee_table', kind: 'coffee_table', x: -2.75, z: -0.1, w: 0.6, d: 1.1, yaw: 0, h: 0.42, zone: 'living' },
  { id: 'fireplace', kind: 'fireplace', x: -4.32, z: -0.1, w: 1.6, d: 0.36, yaw: Math.PI / 2, h: 1.1, zone: 'living', interactive: true },
  { id: 'tv', kind: 'tv', x: -4.46, z: -0.1, w: 1.4, d: 0.08, yaw: Math.PI / 2, h: 2.0, zone: 'living', interactive: true },
  { id: 'floor_lamp', kind: 'floor_lamp', x: -1.2, z: -1.75, w: 0.35, d: 0.35, yaw: 0, h: 1.7, zone: 'living', interactive: true },
  { id: 'plant_big', kind: 'plant', x: -4.05, z: -3.05, w: 0.6, d: 0.6, yaw: 0, h: 1.6, zone: 'living', interactive: true },
  { id: 'armchair', kind: 'armchair', x: -2.75, z: -2.6, w: 0.85, d: 0.85, yaw: 0.5, h: 0.9, zone: 'living', interactive: true },
  // kitchen + dining along the front wall
  { id: 'kitchen', kind: 'kitchen', x: -2.95, z: 3.15, w: 3.0, d: 0.65, yaw: Math.PI, h: 0.92, zone: 'kitchen', interactive: true },
  { id: 'fridge', kind: 'fridge', x: -1.05, z: 3.12, w: 0.75, d: 0.7, yaw: Math.PI, h: 1.9, zone: 'kitchen' },
  { id: 'dining_table', kind: 'dining_table', x: -0.15, z: 1.75, w: 1.2, d: 0.8, yaw: 0, h: 0.75, zone: 'dining', interactive: true },
  { id: 'chair_a', kind: 'chair', x: -0.15, z: 1.05, w: 0.45, d: 0.45, yaw: 0, h: 0.9, zone: 'dining', interactive: true },
  { id: 'chair_b', kind: 'chair', x: -0.15, z: 2.45, w: 0.45, d: 0.45, yaw: Math.PI, h: 0.9, zone: 'dining', interactive: true },
  // bedroom
  { id: 'bed', kind: 'bed', x: 3.35, z: -1.35, w: 1.9, d: 2.15, yaw: -Math.PI / 2, h: 1.15, zone: 'bedroom', interactive: true },
  { id: 'nightstand_l', kind: 'nightstand', x: 4.2, z: -2.6, w: 0.5, d: 0.42, yaw: -Math.PI / 2, h: 0.55, zone: 'bedroom', interactive: true },
  { id: 'nightstand_r', kind: 'nightstand', x: 4.2, z: -0.1, w: 0.5, d: 0.42, yaw: -Math.PI / 2, h: 0.55, zone: 'bedroom', interactive: true },
  { id: 'wardrobe', kind: 'wardrobe', x: 3.4, z: 3.15, w: 1.8, d: 0.62, yaw: Math.PI, h: 2.25, zone: 'bedroom' },
  { id: 'bookshelf', kind: 'bookshelf', x: 1.9, z: -3.27, w: 1.2, d: 0.4, yaw: 0, h: 1.9, zone: 'bedroom', interactive: true },
  { id: 'divider', kind: 'divider', x: 1.15, z: 2.2, w: 0.35, d: 2.4, yaw: 0, h: 1.5, zone: 'bedroom' },
  { id: 'plant_bed', kind: 'plant', x: 4.1, z: 1.0, w: 0.45, d: 0.45, yaw: 0, h: 1.1, zone: 'bedroom', interactive: true },
  { id: 'entry_door', kind: 'door', x: 0.25, z: 3.47, w: 1.0, d: 0.1, yaw: Math.PI, h: 2.1, zone: 'entry', interactive: true },
];

const SOFA = FURNITURE[0];
const BED = FURNITURE.find((f) => f.id === 'bed')!;

export const SLOTS: Slot[] = [
  // sofa seats (sofa faces -X, seats spread along Z)
  { id: 'sofa_1', furniture: 'sofa', x: SOFA.x - 0.23, z: SOFA.z - 0.62, yaw: -Math.PI / 2, pose: 'sit', surface: 0.46 },
  { id: 'sofa_2', furniture: 'sofa', x: SOFA.x - 0.23, z: SOFA.z, yaw: -Math.PI / 2, pose: 'sit', surface: 0.46 },
  { id: 'sofa_3', furniture: 'sofa', x: SOFA.x - 0.23, z: SOFA.z + 0.62, yaw: -Math.PI / 2, pose: 'sit', surface: 0.46 },
  // bed: lying positions, head toward the headboard at +X
  // x = pelvis position: puts the head on the pillows near the headboard
  { id: 'bed_1', furniture: 'bed', x: BED.x + 0.17, z: BED.z - 0.42, yaw: Math.PI / 2, pose: 'lie', surface: 0.58 },
  { id: 'bed_2', furniture: 'bed', x: BED.x + 0.17, z: BED.z + 0.42, yaw: Math.PI / 2, pose: 'lie', surface: 0.58 },
  // bed edge sitting
  { id: 'bed_edge_1', furniture: 'bed', x: BED.x - 0.95, z: BED.z - 0.35, yaw: -Math.PI / 2, pose: 'sit', surface: 0.56 },
  { id: 'bed_edge_2', furniture: 'bed', x: BED.x - 0.95, z: BED.z + 0.35, yaw: -Math.PI / 2, pose: 'sit', surface: 0.56 },
  { id: 'chair_a', furniture: 'chair_a', x: -0.15, z: 1.12, yaw: 0, pose: 'sit', surface: 0.47 },
  { id: 'chair_b', furniture: 'chair_b', x: -0.15, z: 2.38, yaw: Math.PI, pose: 'sit', surface: 0.47 },
  { id: 'armchair', furniture: 'armchair', x: -2.72, z: -2.55, yaw: 0.5, pose: 'sit', surface: 0.45 },
  { id: 'kitchen_1', furniture: 'kitchen', x: -3.5, z: 2.5, yaw: 0, pose: 'stand', surface: 0 },
  { id: 'kitchen_2', furniture: 'kitchen', x: -2.75, z: 2.5, yaw: 0, pose: 'stand', surface: 0 },
  { id: 'window_1', furniture: 'window', x: -1.05, z: -2.85, yaw: Math.PI, pose: 'stand', surface: 0 },
  { id: 'window_2', furniture: 'window', x: -0.45, z: -2.85, yaw: Math.PI, pose: 'stand', surface: 0 },
  { id: 'fire_1', furniture: 'fireplace', x: -3.55, z: -0.45, yaw: -Math.PI / 2, pose: 'sit', surface: 0.02 },
  { id: 'fire_2', furniture: 'fireplace', x: -3.55, z: 0.25, yaw: -Math.PI / 2, pose: 'sit', surface: 0.02 },
  { id: 'plant_big', furniture: 'plant_big', x: -3.5, z: -2.5, yaw: -2.31, pose: 'stand', surface: 0 },
  { id: 'plant_bed', furniture: 'plant_bed', x: 3.55, z: 1.0, yaw: Math.PI / 2, pose: 'stand', surface: 0 },
  { id: 'bookshelf', furniture: 'bookshelf', x: 1.9, z: -2.55, yaw: Math.PI, pose: 'stand', surface: 0 },
];

export const SPAWN: Record<'him' | 'her' | 'partner', { x: number; z: number; yaw: number }> = {
  him: { x: 0.2, z: -0.6, yaw: -Math.PI / 2 },
  her: { x: 0.8, z: 0.2, yaw: -Math.PI / 2 },
  partner: { x: 0.5, z: -0.2, yaw: -Math.PI / 2 },
};

export const BODY_RADIUS = 0.2;

/** Signed distance from a point to a furniture footprint rectangle (2D). */
export function footprintDistance(f: Footprint, x: number, z: number): number {
  const c = Math.cos(-f.yaw), s = Math.sin(-f.yaw);
  const dx = x - f.x, dz = z - f.z;
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  const qx = Math.abs(lx) - f.w / 2, qz = Math.abs(lz) - f.d / 2;
  const ox = Math.max(qx, 0), oz = Math.max(qz, 0);
  return Math.hypot(ox, oz) + Math.min(Math.max(qx, qz), 0);
}

/** True if a body of radius r can stand at (x, z). */
export function isWalkable(x: number, z: number, r = BODY_RADIUS, ignore: string[] = []): boolean {
  if (x < ROOM.minX + r || x > ROOM.maxX - r || z < ROOM.minZ + r || z > ROOM.maxZ - r) return false;
  for (const f of FURNITURE) {
    if (ignore.includes(f.id) || f.kind === 'tv') continue;
    if (footprintDistance(f, x, z) < r) return false;
  }
  return true;
}

export function zoneAt(x: number, z: number): string {
  if (x > 1.25) return 'Bedroom';
  if (z > 1.3 && x < -1.2) return 'Kitchen';
  if (z > 0.9) return 'Dining room';
  return 'Living room';
}

export function slotById(id: string): Slot | undefined {
  return SLOTS.find((s) => s.id === id);
}


// ------------------------------------------------------------------ navigation
// Deterministic grid A* + string pulling. The server computes approach paths
// for paired interactions with this exact code, so both clients agree.

export const NAV_CELL = 0.1;
const NX = Math.round((ROOM.maxX - ROOM.minX) / NAV_CELL);
const NZ = Math.round((ROOM.maxZ - ROOM.minZ) / NAV_CELL);
let navGrid: Uint8Array | null = null;

function grid(): Uint8Array {
  if (navGrid) return navGrid;
  navGrid = new Uint8Array(NX * NZ);
  for (let j = 0; j < NZ; j++)
    for (let i = 0; i < NX; i++) navGrid[j * NX + i] = isWalkable(ROOM.minX + (i + 0.5) * NAV_CELL, ROOM.minZ + (j + 0.5) * NAV_CELL, BODY_RADIUS + 0.02) ? 1 : 0;
  return navGrid;
}

const cellOf = (x: number, z: number): [number, number] => [
  Math.max(0, Math.min(NX - 1, Math.floor((x - ROOM.minX) / NAV_CELL))),
  Math.max(0, Math.min(NZ - 1, Math.floor((z - ROOM.minZ) / NAV_CELL))),
];

function nearestOpen(i: number, j: number): [number, number] {
  const g = grid();
  if (g[j * NX + i]) return [i, j];
  for (let r = 1; r < 30; r++)
    for (let dj = -r; dj <= r; dj++)
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const a = i + di, b = j + dj;
        if (a >= 0 && b >= 0 && a < NX && b < NZ && g[b * NX + a]) return [a, b];
      }
  return [i, j];
}

export function lineWalkable(ax: number, az: number, bx: number, bz: number, r = BODY_RADIUS): boolean {
  const len = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(1, Math.ceil(len / 0.05));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    if (!isWalkable(ax + (bx - ax) * t, az + (bz - az) * t, r)) return false;
  }
  return true;
}

/** Returns waypoints [x, z] from start to goal (inclusive), or [] if no path. */
export function findPath(sx: number, sz: number, gx: number, gz: number): [number, number][] {
  if (lineWalkable(sx, sz, gx, gz, BODY_RADIUS - 0.02)) return [[sx, sz], [gx, gz]];
  const g = grid();
  const [si, sj] = nearestOpen(...cellOf(sx, sz));
  const [gi, gj] = nearestOpen(...cellOf(gx, gz));
  const N = NX * NZ;
  const gScore = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const open: number[] = [];
  const f = new Float32Array(N).fill(Infinity);
  const start = sj * NX + si, goal = gj * NX + gi;
  gScore[start] = 0;
  f[start] = Math.hypot(gi - si, gj - sj);
  open.push(start);
  while (open.length) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (f[open[k]] < f[open[bi]] || (f[open[k]] === f[open[bi]] && open[k] < open[bi])) bi = k;
    const cur = open[bi];
    open.splice(bi, 1);
    if (cur === goal) break;
    closed[cur] = 1;
    const ci = cur % NX, cj = (cur - ci) / NX;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ) continue;
        const n = nj * NX + ni;
        if (!g[n] || closed[n]) continue;
        if (di && dj && (!g[cj * NX + ni] || !g[nj * NX + ci])) continue;
        const t = gScore[cur] + (di && dj ? Math.SQRT2 : 1);
        if (t < gScore[n]) {
          if (gScore[n] === Infinity) open.push(n);
          gScore[n] = t;
          came[n] = cur;
          f[n] = t + Math.hypot(gi - ni, gj - nj);
        }
      }
  }
  if (came[goal] < 0 && goal !== start) return [];
  const cells: [number, number][] = [];
  for (let c = goal; c >= 0; c = c === start ? -1 : came[c]) {
    const i = c % NX, j = (c - i) / NX;
    cells.unshift([ROOM.minX + (i + 0.5) * NAV_CELL, ROOM.minZ + (j + 0.5) * NAV_CELL]);
  }
  const raw: [number, number][] = [[sx, sz], ...cells, [gx, gz]];
  // string pulling
  const out: [number, number][] = [raw[0]];
  let anchor = 0;
  while (anchor < raw.length - 1) {
    let next = anchor + 1;
    for (let k = raw.length - 1; k > anchor + 1; k--) {
      if (lineWalkable(raw[anchor][0], raw[anchor][1], raw[k][0], raw[k][1], BODY_RADIUS - 0.03)) {
        next = k;
        break;
      }
    }
    out.push(raw[next]);
    anchor = next;
  }
  return out;
}

export function pathLength(p: [number, number][]): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return l;
}

/** Sample a polyline at distance d. Returns [x, z, headingYaw]. */
export function samplePath(p: [number, number][], d: number): [number, number, number] {
  if (p.length === 1) return [p[0][0], p[0][1], 0];
  let rem = Math.max(0, d);
  for (let i = 1; i < p.length; i++) {
    const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1];
    const l = Math.hypot(dx, dz);
    if (rem <= l || i === p.length - 1) {
      const t = l > 0 ? Math.min(1, rem / l) : 1;
      return [p[i - 1][0] + dx * t, p[i - 1][1] + dz * t, Math.atan2(dx, dz)];
    }
    rem -= l;
  }
  const last = p[p.length - 1];
  return [last[0], last[1], 0];
}

/** Where a character walks to before sitting/lying in a slot. */
export function approachPoint(slot: Slot): { x: number; z: number } {
  if (slot.pose === 'sit') {
    const k = slot.surface < 0.1 ? 0.15 : 0.5;
    return { x: slot.x + Math.sin(slot.yaw) * k, z: slot.z + Math.cos(slot.yaw) * k };
  }
  if (slot.pose === 'lie') {
    const bed = FURNITURE.find((f) => f.id === slot.furniture)!;
    const out = slot.z < bed.z ? -1 : 1;
    return { x: slot.x - 0.1, z: bed.z + out * (bed.w / 2 + 0.32) };
  }
  return { x: slot.x, z: slot.z };
}
