import type { AvatarConfig } from '../../types';
import type { Vec3 } from '../core/sdf';

/**
 * LoveVerse humanoid asset standard (see ANIMATION_SYSTEM.md):
 *  - Units: metres. +Y up. Character faces +Z. Character's left is +X.
 *  - Bone names follow the UE5 Mannequin convention so authored clips and
 *    TRELLIS/Blender exports can be retargeted 1:1 (pelvis, spine_01..03,
 *    neck_01, head, clavicle_l, upperarm_l, lowerarm_l, hand_l, index_01_l ...).
 *  - Rest pose: A-pose, arms 50 degrees below horizontal, identity local
 *    rotations (bone axes == model axes at rest).
 */

export type Side = 'l' | 'r';
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export type Finger = (typeof FINGERS)[number];

export interface AvatarSpec {
  height: number; // metres
  s: number; // height / 1.75
  presentation: 'masculine' | 'feminine' | 'neutral';
  build: 'slim' | 'average' | 'athletic' | 'curvy' | 'broad';
  shoulderHalf: number;
  hipHalf: number;
  waist: number;
  chest: number;
  bust: number;
  limb: number; // limb thickness multiplier
  faceShape: 'round' | 'oval' | 'square' | 'heart';
  eyeShape: 'almond' | 'round' | 'hooded';
  noseType: 'cute' | 'button' | 'straight';
  lipFullness: number;
  skin: string;
  hairStyle: AvatarConfig['hairStyle'];
  hairColor: string;
  eyeColor: string;
  browColor: string;
  lipColor: string;
  facialHair: 'none' | 'stubble' | 'beard' | 'mustache';
  makeup: 'none' | 'natural' | 'glam';
  top: 'tshirt' | 'hoodie' | 'sweater' | 'dress';
  topColor: string;
  bottomColor: string;
  shoes: 'sneakers' | 'boots' | 'flats';
  shoesColor: string;
  glasses: 'none' | 'round' | 'square' | 'sunglasses';
  accessory: NonNullable<AvatarConfig['accessory']>;
  jewelry: 'none' | 'necklace' | 'earrings' | 'both';
}

export function resolveSpec(c: AvatarConfig): AvatarSpec {
  const presentation = c.genderPresentation || c.bodyType || (['long', 'wavy', 'bun', 'bob'].includes(c.hairStyle) ? 'feminine' : 'masculine');
  const fem = presentation === 'feminine' ? 1 : presentation === 'neutral' ? 0.5 : 0;
  const build = c.build || 'average';
  const bw = { slim: 0.93, average: 1, athletic: 1.05, curvy: 1.02, broad: 1.1 }[build];
  const height = Math.min(2.0, Math.max(1.5, (c.heightCm || (fem > 0.5 ? 167 : 178)) / 100));
  return {
    height,
    s: height / 1.75,
    presentation: presentation as AvatarSpec['presentation'],
    build,
    shoulderHalf: (0.19 - fem * 0.024) * (build === 'broad' ? 1.07 : build === 'slim' ? 0.96 : 1),
    hipHalf: (0.158 + fem * 0.02) * (build === 'curvy' ? 1.08 : build === 'slim' ? 0.95 : 1),
    waist: (0.138 - fem * 0.018) * bw,
    chest: (0.165 - fem * 0.02) * bw,
    bust: fem * (build === 'curvy' ? 1.15 : 1),
    limb: bw * (1 - fem * 0.06),
    faceShape: c.faceShape || (fem > 0.5 ? 'oval' : 'square'),
    eyeShape: c.eyeShape || 'almond',
    noseType: c.noseType || 'straight',
    lipFullness: c.lipFullness ?? (fem > 0.5 ? 1.15 : 0.95),
    skin: c.skinColor || '#E8B894',
    hairStyle: c.hairStyle || 'short',
    hairColor: c.hairColor || '#3B2414',
    eyeColor: c.eyeColor || '#4E3424',
    browColor: c.eyebrowColor || c.hairColor || '#3B2414',
    lipColor: c.lipColor || (fem > 0.5 ? '#C85A6A' : '#B87068'),
    facialHair: c.facialHair || 'none',
    makeup: c.makeup || 'none',
    top: c.shirtStyle || (fem > 0.5 ? 'sweater' : 'tshirt'),
    topColor: c.shirtColor || '#5C7CBA',
    bottomColor: c.pantsColor || '#2D3447',
    shoes: c.footwear || 'sneakers',
    shoesColor: c.shoesColor || '#F2F2F2',
    glasses: c.glasses || (c.accessory === 'glasses' ? 'round' : 'none'),
    accessory: c.accessory || 'none',
    jewelry: c.jewelry || (c.accessory === 'earrings' ? 'earrings' : 'none'),
  };
}

export interface RigDef {
  names: string[];
  parents: number[];
  rest: Vec3[]; // model-space rest positions
  index: Record<string, number>;
  /** frames used by procedural animation */
  armDir: Record<Side, Vec3>;
  palmNormal: Record<Side, Vec3>;
  fingerAxis: Record<Side, Vec3>;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export const A_POSE_DEG = 50;

export function buildRig(spec: AvatarSpec): RigDef {
  const s = spec.s;
  const names: string[] = [];
  const parents: number[] = [];
  const rest: Vec3[] = [];
  const index: Record<string, number> = {};
  const bone = (name: string, parent: string | null, pos: Vec3) => {
    index[name] = names.length;
    names.push(name);
    parents.push(parent ? index[parent] : -1);
    rest.push(pos);
    return pos;
  };

  bone('root', null, [0, 0, 0]);
  bone('pelvis', 'root', [0, 0.98 * s, 0]);
  bone('spine_01', 'pelvis', [0, 1.05 * s, -0.01]);
  bone('spine_02', 'spine_01', [0, 1.17 * s, -0.012]);
  bone('spine_03', 'spine_02', [0, 1.3 * s, -0.008]);
  bone('neck_01', 'spine_03', [0, 1.455 * s, -0.018]);
  const head = bone('head', 'neck_01', [0, 1.555 * s, -0.004]);
  bone('hair_back', 'head', add(head, [0, 0.05, -0.08]));

  const a = (A_POSE_DEG * Math.PI) / 180;
  const armDir: Record<Side, Vec3> = { l: [Math.cos(a), -Math.sin(a), 0], r: [-Math.cos(a), -Math.sin(a), 0] };
  const palmNormal: Record<Side, Vec3> = { l: [-Math.sin(a), -Math.cos(a), 0], r: [Math.sin(a), -Math.cos(a), 0] };
  const fingerAxis: Record<Side, Vec3> = { l: [0, 0, -1], r: [0, 0, 1] };

  for (const side of ['l', 'r'] as Side[]) {
    const sx = side === 'l' ? 1 : -1;
    const dir = armDir[side];
    const n = palmNormal[side];
    bone(`clavicle_${side}`, 'spine_03', [sx * 0.03, 1.425 * s, 0.01]);
    const sh = bone(`upperarm_${side}`, `clavicle_${side}`, [sx * spec.shoulderHalf * s, 1.425 * s, -0.022]);
    const el = bone(`lowerarm_${side}`, `upperarm_${side}`, add(sh, scale(dir, 0.285 * s)));
    const wr = bone(`hand_${side}`, `lowerarm_${side}`, add(el, scale(dir, 0.255 * s)));
    const fz: Record<Finger, number> = { thumb: 0.022, index: 0.028, middle: 0.0095, ring: -0.0095, pinky: -0.026 };
    const lens: Record<Finger, [number, number, number]> = {
      thumb: [0.036, 0.03, 0.026],
      index: [0.043, 0.026, 0.021],
      middle: [0.047, 0.029, 0.022],
      ring: [0.043, 0.027, 0.021],
      pinky: [0.034, 0.021, 0.019],
    };
    for (const f of FINGERS) {
      let base: Vec3;
      let fdir: Vec3;
      if (f === 'thumb') {
        base = add(add(add(wr, scale(dir, 0.024 * s)), [0, 0, 0.021 * s]), scale(n, 0.012 * s));
        fdir = norm(add(add(scale(dir, 0.62), [0, 0, 0.62]), scale(n, 0.34)));
      } else {
        const knuckleReach = f === 'middle' ? 0.096 : f === 'index' || f === 'ring' ? 0.093 : 0.085;
        base = add(add(wr, scale(dir, knuckleReach * s)), [0, 0, fz[f] * s]);
        const spread = f === 'index' ? 0.1 : f === 'pinky' ? -0.17 : f === 'ring' ? -0.08 : 0;
        fdir = norm(add(dir, [0, 0, spread]));
      }
      let p = bone(`${f}_01_${side}`, `hand_${side}`, base);
      p = bone(`${f}_02_${side}`, `${f}_01_${side}`, add(p, scale(fdir, lens[f][0] * s)));
      p = bone(`${f}_03_${side}`, `${f}_02_${side}`, add(p, scale(fdir, lens[f][1] * s)));
      bone(`${f}_tip_${side}`, `${f}_03_${side}`, add(p, scale(fdir, lens[f][2] * s)));
    }
    const hip = bone(`thigh_${side}`, 'pelvis', [sx * spec.hipHalf * 0.58 * s, 0.925 * s, 0]);
    const knee = bone(`calf_${side}`, `thigh_${side}`, [hip[0] * 1.02, 0.505 * s, 0.006]);
    bone(`foot_${side}`, `calf_${side}`, [knee[0] * 1.02, 0.085 * s, -0.024]);
    bone(`ball_${side}`, `foot_${side}`, [knee[0] * 1.06, 0.034, 0.118 * s]);
  }
  return { names, parents, rest, index, armDir, palmNormal, fingerAxis };
}

export function restOf(rig: RigDef, name: string): Vec3 {
  return rig.rest[rig.index[name]];
}
