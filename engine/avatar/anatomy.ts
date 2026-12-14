import type { Prim, SdfModel, Vec3 } from '../core/sdf';
import { rotationMatrix } from '../core/sdf';
import { valueNoise3 } from '../core/noise';
import { AvatarSpec, RigDef, restOf, Side, FINGERS } from './rig';

// Anatomical signed-distance models for the LoveVerse humanoid.
// Every primitive carries the bone it belongs to; skin weights are derived
// from per-primitive distances so joints blend smoothly.

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function cone(a: Vec3, b: Vec3, ra: number, rb: number, bone: number, k: number, tag?: string): Prim {
  return { kind: 'cone', a, b, ra, rb, bone, k, tag };
}
function ell(c: Vec3, r: Vec3, bone: number, k: number, tag?: string, rot?: number[]): Prim {
  return { kind: 'ellipsoid', c, r, bone, k, tag, rot };
}
function box(c: Vec3, r: Vec3, round: number, bone: number, k: number, tag?: string, rot?: number[]): Prim {
  return { kind: 'box', c, r, round, bone, k, tag, rot };
}

export function dilate(p: Prim, t: number): Prim {
  if (p.kind === 'cone') return { ...p, ra: p.ra! + t, rb: p.rb! + t };
  if (p.kind === 'box') return { ...p, r: [p.r![0] + t, p.r![1] + t, p.r![2] + t], round: (p.round || 0) + t };
  return { ...p, r: [p.r![0] + t, p.r![1] + t, p.r![2] + t] };
}

const SIDES: Side[] = ['l', 'r'];

// ------------------------------------------------------------------ body
export function bodyPrims(spec: AvatarSpec, rig: RigDef): Prim[] {
  const P = (n: string) => restOf(rig, n);
  const B = (n: string) => rig.index[n];
  const s = spec.s;
  const fem = spec.presentation === 'feminine' ? 1 : spec.presentation === 'neutral' ? 0.5 : 0;
  const pel = P('pelvis'), sp1 = P('spine_01'), sp2 = P('spine_02'), sp3 = P('spine_03'), neck = P('neck_01'), head = P('head');
  const L = spec.limb;
  const out: Prim[] = [
    ell([0, pel[1] - 0.035 * s, -0.014], [spec.hipHalf, 0.11 * s, 0.112], B('pelvis'), 0.05, 'pelvis'),
    ell([0, sp1[1] + 0.045 * s, 0.002], [spec.waist, 0.12 * s, 0.097], B('spine_01'), 0.06, 'abdomen'),
    ell([0, sp2[1] + 0.055 * s, -0.006], [spec.chest, 0.15 * s, 0.106], B('spine_02'), 0.06, 'rib'),
    ell([0, sp3[1] + 0.06 * s, -0.016], [spec.shoulderHalf * 0.78, 0.085 * s, 0.09], B('spine_03'), 0.05, 'chest'),
    cone([0, neck[1] - 0.06 * s, -0.026], [0, head[1] + 0.03, -0.004], 0.056, 0.05, B('neck_01'), 0.035, 'neck'),
  ];
  for (const side of SIDES) {
    const sx = side === 'l' ? 1 : -1;
    const sh = P(`upperarm_${side}`), el = P(`lowerarm_${side}`), wr = P(`hand_${side}`);
    const hip = P(`thigh_${side}`), knee = P(`calf_${side}`), ankle = P(`foot_${side}`), ball = P(`ball_${side}`);
    const dir = rig.armDir[side];
    out.push(
      ell([sx * 0.068, pel[1] - 0.088 * s, -0.064], [0.078 + fem * 0.006, 0.09 * s, 0.07 + fem * 0.008], B('pelvis'), 0.04, 'glute'),
      cone([sx * 0.02, neck[1] - 0.02 * s, -0.04], [sh[0] * 0.86, sh[1] + 0.022, -0.032], 0.046, 0.042, B(`clavicle_${side}`), 0.045, 'trap'),
      ell(add(sh, [sx * 0.012, -0.022, 0.002]), [0.05 * L, 0.06, 0.052 * L], B(`upperarm_${side}`), 0.035, 'delt'),
      cone(sh, lerp3(sh, el, 0.5), 0.046 * L, 0.042 * L, B(`upperarm_${side}`), 0.03, 'upperarm'),
      cone(lerp3(sh, el, 0.5), el, 0.042 * L, 0.035 * L, B(`upperarm_${side}`), 0.03, 'upperarm'),
      cone(el, lerp3(el, wr, 0.35), 0.037 * L, 0.035 * L, B(`lowerarm_${side}`), 0.025, 'forearm'),
      cone(lerp3(el, wr, 0.35), add(wr, mul(dir, -0.004)), 0.035 * L, 0.0255, B(`lowerarm_${side}`), 0.025, 'forearm'),
      cone(add(hip, [0, 0.02, -0.004]), knee, 0.084 * L * (1 + fem * 0.05), 0.054 * L, B(`thigh_${side}`), 0.04, 'thigh'),
      cone(add(hip, [sx * 0.024, -0.05, 0]), lerp3(hip, knee, 0.55), 0.068 * L, 0.058 * L, B(`thigh_${side}`), 0.04, 'thigh'),
      ell(add(knee, [0, 0, 0.012]), [0.049 * L, 0.055, 0.05 * L], B(`calf_${side}`), 0.025, 'knee'),
      cone(knee, ankle, 0.05 * L, 0.031, B(`calf_${side}`), 0.03, 'calf'),
      ell(add(knee, [0, -0.13 * s, -0.024]), [0.045 * L, 0.1 * s, 0.044 * L], B(`calf_${side}`), 0.03, 'calf'),
      cone(add(ankle, [0, -0.018, -0.028]), ball, 0.033, 0.027, B(`foot_${side}`), 0.02, 'foot'),
      ell(add(ankle, [0, -0.044, -0.036]), [0.03, 0.029, 0.037], B(`foot_${side}`), 0.02, 'foot'),
      cone(ball, add(ball, [sx * 0.004, -0.004, 0.068 * s]), 0.026, 0.019, B(`ball_${side}`), 0.015, 'toe')
    );
    if (fem >= 0.5 && spec.bust > 0) {
      const b = 0.75 + spec.bust * 0.25;
      out.push(ell([sx * 0.058, sp2[1] + 0.108 * s, 0.066], [0.058 * b, 0.056 * b, 0.052 * b], B('spine_02'), 0.035, 'bust'));
    } else {
      // flat pectoral plate (a rounder ellipsoid read as a bust under clothing)
      out.push(ell([sx * 0.062, sp3[1] + 0.004, 0.05], [0.07, 0.046, 0.026], B('spine_03'), 0.05, 'chest'));
    }
    void dot;
  }
  return out;
}

// ------------------------------------------------------------------ hands
export function handPrims(rig: RigDef, side: Side, spec: AvatarSpec): Prim[] {
  const P = (n: string) => restOf(rig, n);
  const B = (n: string) => rig.index[n];
  const wr = P(`hand_${side}`);
  const dir = rig.armDir[side];
  const n = rig.palmNormal[side];
  const fem = spec.presentation === 'feminine' ? 0.92 : 1;
  const out: Prim[] = [
    cone(add(wr, mul(dir, -0.05)), add(wr, mul(dir, 0.02)), 0.0245, 0.026, B(`hand_${side}`), 0.01, 'wrist'),
  ];
  for (const f of FINGERS) {
    const j1 = P(`${f}_01_${side}`), j2 = P(`${f}_02_${side}`), j3 = P(`${f}_03_${side}`), tip = P(`${f}_tip_${side}`);
    const r = (f === 'thumb' ? 0.0105 : f === 'pinky' ? 0.0074 : 0.0084) * fem;
    if (f !== 'thumb') {
      // metacarpal: flattened fan making up the palm
      out.push(cone(add(wr, add(mul(dir, 0.012), mul(n, -0.001))), j1, 0.0135 * fem, r + 0.0022, B(`hand_${side}`), 0.013, 'palm'));
    } else {
      out.push(ell(lerp3(wr, j2, 0.45), [0.017, 0.017, 0.017], B(`hand_${side}`), 0.012, 'thenar'));
    }
    out.push(
      cone(j1, j2, r + 0.0008, r + 0.0004, B(`${f}_01_${side}`), 0.0035, 'finger'),
      cone(j2, j3, r + 0.0004, r - 0.0003, B(`${f}_02_${side}`), 0.0025, 'finger'),
      cone(j3, sub(tip, mul(sub(tip, j3), 0.18)), r - 0.0003, r - 0.0008, B(`${f}_03_${side}`), 0.0025, 'fingertip')
    );
  }
  // palm pad thickness on the palm side
  out.push(ell(add(add(wr, mul(dir, 0.05)), mul(n, 0.006)), [0.034, 0.034, 0.034].map((v, i) => (i === 2 ? 0.032 : v)) as Vec3, B(`hand_${side}`), 0.015, 'palm'));
  return out;
}

// ------------------------------------------------------------------ head
export interface HeadInfo {
  origin: Vec3; // model-space head bone position
  eye: Record<Side, Vec3>; // eyeball centres, model space
  eyeRadius: number;
  mouth: Vec3;
  scale: number;
}

export function headPrims(spec: AvatarSpec, rig: RigDef): { prims: Prim[]; info: HeadInfo } {
  const o = restOf(rig, 'head');
  const hs = 1.04 + (spec.s - 1) * 0.3;
  const shape = {
    round: { fw: 1.06, jw: 0.96, cw: 1.12, fh: 0.95 },
    oval: { fw: 0.98, jw: 0.9, cw: 0.9, fh: 1.04 },
    square: { fw: 1.03, jw: 1.12, cw: 1.12, fh: 1.0 },
    heart: { fw: 1.02, jw: 0.84, cw: 0.76, fh: 1.0 },
  }[spec.faceShape];
  const eyeRy = { almond: 0.0086, round: 0.0104, hooded: 0.0076 }[spec.eyeShape];
  const nw = { cute: 0.88, button: 1.0, straight: 1.08 }[spec.noseType];
  const lf = spec.lipFullness;
  const H = rig.index.head;
  const T = (v: Vec3): Vec3 => [o[0] + v[0] * hs, o[1] + v[1] * hs, o[2] + v[2] * hs];
  const R = (r: Vec3): Vec3 => [r[0] * hs, r[1] * hs, r[2] * hs];
  const C = (a: Vec3, b: Vec3, ra: number, rb: number, k: number, tag?: string) => cone(T(a), T(b), ra * hs, rb * hs, H, k * hs, tag);
  const E = (c: Vec3, r: Vec3, k: number, tag?: string, rot?: number[]) => ell(T(c), R(r), H, k * hs, tag, rot);
  const prims: Prim[] = [
    E([0, 0.105, -0.012], [0.079 * shape.fw, 0.092, 0.098], 0.03, 'skull'),
    E([0, 0.06, 0.03], [0.068 * shape.fw, 0.074 * shape.fh, 0.07], 0.03, 'face'),
    E([0, -0.002, 0.073], [0.021 * shape.cw, 0.02, 0.017], 0.022, 'chin'),
    E([0, 0.104, 0.081], [0.054, 0.012, 0.014], 0.02, 'brow'),
    C([0, 0.093, 0.09], [0, 0.06, 0.107], 0.0062, 0.0088 * nw, 0.012, 'nose'),
    E([0, 0.054, 0.106], [0.0108 * nw, 0.0105, 0.011], 0.01, 'nose'),
    E([0, 0.029, 0.094], [0.021, 0.0072 * lf, 0.0095 * lf], 0.006, 'lips'),
    E([0, 0.015, 0.092], [0.019, 0.0085 * lf, 0.0095 * lf], 0.006, 'lips'),
    { ...E([0, 0.0222, 0.1], [0.0218, 0.0017, 0.021], 0.002, 'mouth'), sub: true },
    cone(T([0, -0.11, -0.016]), T([0, 0.035, -0.02]), 0.0495, 0.047, rig.index.neck_01, 0.03, 'neck'),
  ];
  for (const side of SIDES) {
    const sx = side === 'l' ? 1 : -1;
    prims.push(
      C([sx * 0.058 * shape.jw, 0.05, -0.006], [sx * 0.021 * shape.cw, -0.004, 0.066], 0.021, 0.017, 0.025, 'jaw'),
      E([sx * 0.046, 0.071, 0.062], [0.026, 0.017, 0.02], 0.02, 'cheekbone'),
      E([sx * 0.041, 0.043, 0.066], [0.025, 0.025, 0.02], 0.025, 'cheek'),
      E([sx * 0.011, 0.05, 0.098], [0.0085 * nw, 0.007, 0.008], 0.008, 'nose'),
      E([sx * 0.079, 0.072, -0.008], [0.011, 0.029, 0.019], 0.01, 'ear', rotationMatrix(0, sx * 0.25, sx * -0.08)),
      E([sx * 0.079, 0.046, -0.004], [0.007, 0.009, 0.008], 0.008, 'ear'),
      { ...E([sx * 0.031, 0.082, 0.0865], [0.0155, eyeRy, 0.0115], 0.004, 'socket'), sub: true }
    );
  }
  const info: HeadInfo = {
    origin: o,
    eye: { l: T([0.031, 0.082, 0.0728]), r: T([-0.031, 0.082, 0.0728]) },
    eyeRadius: 0.0128 * hs,
    mouth: T([0, 0.0222, 0.1]),
    scale: hs,
  };
  return { prims, info };
}

// ------------------------------------------------------------------ hair
export function hairModel(spec: AvatarSpec, rig: RigDef, info: HeadInfo): SdfModel | null {
  const H = rig.index.head;
  const HB = rig.index.hair_back;
  const o = info.origin;
  const hs = info.scale;
  const T = (v: Vec3): Vec3 => [o[0] + v[0] * hs, o[1] + v[1] * hs, o[2] + v[2] * hs];
  const R = (r: Vec3): Vec3 => [r[0] * hs, r[1] * hs, r[2] * hs];
  const E = (c: Vec3, r: Vec3, k: number, bone = H, rot?: number[]) => ell(T(c), R(r), bone, k * hs, 'hair', rot);
  const C = (a: Vec3, b: Vec3, ra: number, rb: number, k: number, bone = H) => cone(T(a), T(b), ra * hs, rb * hs, bone, k * hs, 'hair');
  const style = spec.hairStyle;
  const prims: Prim[] = [];
  let thick = 0.008;
  let sideLine = 0.1; // hairline height at the sides (local)
  let backLine = 0.02;
  let frontLine = 0.135;
  let bottom = -0.4;
  let amp = 0.0016;
  let freq = 140;
  let waves = 0;
  switch (style) {
    case 'short':
      thick = 0.009;
      sideLine = 0.072; // tapers down past the temples instead of a bowl line
      backLine = -0.035; // nape
      prims.push(E([0, 0.168, 0.005], [0.072, 0.045, 0.088], 0.04), E([0.012, 0.15, 0.072], [0.066, 0.024, 0.032], 0.03, H, rotationMatrix(0, 0, -0.18)));
      break;
    case 'spiky':
      thick = 0.008;
      for (let i = 0; i < 7; i++) {
        const a = -0.9 + i * 0.3;
        prims.push(C([Math.sin(a) * 0.04, 0.16, 0.03 + Math.cos(a) * 0.02], [Math.sin(a) * 0.07, 0.225, 0.02 + Math.cos(a) * 0.04], 0.022, 0.004, 0.02));
      }
      break;
    case 'bun':
      thick = 0.0055;
      sideLine = 0.07;
      prims.push(E([0, 0.19, -0.075], [0.046, 0.044, 0.044], 0.02));
      amp = 0.001;
      break;
    case 'bob':
      thick = 0.011;
      sideLine = -0.005;
      backLine = -0.01;
      bottom = 0.0;
      prims.push(E([0, 0.07, -0.012], [0.1, 0.105, 0.112], 0.04), E([0.0, 0.142, 0.08], [0.07, 0.022, 0.03], 0.03));
      break;
    case 'long':
    case 'wavy':
      thick = 0.009;
      sideLine = -0.26;
      backLine = -0.3;
      bottom = style === 'wavy' ? -0.27 : -0.3;
      waves = style === 'wavy' ? 1 : 0;
      prims.push(
        E([0, 0.02, -0.06], [0.094, 0.17, 0.06], 0.05, HB),
        E([0, -0.17, -0.07], [0.085, 0.1, 0.045], 0.05, HB),
        C([0.074, 0.08, 0.006], [0.07, -0.12, -0.01], 0.022, 0.02, 0.03),
        C([-0.074, 0.08, 0.006], [-0.07, -0.12, -0.01], 0.022, 0.02, 0.03),
        E([0.01, 0.148, 0.07], [0.07, 0.026, 0.034], 0.03, H, rotationMatrix(0, 0, -0.25))
      );
      break;
    case 'curly':
      thick = 0.018;
      sideLine = 0.06;
      amp = 0.006;
      freq = 55;
      prims.push(E([0, 0.15, -0.01], [0.095, 0.075, 0.11], 0.05));
      break;
    case 'afro':
      thick = 0.01;
      sideLine = 0.05;
      amp = 0.008;
      freq = 70;
      prims.push(E([0, 0.135, -0.02], [0.135, 0.125, 0.14], 0.05));
      frontLine = 0.13;
      break;
  }
  // cranium cap
  prims.unshift(E([0, 0.107, -0.013], [0.079 + thick, 0.092 + thick, 0.098 + thick], 0.03));
  const ox = o[0], oy = o[1], oz = o[2];
  const lineAt = (lx: number, lz: number) => {
    const a = Math.atan2(lx, lz); // 0 = front
    const f = (1 + Math.cos(a)) / 2; // 1 front, 0 back
    const sideness = Math.sin(a) ** 2;
    const base = backLine + (frontLine - backLine) * f ** 1.4;
    return base * (1 - sideness) + sideLine * sideness;
  };
  // short styles thin out toward the hairline (a soft fade, not a helmet edge)
  const fade = style === 'short' || style === 'spiky' || style === 'curly' || style === 'afro' ? thick * 0.75 : thick * 0.35;
  const model: SdfModel = {
    prims,
    displaceAmp: amp * 1.2 + waves * 0.006 + fade * hs,
    displace: (x, y, z) => {
      const lx = (x - ox) / hs, ly = (y - oy) / hs, lz = (z - oz) / hs;
      const strands = (valueNoise3(lx * 60, ly * 6, lz * 60) - 0.5) * amp * 1.4;
      const fine = (valueNoise3(lx * freq, ly * freq * 0.35, lz * freq) - 0.5) * amp;
      const wave = waves ? Math.sin(ly * 70 + Math.atan2(lx, lz) * 3) * 0.0035 * Math.max(0, Math.min(1, (0.08 - ly) * 8)) : 0;
      const t = Math.max(0, Math.min(1, (ly - lineAt(lx, lz)) / 0.035));
      const taper = (1 - t * t * (3 - 2 * t)) * fade;
      return (strands + fine + wave + taper) * hs;
    },
    clip: (x, y, z) => {
      const lx = (x - ox) / hs, ly = (y - oy) / hs, lz = (z - oz) / hs;
      const line = lineAt(lx, lz);
      // keep the face open: nothing in front of the face below the fringe
      const faceCut = lz > 0.035 && ly < frontLine - 0.012 && Math.abs(lx) < 0.07 ? (frontLine - 0.012 - ly) : -1;
      const dLine = (line - ly) * hs;
      const dBottom = (bottom - ly) * hs;
      return Math.max(dLine, dBottom, faceCut * hs);
    },
  };
  return model;
}

// ------------------------------------------------------------------ garments
export interface GarmentModel {
  model: SdfModel;
  kind: 'top' | 'bottom' | 'shoes' | 'beard';
  side?: Side;
}

export function topModel(spec: AvatarSpec, rig: RigDef, body: Prim[]): SdfModel {
  const s = spec.s;
  // must stay thicker than trousers (0.0068 + noise) so the waistband never pokes through the hem
  const t = { tshirt: 0.0098, sweater: 0.0125, hoodie: 0.014, dress: 0.0085 }[spec.top];
  const long = spec.top === 'sweater' || spec.top === 'hoodie';
  // glutes are left out on purpose: a top hangs from the back, it does not
  // shrink-wrap the seat (that produced a "diaper" silhouette)
  const tags = new Set(['pelvis', 'abdomen', 'rib', 'chest', 'bust', 'trap', 'delt', 'upperarm']);
  if (long) tags.add('forearm');
  const prims = body.filter((p) => tags.has(p.tag || '')).map((p) => dilate(p, t));
  const pel = restOf(rig, 'pelvis');
  const neck = restOf(rig, 'neck_01');
  const knee = restOf(rig, 'calf_l');
  if (spec.top === 'hoodie') {
    prims.push(ell([0, neck[1] + 0.02, -0.085], [0.1, 0.07, 0.06], rig.index.spine_03, 0.05, 'hood'));
  }
  if (spec.top === 'dress') {
    prims.push(cone([0, pel[1] + 0.03, -0.012], [0, knee[1] - 0.02, -0.02], spec.hipHalf + 0.012, 0.25, rig.index.pelvis, 0.06, 'skirt'));
  }
  const hemY = spec.top === 'dress' ? knee[1] - 0.04 : pel[1] - (spec.top === 'tshirt' ? 0.02 : 0.04) * s;
  const scoop = { tshirt: 0.03, sweater: 0.018, hoodie: 0.01, dress: 0.055 }[spec.top];
  const neckY = neck[1] - 0.022;
  const sleeveLen = (long ? 0.525 : 0.14) * s;
  const arms = (['l', 'r'] as Side[]).map((side) => ({ sh: restOf(rig, `upperarm_${side}`), dir: rig.armDir[side] }));
  return {
    prims,
    displaceAmp: 0.0025,
    displace: (x, y, z) => (valueNoise3(x * 38, y * 22, z * 38) - 0.5) * (spec.top === 'sweater' ? 0.003 : 0.0022),
    clip: (x, y, z) => {
      let d = hemY - y;
      const r = Math.hypot(x, z + 0.02);
      if (r < 0.095) {
        const scoopHere = z > 0 ? scoop * Math.max(0, 1 - (x / 0.075) ** 2) : 0;
        d = Math.max(d, y - (neckY - scoopHere + (r / 0.095) ** 4 * 0.05));
      }
      for (const { sh, dir } of arms) {
        const vx = x - sh[0], vy = y - sh[1], vz = z - sh[2];
        const tt = vx * dir[0] + vy * dir[1] + vz * dir[2];
        const rx = vx - dir[0] * tt, ry = vy - dir[1] * tt, rz = vz - dir[2] * tt;
        if (tt > 0 && Math.hypot(rx, ry, rz) < 0.085) d = Math.max(d, tt - sleeveLen);
      }
      return d;
    },
  };
}

export function bottomModel(spec: AvatarSpec, rig: RigDef, body: Prim[]): SdfModel | null {
  if (spec.top === 'dress') return null;
  const t = 0.0068;
  const tags = new Set(['pelvis', 'glute', 'abdomen', 'thigh', 'knee', 'calf']);
  const prims = body.filter((p) => tags.has(p.tag || '')).map((p) => dilate(p, t));
  const waistY = restOf(rig, 'spine_01')[1] + 0.005;
  const ankleY = 0.118 * spec.s;
  return {
    prims,
    displaceAmp: 0.002,
    displace: (x, y, z) => (valueNoise3(x * 30, y * 14, z * 30) - 0.5) * 0.0022,
    clip: (_x, y) => Math.max(y - waistY, ankleY - y),
  };
}

export function shoeModel(spec: AvatarSpec, rig: RigDef, body: Prim[], side: Side): SdfModel {
  const footBones = new Set([rig.index[`foot_${side}`], rig.index[`ball_${side}`]]);
  const prims = body.filter((p) => footBones.has(p.bone)).map((p) => dilate(p, 0.0095));
  const ankle = restOf(rig, `foot_${side}`);
  const ball = restOf(rig, `ball_${side}`);
  const cz = (ankle[2] - 0.06 + ball[2] + 0.075) / 2;
  const half = (ball[2] + 0.08 - (ankle[2] - 0.065)) / 2;
  prims.push(box([ball[0] * 0.98, 0.014, cz], [0.043, 0.014, half], 0.012, rig.index[`foot_${side}`], 0.012, 'sole'));
  const top = spec.shoes === 'boots' ? ankle[1] + 0.13 : spec.shoes === 'flats' ? 0.05 : ankle[1] + 0.032;
  if (spec.shoes === 'boots') {
    prims.push(cone([ankle[0], ankle[1] - 0.02, ankle[2]], [ankle[0], ankle[1] + 0.13, ankle[2] + 0.004], 0.043, 0.045, rig.index[`calf_${side}`], 0.02, 'shaft'));
  }
  return { prims, clip: (_x, y) => y - top };
}

export function beardModel(spec: AvatarSpec, rig: RigDef, head: Prim[], info: HeadInfo): SdfModel | null {
  if (spec.facialHair !== 'beard' && spec.facialHair !== 'mustache') return null;
  const o = info.origin, hs = info.scale;
  let prims: Prim[];
  if (spec.facialHair === 'beard') {
    prims = head.filter((p) => ['jaw', 'chin', 'cheek'].includes(p.tag || '')).map((p) => dilate(p, 0.0045 * hs));
    prims.push(ell([o[0], o[1] + 0.031 * hs, o[2] + 0.098 * hs], [0.024 * hs, 0.006 * hs, 0.008 * hs], rig.index.head, 0.01, 'stache'));
  } else {
    prims = [ell([o[0], o[1] + 0.033 * hs, o[2] + 0.099 * hs], [0.026 * hs, 0.0065 * hs, 0.008 * hs], rig.index.head, 0.01, 'stache')];
  }
  const lips = head.filter((p) => p.tag === 'lips').map((p) => ({ ...dilate(p, 0.0015), sub: true, k: 0.003 }));
  return {
    prims: [...prims, ...lips],
    displaceAmp: 0.0025,
    displace: (x, y, z) => (valueNoise3(x * 260, y * 160, z * 260) - 0.5) * 0.0025,
    clip: (_x, y, z) => {
      const ly = (y - o[1]) / hs, lz = (z - o[2]) / hs;
      return Math.max((ly - (spec.facialHair === 'beard' ? 0.062 : 0.045)) * hs, (-0.005 - lz) * hs);
    },
  };
}
