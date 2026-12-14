// Signed-distance modelling + Surface Nets polygonisation.
//
// LoveVerse characters are modelled as smooth unions of anatomical primitives
// (round cones for limbs, ellipsoids for muscle masses) and polygonised into a
// single watertight mesh. Unlike the previous "stack of spheres" avatars this
// produces continuous skin across shoulders, elbows, hips and the neck, which
// is then bound to a real skeleton (see avatar/AvatarFactory.ts).

export type Vec3 = [number, number, number];

export type PrimKind = 'cone' | 'ellipsoid' | 'box';

export interface Prim {
  kind: PrimKind;
  /** cone: endpoints a/b with radii ra/rb */
  a?: Vec3;
  b?: Vec3;
  ra?: number;
  rb?: number;
  /** ellipsoid / box centre */
  c?: Vec3;
  /** ellipsoid radii or box half extents */
  r?: Vec3;
  /** box corner rounding */
  round?: number;
  /** optional rotation: row-major 3x3 world->local matrix */
  rot?: number[];
  /** smooth-union blend radius */
  k: number;
  /** subtractive primitive */
  sub?: boolean;
  /** skeleton bone this primitive belongs to (for skin weights) */
  bone: number;
  /** semantic tag (lips, nail, ...) for vertex masks */
  tag?: string;
  // precomputed
  _min?: Vec3;
  _max?: Vec3;
}

export interface SdfModel {
  prims: Prim[];
  /** extra intersection clip, return >0 outside */
  clip?: (x: number, y: number, z: number) => number;
  /** small displacement added to the field (folds, strands) */
  displace?: (x: number, y: number, z: number) => number;
  /** maximum |displace| – used to pad bounds */
  displaceAmp?: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

export function rotationMatrix(rx: number, ry: number, rz: number): number[] {
  // Builds world->local (inverse of R = Rz*Ry*Rx) as row-major 3x3.
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // R = Rz * Ry * Rx
  const r = [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
  // inverse of rotation = transpose
  return [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
}

export function primDistance(p: Prim, x: number, y: number, z: number): number {
  if (p.kind === 'cone') {
    const a = p.a!, b = p.b!;
    const r1 = p.ra!, r2 = p.rb!;
    const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
    const l2 = bax * bax + bay * bay + baz * baz;
    const rr = r1 - r2;
    const a2 = l2 - rr * rr;
    const il2 = 1 / l2;
    const pax = x - a[0], pay = y - a[1], paz = z - a[2];
    const yy = pax * bax + pay * bay + paz * baz;
    const zz = yy - l2;
    const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  }
  const c = p.c!;
  let lx = x - c[0], ly = y - c[1], lz = z - c[2];
  if (p.rot) {
    const m = p.rot;
    const tx = m[0] * lx + m[1] * ly + m[2] * lz;
    const ty = m[3] * lx + m[4] * ly + m[5] * lz;
    const tz = m[6] * lx + m[7] * ly + m[8] * lz;
    lx = tx; ly = ty; lz = tz;
  }
  const r = p.r!;
  if (p.kind === 'ellipsoid') {
    const ax = lx / r[0], ay = ly / r[1], az = lz / r[2];
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const bx = lx / (r[0] * r[0]), by = ly / (r[1] * r[1]), bz = lz / (r[2] * r[2]);
    const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    if (k1 < 1e-9) return -Math.min(r[0], r[1], r[2]);
    return (k0 * (k0 - 1)) / k1;
  }
  // rounded box
  const rd = p.round || 0;
  const qx = Math.abs(lx) - r[0] + rd, qy = Math.abs(ly) - r[1] + rd, qz = Math.abs(lz) - r[2] + rd;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, Math.max(qy, qz)), 0) - rd;
}

function primBounds(p: Prim): [Vec3, Vec3] {
  if (p.kind === 'cone') {
    const a = p.a!, b = p.b!, ra = p.ra!, rb = p.rb!;
    return [
      [Math.min(a[0] - ra, b[0] - rb), Math.min(a[1] - ra, b[1] - rb), Math.min(a[2] - ra, b[2] - rb)],
      [Math.max(a[0] + ra, b[0] + rb), Math.max(a[1] + ra, b[1] + rb), Math.max(a[2] + ra, b[2] + rb)],
    ];
  }
  const c = p.c!, r = p.r!;
  const m = p.rot ? Math.max(r[0], r[1], r[2]) : 0;
  const ex = p.rot ? m : r[0], ey = p.rot ? m : r[1], ez = p.rot ? m : r[2];
  return [
    [c[0] - ex, c[1] - ey, c[2] - ez],
    [c[0] + ex, c[1] + ey, c[2] + ez],
  ];
}

export interface CompiledSdf {
  (x: number, y: number, z: number): number;
  bounds: [Vec3, Vec3];
  model: SdfModel;
  flat: FlatPrims;
}

/** Primitive set packed into typed arrays for monomorphic, fast evaluation. */
export class FlatPrims {
  readonly n: number;
  readonly kind: Int8Array; // 0 cone, 1 ellipsoid, 2 box
  readonly sub: Uint8Array;
  readonly bone: Int32Array;
  readonly k: Float64Array;
  readonly box: Float64Array; // 6 per prim (padded AABB)
  readonly p: Float64Array; // 24 per prim (shape params)
  constructor(prims: Prim[], band: number) {
    const n = (this.n = prims.length);
    this.kind = new Int8Array(n);
    this.sub = new Uint8Array(n);
    this.bone = new Int32Array(n);
    this.k = new Float64Array(n);
    this.box = new Float64Array(n * 6);
    this.p = new Float64Array(n * 24);
    prims.forEach((pr, i) => {
      this.kind[i] = pr.kind === 'cone' ? 0 : pr.kind === 'ellipsoid' ? 1 : 2;
      this.sub[i] = pr.sub ? 1 : 0;
      this.bone[i] = pr.bone;
      this.k[i] = pr.k;
      const [mn, mx] = primBounds(pr);
      const pad = band + pr.k;
      this.box.set([mn[0] - pad, mn[1] - pad, mn[2] - pad, mx[0] + pad, mx[1] + pad, mx[2] + pad], i * 6);
      const o = i * 24;
      const P = this.p;
      if (pr.kind === 'cone') {
        const a = pr.a!, b = pr.b!;
        const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
        const l2 = bax * bax + bay * bay + baz * baz;
        const rr = pr.ra! - pr.rb!;
        P.set([a[0], a[1], a[2], bax, bay, baz, l2, rr, l2 - rr * rr, 1 / l2, pr.ra!, pr.rb!], o);
      } else {
        const c = pr.c!, r = pr.r!;
        const m = pr.rot || [1, 0, 0, 0, 1, 0, 0, 0, 1];
        P.set([c[0], c[1], c[2], r[0], r[1], r[2], pr.round || 0, pr.rot ? 1 : 0, ...m], o);
      }
    });
  }
  dist(i: number, x: number, y: number, z: number): number {
    const P = this.p;
    const o = i * 24;
    if (this.kind[i] === 0) {
      const pax = x - P[o], pay = y - P[o + 1], paz = z - P[o + 2];
      const bax = P[o + 3], bay = P[o + 4], baz = P[o + 5];
      const l2 = P[o + 6], rr = P[o + 7], a2 = P[o + 8], il2 = P[o + 9];
      const yy = pax * bax + pay * bay + paz * baz;
      const zz = yy - l2;
      const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = yy * yy * l2;
      const z2 = zz * zz * l2;
      const k = (rr > 0 ? 1 : rr < 0 ? -1 : 0) * rr * rr * x2;
      if ((zz > 0 ? 1 : zz < 0 ? -1 : 0) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - P[o + 11];
      if ((yy > 0 ? 1 : yy < 0 ? -1 : 0) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - P[o + 10];
      return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - P[o + 10];
    }
    let lx = x - P[o], ly = y - P[o + 1], lz = z - P[o + 2];
    if (P[o + 7] > 0) {
      const tx = P[o + 8] * lx + P[o + 9] * ly + P[o + 10] * lz;
      const ty = P[o + 11] * lx + P[o + 12] * ly + P[o + 13] * lz;
      const tz = P[o + 14] * lx + P[o + 15] * ly + P[o + 16] * lz;
      lx = tx; ly = ty; lz = tz;
    }
    const rx = P[o + 3], ry = P[o + 4], rz = P[o + 5];
    if (this.kind[i] === 1) {
      const ax = lx / rx, ay = ly / ry, az = lz / rz;
      const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
      const bx = ax / rx, by = ay / ry, bz = az / rz;
      const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
      if (k1 < 1e-9) return -Math.min(rx, ry, rz);
      return (k0 * (k0 - 1)) / k1;
    }
    const rd = P[o + 6];
    const qx = Math.abs(lx) - rx + rd, qy = Math.abs(ly) - ry + rd, qz = Math.abs(lz) - rz + rd;
    const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0, oz = qz > 0 ? qz : 0;
    const inner = qx > qy ? (qx > qz ? qx : qz) : qy > qz ? qy : qz;
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + (inner < 0 ? inner : 0) - rd;
  }
  inBox(i: number, x: number, y: number, z: number): boolean {
    const b = this.box, o = i * 6;
    return x >= b[o] && y >= b[o + 1] && z >= b[o + 2] && x <= b[o + 3] && y <= b[o + 4] && z <= b[o + 5];
  }
}

/** Compile a model with per-primitive AABB culling. `band` is how far from a
 *  primitive the exact distance must still be evaluated (>= cell size * 3). */
export function compileSdf(model: SdfModel, band: number): CompiledSdf {
  const gmin: Vec3 = [Infinity, Infinity, Infinity];
  const gmax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of model.prims) {
    if (p.sub) continue;
    const [mn, mx] = primBounds(p);
    for (let i = 0; i < 3; i++) {
      gmin[i] = Math.min(gmin[i], mn[i] - p.k);
      gmax[i] = Math.max(gmax[i], mx[i] + p.k);
    }
  }
  const da = model.displaceAmp || 0;
  for (let i = 0; i < 3; i++) {
    gmin[i] -= da;
    gmax[i] += da;
  }
  const flat = new FlatPrims(model.prims, band);
  const n = flat.n;
  const subFlag = flat.sub, K = flat.k;
  const clip = model.clip;
  const disp = model.displace;
  const outside = band * 3;
  const fn = ((x: number, y: number, z: number) => {
    let d = Infinity;
    let hit = false;
    for (let i = 0; i < n; i++) {
      if (subFlag[i] || !flat.inBox(i, x, y, z)) continue;
      hit = true;
      const di = flat.dist(i, x, y, z);
      const k = K[i];
      const h = k - Math.abs(d - di);
      d = h > 0 ? Math.min(d, di) - (h * h) / (k * 4) : Math.min(d, di);
    }
    if (!hit) return outside;
    for (let i = 0; i < n; i++) {
      if (!subFlag[i] || !flat.inBox(i, x, y, z)) continue;
      d = smax(d, -flat.dist(i, x, y, z), K[i]);
    }
    if (disp) d += disp(x, y, z);
    if (clip) {
      const c = clip(x, y, z);
      if (c > d) d = c;
    }
    return d;
  }) as CompiledSdf;
  fn.bounds = [gmin, gmax];
  fn.model = model;
  fn.flat = flat;
  return fn;
}

export interface PolyMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
}

const CUBE_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/** Naive Surface Nets with Newton projection and analytic-gradient normals. */
export function polygonize(sdf: CompiledSdf, cell: number, boundsOverride?: [Vec3, Vec3]): PolyMesh {
  const [bmin, bmax] = boundsOverride || sdf.bounds;
  const ox = bmin[0] - cell * 1.5, oy = bmin[1] - cell * 1.5, oz = bmin[2] - cell * 1.5;
  const nx = Math.ceil((bmax[0] - ox) / cell) + 3;
  const ny = Math.ceil((bmax[1] - oy) / cell) + 3;
  const nz = Math.ceil((bmax[2] - oz) / cell) + 3;
  const sx = 1, sy = nx, sz = nx * ny;
  const values = new Float32Array(nx * ny * nz);
  // Coarse pass: sample every C-th grid point, then only evaluate the exact
  // field inside coarse cells that can contain the surface.
  const C = 4;
  const cnx = Math.ceil((nx - 1) / C) + 1, cny = Math.ceil((ny - 1) / C) + 1, cnz = Math.ceil((nz - 1) / C) + 1;
  const coarse = new Float32Array(cnx * cny * cnz);
  for (let k = 0; k < cnz; k++)
    for (let j = 0; j < cny; j++)
      for (let i = 0; i < cnx; i++) coarse[i + j * cnx + k * cnx * cny] = sdf(ox + i * C * cell, oy + j * C * cell, oz + k * C * cell);
  // A cell can only contain the surface if some corner is within half the
  // cell diagonal of it (fields are ~1-Lipschitz); 1.05 adds smooth-min slack.
  const safe = C * cell * 1.05;
  for (let ck = 0; ck < cnz - 1; ck++) {
    for (let cj = 0; cj < cny - 1; cj++) {
      for (let ci = 0; ci < cnx - 1; ci++) {
        const b = ci + cj * cnx + ck * cnx * cny;
        const c000 = coarse[b], c100 = coarse[b + 1], c010 = coarse[b + cnx], c110 = coarse[b + cnx + 1];
        const c001 = coarse[b + cnx * cny], c101 = coarse[b + cnx * cny + 1], c011 = coarse[b + cnx * cny + cnx], c111 = coarse[b + cnx * cny + cnx + 1];
        const mn = Math.min(c000, c100, c010, c110, c001, c101, c011, c111);
        const mx = Math.max(c000, c100, c010, c110, c001, c101, c011, c111);
        const far = mn > safe || mx < -safe;
        const i0 = ci * C, j0 = cj * C, k0 = ck * C;
        for (let k = k0; k <= Math.min(k0 + C, nz - 1); k++) {
          const fz = (k - k0) / C;
          for (let j = j0; j <= Math.min(j0 + C, ny - 1); j++) {
            const fy = (j - j0) / C;
            for (let i = i0; i <= Math.min(i0 + C, nx - 1); i++) {
              const idx = i + j * sy + k * sz;
              if (far) {
                const fx = (i - i0) / C;
                const x00 = c000 + (c100 - c000) * fx, x10 = c010 + (c110 - c010) * fx;
                const x01 = c001 + (c101 - c001) * fx, x11 = c011 + (c111 - c011) * fx;
                const y0 = x00 + (x10 - x00) * fy, y1 = x01 + (x11 - x01) * fy;
                values[idx] = y0 + (y1 - y0) * fz;
              } else {
                values[idx] = sdf(ox + i * cell, oy + j * cell, oz + k * cell);
              }
            }
          }
        }
      }
    }
  }

  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cx = nx - 1, cxy = (nx - 1) * (ny - 1);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const base = i + j * sy + k * sz;
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = values[base + (c & 1) * sx + ((c >> 1) & 1) * sy + ((c >> 2) & 1) * sz];
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let ax = 0, ay = 0, az = 0, n = 0;
        for (const [e0, e1] of CUBE_EDGES) {
          const v0 = corner[e0], v1 = corner[e1];
          if (v0 < 0 === v1 < 0) continue;
          const t = v0 / (v0 - v1);
          const p0x = e0 & 1, p0y = (e0 >> 1) & 1, p0z = (e0 >> 2) & 1;
          const p1x = e1 & 1, p1y = (e1 >> 1) & 1, p1z = (e1 >> 2) & 1;
          ax += p0x + (p1x - p0x) * t;
          ay += p0y + (p1y - p0y) * t;
          az += p0z + (p1z - p0z) * t;
          n++;
        }
        cellVert[i + j * cx + k * cxy] = pos.length / 3;
        pos.push(ox + (i + ax / n) * cell, oy + (j + ay / n) * cell, oz + (k + az / n) * cell);
      }
    }
  }

  const idx: number[] = [];
  const P = pos;
  const quad = (a: number, b: number, c: number, d: number, nxDir: number, nyDir: number, nzDir: number) => {
    // orientation check against the known outward axis direction
    const d1x = P[c * 3] - P[a * 3], d1y = P[c * 3 + 1] - P[a * 3 + 1], d1z = P[c * 3 + 2] - P[a * 3 + 2];
    const d2x = P[d * 3] - P[b * 3], d2y = P[d * 3 + 1] - P[b * 3 + 1], d2z = P[d * 3 + 2] - P[b * 3 + 2];
    const crx = d1y * d2z - d1z * d2y, cry = d1z * d2x - d1x * d2z, crz = d1x * d2y - d1y * d2x;
    const flip = crx * nxDir + cry * nyDir + crz * nzDir < 0;
    // split along the shorter diagonal
    const lac = d1x * d1x + d1y * d1y + d1z * d1z;
    const lbd = d2x * d2x + d2y * d2y + d2z * d2z;
    if (lac < lbd) {
      if (!flip) idx.push(a, b, c, a, c, d);
      else idx.push(a, c, b, a, d, c);
    } else {
      if (!flip) idx.push(a, b, d, b, c, d);
      else idx.push(a, d, b, b, d, c);
    }
  };
  const cv = (i: number, j: number, k: number) => cellVert[i + j * cx + k * cxy];
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const v0 = values[i + j * sy + k * sz];
        const inside = v0 < 0;
        // x-edge
        if (i < nx - 1 && inside !== values[i + 1 + j * sy + k * sz] < 0) {
          const s = inside ? 1 : -1;
          const a = cv(i, j - 1, k - 1), b = cv(i, j, k - 1), c = cv(i, j, k), d = cv(i, j - 1, k);
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) quad(a, b, c, d, s, 0, 0);
        }
        // y-edge
        if (j < ny - 1 && inside !== values[i + (j + 1) * sy + k * sz] < 0) {
          const s = inside ? 1 : -1;
          const a = cv(i - 1, j, k - 1), b = cv(i, j, k - 1), c = cv(i, j, k), d = cv(i - 1, j, k);
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) quad(a, b, c, d, 0, s, 0);
        }
        // z-edge
        if (k < nz - 1 && inside !== values[i + j * sy + (k + 1) * sz] < 0) {
          const s = inside ? 1 : -1;
          const a = cv(i - 1, j - 1, k), b = cv(i, j - 1, k), c = cv(i, j, k), d = cv(i - 1, j, k);
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) quad(a, b, c, d, 0, 0, s);
        }
      }
    }
  }

  // Project onto the iso-surface and compute normals from the field gradient.
  const vc = pos.length / 3;
  const positions = new Float32Array(pos);
  const normals = new Float32Array(vc * 3);
  const e = cell * 0.35;
  for (let v = 0; v < vc; v++) {
    let x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    let gx = 0, gy = 0, gz = 1;
    for (let it = 0; it < 2; it++) {
      // tetrahedral gradient: 4 evaluations give both value and gradient
      const a = sdf(x + e, y - e, z - e), b = sdf(x - e, y - e, z + e);
      const c = sdf(x - e, y + e, z - e), d4 = sdf(x + e, y + e, z + e);
      gx = a - b - c + d4;
      gy = -a - b + c + d4;
      gz = -a + b - c + d4;
      const d = (a + b + c + d4) * 0.25;
      const g2 = (gx * gx + gy * gy + gz * gz) / (16 * e * e);
      if (it === 1 || g2 < 1e-8) break;
      const step = d / g2 / (4 * e);
      x = clamp(x - step * gx, x - cell, x + cell);
      y = clamp(y - step * gy, y - cell, y + cell);
      z = clamp(z - step * gz, z - cell, z + cell);
    }
    const gl = Math.hypot(gx, gy, gz) || 1;
    positions[v * 3] = x; positions[v * 3 + 1] = y; positions[v * 3 + 2] = z;
    normals[v * 3] = gx / gl; normals[v * 3 + 1] = gy / gl; normals[v * 3 + 2] = gz / gl;
  }
  return { positions, normals, indices: new Uint32Array(idx), vertexCount: vc };
}

/** Remove triangles whose three vertices are flagged hidden, then compact. */
export function cullTriangles(mesh: PolyMesh, hidden: Uint8Array): PolyMesh {
  const keep: number[] = [];
  const ix = mesh.indices;
  for (let t = 0; t < ix.length; t += 3) {
    if (hidden[ix[t]] && hidden[ix[t + 1]] && hidden[ix[t + 2]]) continue;
    keep.push(ix[t], ix[t + 1], ix[t + 2]);
  }
  return { ...mesh, indices: new Uint32Array(keep) };
}
