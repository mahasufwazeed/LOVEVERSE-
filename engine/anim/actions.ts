import * as THREE from 'three';
import type { InteractionMeta } from '../shared/interactions';
import type { ActionLayer, Character, Grip, HandGoal } from './Character';
import { smooth } from './Character';

// Procedural interaction programs. Every program is a pure function of the
// shared clock (t = seconds since the server's actionAt), both characters and
// the anchors, so the two clients compute identical motion. These are the
// documented *procedural fallback* clips (see ANIMATION_SYSTEM.md) until
// authored paired clips are retargeted onto the rig.

export interface Anchor {
  x: number;
  z: number;
  yaw: number;
  slot?: string;
}

export interface ActionCtx {
  meta: InteractionMeta;
  role: 'initiator' | 'receiver';
  t: number;
  dur: number; // 0 = loop
  release: number; // 0..1 when the action is being released (end/cancel)
  self: Character;
  partner: Character | null;
  anchor: Anchor;
  partnerAnchor: Anchor | null;
  world: { tv: THREE.Vector3; window: THREE.Vector3; table: THREE.Vector3; counter: THREE.Vector3; plant: THREE.Vector3; fire: THREE.Vector3 };
}

export interface ActionOutput extends ActionLayer {
  root?: { x: number; z: number; yaw: number };
  props?: Partial<Record<'l' | 'r', string | null>>;
  events?: string[]; // one-shot events fired when crossing their time
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const ramp = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
const pulse = (t: number, a: number, b: number, c: number, d: number) => ramp(t, a, b) * (1 - ramp(t, c, d));

function envelope(c: ActionCtx, inTime = 0.8, outTime = 1.0) {
  const ein = ramp(c.t, 0, inTime);
  const eout = c.dur > 0 ? 1 - ramp(c.t, c.dur - outTime, c.dur) : 1;
  return Math.min(ein, eout) * (1 - c.release);
}

function hand(target: THREE.Vector3, weight: number, palm?: THREE.Vector3, pole?: THREE.Vector3): HandGoal {
  return { target, weight, palm, pole };
}

/** Partner-relative helpers. */
function frame(ch: Character) {
  const f = ch.forward();
  const r = ch.right();
  return { f, r, l: r.clone().negate() };
}

function sideOfPartner(c: ActionCtx): 'l' | 'r' {
  if (!c.partner) return 'r';
  const d = c.partner.pos.clone().sub(c.self.pos);
  return d.dot(c.self.right()) > 0 ? 'r' : 'l';
}

const lookAtPartnerEyes = (c: ActionCtx) => (c.partner ? c.partner.eyePos() : null);

// ---------------------------------------------------------------- programs
type Program = (c: ActionCtx) => ActionOutput;

const hug: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 1.0, 1.1);
  const over = c.self.height >= p.height - 0.005 ? c.role === 'initiator' || c.self.height > p.height + 0.03 : false;
  const pf = frame(p);
  const back = pf.f.clone().negate();
  const base = p.bonePos(over ? 'spine_03' : 'spine_02');
  const hands: ActionLayer['hands'] = {};
  for (const side of ['l', 'r'] as const) {
    const sx = side === 'l' ? 1 : -1;
    // my left hand wraps around to the partner's right side of their back
    const lat = pf.r.clone().multiplyScalar(sx * (over ? 0.06 : 0.08));
    const target = base.clone().addScaledVector(back, over ? 0.1 : 0.115).add(lat).addScaledVector(UP, (side === 'l' ? 0.05 : -0.07) * (over ? 1 : 0.6));
    const sh = c.self.bonePos(`upperarm_${side}`);
    const pole = sh.clone().addScaledVector(frame(c.self).l, sx * 0.7).addScaledVector(UP, -0.25);
    hands[side] = hand(target, ramp(c.t, 0.25, 1.0), pf.f.clone(), pole);
  }
  const sway = Math.sin(c.t * 1.3) * 0.035 * ramp(c.t, 1.2, 2);
  return {
    weight: w,
    hands,
    fk: {
      spine_01: [0.05, sway, 0],
      spine_02: [0.06, 0, 0],
      neck_01: [0.08, 0.3, 0.12],
      head: [0.1, 0.4, 0.18],
    },
    pelvis: [0, 0, 0.02],
    tiptoe: over ? 0 : Math.min(0.6, Math.max(0, (p.height - c.self.height) * 4)),
    look: null,
    lookWeight: 0,
    eyesClosed: ramp(c.t, 1.1, 1.6),
    grips: { l: 'flat', r: 'flat' },
    expression: c.meta.expression[c.role === 'initiator' ? 0 : 1],
  };
};

const kiss: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 1.0, 1.2);
  const mid = c.self.mouthPos().lerp(p.mouthPos(), 0.5);
  const contact = ramp(c.t, 0.5, 1.4);
  const reachTarget = c.self.mouthPos().lerp(mid, contact);
  const pf = frame(p);
  const tall = c.self.height >= p.height;
  const hands: ActionLayer['hands'] = {};
  if (c.role === 'initiator') {
    hands.r = hand(p.bonePos('head').addScaledVector(pf.l, 0.085).addScaledVector(UP, 0.02).addScaledVector(pf.f, 0.03), ramp(c.t, 0.4, 1.3), pf.r.clone());
    hands.l = hand(p.bonePos('spine_01').addScaledVector(pf.r, 0.13).addScaledVector(pf.f.clone().negate(), 0.02), ramp(c.t, 0.2, 1.0), pf.l.clone());
  } else {
    hands.l = hand(p.bonePos('spine_03').addScaledVector(pf.f, 0.12).addScaledVector(pf.r, 0.09), ramp(c.t, 0.3, 1.1), pf.f.clone().negate());
    hands.r = hand(p.bonePos('upperarm_l').addScaledVector(UP, 0.02).addScaledVector(pf.f, 0.03), ramp(c.t, 0.3, 1.1), pf.f.clone().negate());
  }
  return {
    weight: w,
    reach: { target: reachTarget, weight: 0.9 * contact },
    hands,
    fk: { head: [0, 0, 0.32 * ramp(c.t, 0.3, 1.0)], spine_01: [0.04, 0, 0] },
    tiptoe: tall ? 0 : Math.min(0.9, (p.height - c.self.height) * 6),
    look: lookAtPartnerEyes(c),
    lookWeight: 0.4 * (1 - contact),
    eyesClosed: ramp(c.t, 0.9, 1.3),
    morph: { pucker: 0.55 * pulse(c.t, 0.8, 1.3, Math.max(1.4, c.dur - 1.3), Math.max(1.5, c.dur - 0.8)) },
    grips: { l: 'flat', r: 'flat' },
    expression: c.meta.expression[c.role === 'initiator' ? 0 : 1],
  };
};

const foreheadKiss: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 1.0, 1.0);
  const pf = frame(p);
  const giver = c.role === 'initiator';
  if (giver) {
    const info = p.avatar.headInfo;
    const forehead = V(0, 0.118 * info.scale, 0.09 * info.scale).applyMatrix4(p.b('head').matrixWorld);
    return {
      weight: w,
      reach: { target: c.self.mouthPos().lerp(forehead, ramp(c.t, 0.5, 1.4)), weight: 0.9 },
      hands: {
        l: hand(p.bonePos('upperarm_r').addScaledVector(UP, 0.03), ramp(c.t, 0.2, 1.0), pf.f.clone().negate()),
        r: hand(p.bonePos('upperarm_l').addScaledVector(UP, 0.03), ramp(c.t, 0.2, 1.0), pf.f.clone().negate()),
      },
      eyesClosed: ramp(c.t, 1.2, 1.5),
      morph: { pucker: 0.45 * pulse(c.t, 1.0, 1.4, c.dur - 1.5, c.dur - 1.0) },
      look: null,
      lookWeight: 0,
      grips: { l: 'flat', r: 'flat' },
      expression: c.meta.expression[0],
    };
  }
  return {
    weight: w,
    fk: { neck_01: [0.12, 0, 0], head: [0.12, 0, 0] },
    hands: {
      l: hand(p.bonePos('spine_01').addScaledVector(pf.r, 0.13), ramp(c.t, 0.3, 1.1), pf.l.clone()),
      r: hand(p.bonePos('spine_01').addScaledVector(pf.l, 0.13), ramp(c.t, 0.3, 1.1), pf.r.clone()),
    },
    eyesClosed: ramp(c.t, 1.0, 1.4),
    look: null,
    lookWeight: 0,
    grips: { l: 'flat', r: 'flat' },
    expression: c.meta.expression[1],
  };
};

const cheekKiss: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.8, 0.8);
  if (c.role === 'initiator') {
    const info = p.avatar.headInfo;
    const cheek = V(-0.05 * info.scale, 0.05 * info.scale, 0.07 * info.scale).applyMatrix4(p.b('head').matrixWorld);
    return {
      weight: w,
      reach: { target: c.self.mouthPos().lerp(cheek, ramp(c.t, 0.4, 1.2)), weight: 0.9 },
      hands: { l: hand(p.bonePos('upperarm_r'), ramp(c.t, 0.2, 0.9), frame(p).f.clone().negate()) },
      morph: { pucker: 0.5 * pulse(c.t, 0.9, 1.2, c.dur - 1.4, c.dur - 1.0) },
      eyesClosed: pulse(c.t, 1.1, 1.3, c.dur - 1.3, c.dur - 1.0),
      look: null,
      lookWeight: 0,
      grips: { l: 'flat' },
      expression: c.meta.expression[0],
    };
  }
  return { weight: w, fk: { head: [0, -0.25, -0.12] }, look: lookAtPartnerEyes(c), lookWeight: 0.3, expression: c.meta.expression[1] };
};

const sideHug: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.9, 1.0);
  const side = sideOfPartner(c);
  const sx = side === 'l' ? 1 : -1;
  const over = c.self.height >= p.height;
  const away = p.pos.clone().sub(c.self.pos).setY(0).normalize();
  const target = p.bonePos(over ? 'spine_03' : 'spine_01').addScaledVector(away, 0.17).addScaledVector(frame(p).f, -0.04).addScaledVector(UP, over ? 0.07 : 0);
  return {
    weight: w,
    hands: { [side]: hand(target, ramp(c.t, 0.2, 1.0), away.clone().negate()) },
    fk: { spine_02: [0, 0, -sx * 0.07], neck_01: [0, 0, -sx * 0.15], head: [0, sx * 0.15, -sx * 0.2] },
    look: null,
    lookWeight: 0,
    grips: { [side]: 'flat' },
    expression: c.meta.expression[c.role === 'initiator' ? 0 : 1],
  };
};

const holdHands: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.7, 0.7);
  const side = sideOfPartner(c);
  const myHip = c.self.bonePos('pelvis'), pHip = p.bonePos('pelvis');
  const meet = myHip.clone().lerp(pHip, 0.5);
  meet.y = 0.47 * (c.self.height + p.height) / 2 + 0.02;
  meet.addScaledVector(c.self.forward(), 0.06);
  const toPartner = pHip.clone().sub(myHip).setY(0).normalize();
  return {
    weight: w,
    hands: { [side]: hand(meet.addScaledVector(toPartner, -0.025), ramp(c.t, 0.1, 0.7), toPartner) },
    grips: { [side]: 'interlace' as Grip },
    look: c.self.speed > 0.2 ? null : lookAtPartnerEyes(c),
    lookWeight: 0.4,
    expression: c.meta.expression[c.role === 'initiator' ? 0 : 1],
  };
};

function seatedLean(c: ActionCtx, amount: number) {
  const side = sideOfPartner(c);
  return { side, sx: side === 'l' ? 1 : -1, amount };
}

const cuddle: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 1.2, 1.0);
  const { side, sx } = seatedLean(c, 0);
  if (c.role === 'initiator') {
    const away = p.pos.clone().sub(c.self.pos).setY(0).normalize();
    const shoulder = p.bonePos('spine_03').addScaledVector(away, 0.16).addScaledVector(UP, 0.08).addScaledVector(frame(p).f, -0.03);
    return {
      weight: w,
      hands: { [side]: hand(shoulder, ramp(c.t, 0.3, 1.2), away.clone().negate()) },
      fk: { spine_02: [0, 0, -sx * 0.05], head: [0.05, sx * 0.2, -sx * 0.15] },
      look: null,
      lookWeight: 0,
      eyesClosed: 0.4 * ramp(c.t, 2, 3),
      grips: { [side]: 'flat' },
      expression: c.meta.expression[0],
    } as ActionOutput;
  }
  const shoulder = p.bonePos(side === 'l' ? 'upperarm_r' : 'upperarm_l').addScaledVector(UP, 0.05);
  return {
    weight: w,
    fk: { spine_01: [0, 0, -sx * 0.1], spine_02: [0, 0, -sx * 0.12], neck_01: [0, 0, -sx * 0.25], head: [0, 0, -sx * 0.25] },
    reach: { target: c.self.mouthPos().lerp(shoulder, 0.45 * ramp(c.t, 0.5, 1.5)), weight: 0.5 },
    hands: { [side]: hand(p.bonePos('spine_02').addScaledVector(frame(p).f, 0.13), ramp(c.t, 0.6, 1.5), frame(p).f.clone().negate()) },
    eyesClosed: 0.7 * ramp(c.t, 1.5, 2.5),
    look: null,
    lookWeight: 0,
    grips: { [side]: 'flat' },
    expression: c.meta.expression[1],
  };
};

const headOnShoulder: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 1.2, 1.0);
  const { side, sx } = seatedLean(c, 0);
  if (c.role === 'receiver') return cuddle({ ...c });
  return { weight: w, fk: { head: [0.06, sx * 0.25, -sx * 0.2] }, look: p.bonePos('head'), lookWeight: 0.4, expression: c.meta.expression[0], hands: { [side]: hand(p.bonePos(`hand_${side === 'l' ? 'r' : 'l'}`), ramp(c.t, 0.8, 1.6)) } };
};

const highFive: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.3, 0.7);
  // right hand to right hand: both partners compute the same contact point
  // (midway between the two right shoulders, above the shorter head)
  const mid = c.self.bonePos('upperarm_r').lerp(p.bonePos('upperarm_r'), 0.5);
  const top = Math.min(c.self.bonePos('head').y, p.bonePos('head').y) + 0.12;
  mid.y = top;
  const toP = p.pos.clone().sub(c.self.pos).setY(0).normalize();
  const raise = ramp(c.t, 0.0, 0.5);
  const hit = pulse(c.t, 0.45, 0.62, 0.75, 1.0);
  const sh = c.self.bonePos('upperarm_r');
  const ready = sh.clone().addScaledVector(UP, 0.32).addScaledVector(toP, 0.18).addScaledVector(frame(c.self).r, 0.12);
  // the IK goal is the wrist, which sits a palm-length behind the contact
  const target = ready.lerp(mid.addScaledVector(toP, -0.085 * c.self.avatar.spec.s), hit);
  return {
    weight: w,
    hands: { r: hand(target, raise * (1 - ramp(c.t, 1.4, 2.2)), toP) },
    grips: { r: 'open' },
    fk: { spine_02: [0.04 * hit, 0, 0] },
    look: lookAtPartnerEyes(c),
    events: c.t > 0.6 ? ['impact'] : [],
    expression: c.meta.expression[0],
  };
};

const fistBump: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.3, 0.7);
  const mid = c.self.bonePos('spine_03').lerp(p.bonePos('spine_03'), 0.5);
  const toP = p.pos.clone().sub(c.self.pos).setY(0).normalize();
  const sh = c.self.bonePos('upperarm_r');
  const ready = sh.clone().addScaledVector(toP, 0.3).addScaledVector(UP, -0.12);
  const hit = pulse(c.t, 0.45, 0.62, 0.8, 1.1);
  return {
    weight: w,
    hands: { r: hand(ready.lerp(mid.addScaledVector(toP, -0.045), hit), ramp(c.t, 0, 0.45) * (1 - ramp(c.t, 1.4, 2.1)), toP.clone().cross(UP)) },
    grips: { r: 'fist' },
    look: lookAtPartnerEyes(c),
    events: c.t > 0.62 ? ['bump'] : [],
    expression: c.meta.expression[0],
  };
};

const wave: Program = (c) => {
  const w = envelope(c, 0.4, 0.6);
  const sh = c.self.bonePos('upperarm_r');
  const f = frame(c.self);
  const target = sh.clone().addScaledVector(UP, 0.36).addScaledVector(f.r, 0.2 + 0.07 * Math.sin(c.t * 9)).addScaledVector(f.f, 0.12);
  return { weight: w, hands: { r: hand(target, 1, f.f) }, grips: { r: 'open' }, look: lookAtPartnerEyes(c), expression: 'happy' };
};

const blowKiss: Program = (c) => {
  const w = envelope(c, 0.3, 0.6);
  const f = frame(c.self);
  const mouth = c.self.mouthPos().addScaledVector(f.f, 0.06);
  const out = c.self.bonePos('upperarm_r').addScaledVector(f.f, 0.5).addScaledVector(UP, 0.08);
  const k = ramp(c.t, 1.0, 1.5);
  return {
    weight: w,
    hands: { r: hand(mouth.lerp(out, k), 1, k > 0.5 ? UP.clone() : f.f.clone().negate()) },
    grips: { r: k > 0.5 ? 'open' : 'flat' },
    morph: { pucker: 0.7 * pulse(c.t, 0.3, 0.6, 1.0, 1.3) },
    look: lookAtPartnerEyes(c),
    events: c.t > 1.15 ? ['heart'] : [],
    expression: c.meta.expression[0],
  };
};

const flyingHearts: Program = (c) => {
  const w = envelope(c, 0.3, 0.6);
  const f = frame(c.self);
  const chest = c.self.bonePos('spine_03').addScaledVector(f.f, 0.28).addScaledVector(UP, 0.1 + 0.25 * ramp(c.t, 1.2, 1.8));
  return {
    weight: w,
    hands: { l: hand(chest.clone().addScaledVector(f.l, 0.035), 1, f.r.clone()), r: hand(chest.clone().addScaledVector(f.r, 0.035), 1, f.l.clone()) },
    grips: { l: 'grip', r: 'grip' },
    look: lookAtPartnerEyes(c),
    events: c.t > 1.4 ? ['hearts'] : [],
    expression: c.meta.expression[0],
  };
};

const playfulDance: Program = (c) => {
  const w = envelope(c, 0.6, 0.6);
  const beat = (c.t * 112) / 60;
  const f = frame(c.self);
  const sway = Math.sin(beat * Math.PI);
  const bounce = Math.abs(Math.sin(beat * Math.PI));
  const hl = c.self.bonePos('upperarm_l').addScaledVector(UP, 0.15 + 0.25 * Math.max(0, sway)).addScaledVector(f.l, 0.25).addScaledVector(f.f, 0.15);
  const hr = c.self.bonePos('upperarm_r').addScaledVector(UP, 0.15 + 0.25 * Math.max(0, -sway)).addScaledVector(f.r, 0.25).addScaledVector(f.f, 0.15);
  return {
    weight: w,
    pelvis: [0.05 * sway, -0.04 * bounce, 0],
    fk: { pelvis: [0, 0.15 * sway, 0.08 * sway], spine_02: [0, -0.1 * sway, -0.06 * sway], head: [0.08 * bounce, 0.1 * sway, 0.1 * sway] },
    hands: { l: hand(hl, 0.9, f.f), r: hand(hr, 0.9, f.f) },
    grips: { l: 'point', r: 'point' },
    look: lookAtPartnerEyes(c),
    expression: 'laughing',
  };
};

function pairCentre(c: ActionCtx) {
  const a = c.anchor, b = c.partnerAnchor!;
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, base: Math.atan2(b.x - a.x, b.z - a.z) };
}

const coupleDance: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 1.0, 1.0);
  const { x, z, base } = pairCentre(c);
  const beat = (c.t * 96) / 60;
  const spin = 0.32 * Math.max(0, c.t - 1.0);
  const ang = (c.role === 'initiator' ? base : base + Math.PI) + spin;
  const r = 0.18;
  const sway = Math.sin(beat * Math.PI);
  const root = { x: x - Math.sin(ang) * r, z: z - Math.cos(ang) * r, yaw: ang };
  const pf = frame(p);
  const f = frame(c.self);
  const lead = c.role === 'initiator';
  // held hands meet out to the leader's left at shoulder height
  const leaderAng = base + spin;
  const leaderLeft = V(Math.cos(leaderAng), 0, -Math.sin(leaderAng));
  const hold = V(x, 0, z).addScaledVector(leaderLeft, 0.33);
  hold.y = 0.8 * Math.min(c.self.height, p.height) + 0.02;
  const hands: ActionLayer['hands'] = lead
    ? { l: hand(hold, 1, pf.f.clone().negate().lerp(leaderLeft, 0.2)), r: hand(p.bonePos('spine_01').addScaledVector(pf.f, -0.1).addScaledVector(pf.r, 0.11), 1, pf.f.clone()) }
    : { r: hand(hold, 1, pf.f.clone().negate()), l: hand(p.bonePos('upperarm_r').addScaledVector(UP, 0.03).addScaledVector(pf.f, -0.02), 1, f.f.clone().negate().lerp(UP.clone().negate(), 0.5)) };
  return {
    weight: w,
    root,
    pelvis: [0.03 * sway, -0.025 * Math.abs(sway), 0],
    fk: { pelvis: [0, 0.06 * sway, 0.05 * sway], spine_02: [0, -0.04 * sway, -0.04 * sway], head: [0, 0.08, 0.1 * sway] },
    hands,
    grips: lead ? { l: 'grip', r: 'flat' } : { r: 'grip', l: 'flat' },
    look: lookAtPartnerEyes(c),
    lookWeight: 0.9,
    expression: c.meta.expression[lead ? 0 : 1],
  };
};

const spinPartner: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.6, 0.8);
  const { x, z } = pairCentre(c);
  const hold = V(x, Math.max(c.self.height, p.height) + 0.12, z);
  if (c.role === 'initiator') {
    return { weight: w, hands: { r: hand(hold, ramp(c.t, 0.2, 0.8) * (1 - ramp(c.t, 3.4, 4.0)), UP.clone().negate()) }, grips: { r: 'grip' }, look: lookAtPartnerEyes(c), expression: c.meta.expression[0] };
  }
  const spin = smooth((c.t - 0.8) / 2.4) * Math.PI * 2;
  return {
    weight: w,
    root: { x: c.anchor.x, z: c.anchor.z, yaw: c.anchor.yaw + spin },
    hands: { r: hand(hold, ramp(c.t, 0.2, 0.8) * (1 - ramp(c.t, 3.4, 4.0)), UP.clone()) },
    grips: { r: 'grip' },
    tiptoe: pulse(c.t, 0.7, 1.0, 3.0, 3.3),
    look: null,
    expression: 'laughing',
  };
};

const giveFlowers: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.6, 0.9);
  const f = frame(c.self);
  const toP = p.pos.clone().sub(c.self.pos).setY(0).normalize();
  const offerPt = c.self.bonePos('spine_03').lerp(p.bonePos('spine_03'), 0.5).addScaledVector(UP, -0.05);
  if (c.role === 'initiator') {
    const behind = c.self.bonePos('pelvis').addScaledVector(f.f, -0.2).addScaledVector(f.r, 0.08);
    const k = ramp(c.t, 0.8, 1.8);
    return {
      weight: w,
      hands: { r: hand(behind.lerp(offerPt, k), 1 - ramp(c.t, 2.8, 3.4), toP.clone().cross(UP)) },
      props: { r: c.t < 2.7 ? 'bouquet' : null },
      grips: { r: 'grip' },
      look: lookAtPartnerEyes(c),
      expression: c.t < 1.8 ? 'shy' : 'loving',
    };
  }
  const take = ramp(c.t, 1.9, 2.6);
  const smell = c.self.mouthPos().addScaledVector(f.f, 0.12).addScaledVector(UP, -0.05);
  const holdPt = offerPt.clone().lerp(smell, ramp(c.t, 2.9, 3.6));
  return {
    weight: w,
    hands: { l: hand(holdPt.clone().addScaledVector(f.l, 0.02), take, f.r.clone()), r: hand(holdPt.clone().addScaledVector(f.r, 0.02).addScaledVector(UP, -0.04), take, f.l.clone()) },
    props: { l: c.t >= 2.7 ? 'bouquet' : null },
    grips: { l: 'grip', r: 'grip' },
    eyesClosed: pulse(c.t, 3.6, 3.9, 4.4, 4.7),
    look: c.t > 2.7 && c.t < 4.4 ? null : lookAtPartnerEyes(c),
    expression: c.t < 2.5 ? 'surprised' : 'loving',
    events: c.t > 2.7 ? ['receive'] : [],
  };
};

const exchangeGifts: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.6, 0.9);
  const f = frame(c.self);
  const mine = c.self.bonePos('spine_02').addScaledVector(f.f, 0.25);
  const mid = c.self.bonePos('spine_02').lerp(p.bonePos('spine_02'), 0.5);
  const k = pulse(c.t, 0.8, 1.6, 2.6, 3.4);
  const at = mine.clone().lerp(mid, k);
  const swapped = c.t > 2.4;
  return {
    weight: w,
    hands: { l: hand(at.clone().addScaledVector(f.l, 0.09), 1, f.r.clone()), r: hand(at.clone().addScaledVector(f.r, 0.09), 1, f.l.clone()) },
    props: { r: swapped ? (c.role === 'initiator' ? 'gift_b' : 'gift_a') : c.role === 'initiator' ? 'gift_a' : 'gift_b' },
    grips: { l: 'flat', r: 'flat' },
    look: lookAtPartnerEyes(c),
    expression: c.t > 3.4 ? 'laughing' : 'excited',
    events: swapped ? ['swap'] : [],
  };
};

const sitTogether: Program = (c) => {
  const w = envelope(c, 1.0, 0.8);
  const { side, sx } = seatedLean(c, 0);
  const p = c.partner;
  const look = p && Math.sin(c.t * 0.35 + (c.role === 'initiator' ? 0 : 1.7)) > 0.55 ? p.eyePos() : c.meta.id === 'watch_tv' ? c.world.tv : null;
  const touch = p ? c.self.bonePos('pelvis').lerp(p.bonePos('pelvis'), 0.5).addScaledVector(c.self.forward(), 0.12) : null;
  if (touch) touch.y = c.anchor.slot?.startsWith('sofa') ? 0.53 : touch.y;
  return {
    weight: w,
    fk: { spine_02: [0, 0, -sx * 0.04] },
    hands: touch && c.meta.id !== 'sit_together' ? { [side]: hand(touch.clone().addScaledVector(c.self.right(), sx > 0 ? 0.0 : 0.0), 0.8, UP.clone().negate()) } : undefined,
    grips: { [side]: 'interlace' },
    look,
    lookWeight: 0.7,
    expression: c.meta.expression[c.role === 'initiator' ? 0 : 1],
  };
};

const sleepBeside: Program = (c) => ({
  weight: envelope(c, 1.5, 1.0),
  eyesClosed: ramp(c.t, 2.0, 3.5),
  look: null,
  lookWeight: 0,
  expression: 'sleepy',
});

const eatDinner: Program = (c) => {
  const w = envelope(c, 1.0, 0.8);
  const f = frame(c.self);
  const cyc = (c.t % 5.5) / 5.5;
  const plate = c.self.bonePos('pelvis').addScaledVector(f.f, 0.42).addScaledVector(f.r, 0.08);
  plate.y = 0.8;
  const mouth = c.self.mouthPos().addScaledVector(f.f, 0.05);
  const k = pulse(cyc, 0.15, 0.3, 0.42, 0.6);
  return {
    weight: w,
    hands: { r: hand(plate.clone().lerp(mouth, k), 1, k > 0.5 ? f.l.clone() : UP.clone().negate()), l: hand(plate.clone().addScaledVector(f.l, 0.2), 0.8, UP.clone().negate()) },
    props: { r: 'fork' },
    grips: { r: 'grip', l: 'flat' },
    morph: { jawOpen: 0.25 * pulse(cyc, 0.38, 0.42, 0.55, 0.7) },
    look: cyc > 0.65 && c.partner ? c.partner.eyePos() : plate,
    lookWeight: 0.6,
    expression: 'happy',
  };
};

const drinkCoffee: Program = (c) => {
  const w = envelope(c, 0.6, 0.6);
  const f = frame(c.self);
  const cyc = (c.t % 6) / 6;
  const rest = c.self.bonePos('spine_02').addScaledVector(f.f, 0.24).addScaledVector(f.r, 0.06);
  const lips = c.self.mouthPos().addScaledVector(f.f, 0.07).addScaledVector(UP, -0.03);
  const k = pulse(cyc, 0.2, 0.35, 0.5, 0.65);
  return {
    weight: w,
    hands: { r: hand(rest.lerp(lips, k), 1, f.l.clone()), l: hand(rest.clone().addScaledVector(f.l, 0.08).addScaledVector(UP, -0.06), 0.7 * (1 - k), f.r.clone()) },
    props: { r: 'mug' },
    grips: { r: 'grip', l: 'flat' },
    fk: { head: [-0.15 * k, 0, 0] },
    eyesClosed: 0.5 * pulse(cyc, 0.33, 0.38, 0.48, 0.52),
    look: c.partner ? c.partner.eyePos() : null,
    lookWeight: 0.5 * (1 - k),
    expression: 'relaxed',
  };
};

const cook: Program = (c) => {
  const w = envelope(c, 0.8, 0.8);
  const f = frame(c.self);
  const pot = c.self.bonePos('pelvis').addScaledVector(f.f, 0.42);
  pot.y = 1.0;
  const a = c.t * 4.5;
  const stir = pot.clone().addScaledVector(f.r, 0.05 * Math.cos(a)).addScaledVector(f.f, 0.05 * Math.sin(a));
  return {
    weight: w,
    hands: { r: hand(stir, 1, UP.clone().negate().lerp(f.l, 0.4)), l: hand(pot.clone().addScaledVector(f.l, 0.22).addScaledVector(UP, -0.05), 0.9, UP.clone().negate()) },
    props: { r: 'spoon' },
    grips: { r: 'grip', l: 'grip' },
    fk: { spine_02: [0.08, 0, 0], neck_01: [0.2, 0, 0] },
    look: Math.sin(c.t * 0.5) > 0.7 && c.partner ? c.partner.eyePos() : pot,
    lookWeight: 0.8,
    expression: c.meta.expression[c.role === 'initiator' ? 0 : 1],
  };
};

const readBook: Program = (c) => {
  const w = envelope(c, 0.8, 0.6);
  const f = frame(c.self);
  const book = c.self.bonePos('spine_03').addScaledVector(f.f, 0.33).addScaledVector(UP, -0.12);
  return {
    weight: w,
    hands: { l: hand(book.clone().addScaledVector(f.l, 0.09), 1, f.r.clone().lerp(UP, 0.4)), r: hand(book.clone().addScaledVector(f.r, 0.09), 1, f.l.clone().lerp(UP, 0.4)) },
    props: { l: 'book' },
    grips: { l: 'grip', r: 'flat' },
    fk: { neck_01: [0.2, 0, 0], head: [0.15, 0, 0] },
    look: book,
    lookWeight: 0.9,
    expression: 'curious',
  };
};

const selfie: Program = (c) => {
  const p = c.partner!;
  const w = envelope(c, 0.8, 0.8);
  const side = sideOfPartner(c);
  const sx = side === 'l' ? 1 : -1;
  const f = frame(c.self);
  if (c.role === 'initiator') {
    const outer = side === 'l' ? 'r' : 'l';
    const mid = c.self.bonePos('head').lerp(p.bonePos('head'), 0.5);
    const phone = mid.clone().addScaledVector(f.f, 0.6).addScaledVector(UP, 0.12).addScaledVector(side === 'l' ? f.r : f.l, 0.12);
    return {
      weight: w,
      hands: { [outer]: hand(phone, ramp(c.t, 0.2, 1.0), f.f.clone().negate()), [side]: hand(p.bonePos('spine_03').addScaledVector(p.pos.clone().sub(c.self.pos).setY(0).normalize(), 0.15), ramp(c.t, 0.3, 1.0)) },
      props: { [outer]: 'phone' },
      grips: { [outer]: 'grip', [side]: 'flat' },
      fk: { spine_02: [0, 0, -sx * 0.06], neck_01: [0, 0, -sx * 0.18], head: [0, 0, -sx * 0.1] },
      look: phone,
      lookWeight: 0.8,
      events: c.t > 3.0 ? ['shutter'] : [],
      expression: 'happy',
    } as ActionOutput;
  }
  return {
    weight: w,
    fk: { spine_02: [0, 0, -sx * 0.08], neck_01: [0, 0, -sx * 0.22], head: [0, 0, -sx * 0.12] },
    hands: { [side]: hand(p.bonePos('spine_02').addScaledVector(p.pos.clone().sub(c.self.pos).setY(0).normalize(), 0.13), ramp(c.t, 0.3, 1.0)) },
    look: c.self.bonePos('head').lerp(p.bonePos('head'), 0.5).addScaledVector(f.f, 0.6).addScaledVector(UP, 0.12),
    lookWeight: 0.8,
    expression: c.t > 2.2 ? 'playful' : 'happy',
  } as ActionOutput;
};

const windowView: Program = (c) => {
  const w = envelope(c, 1.0, 0.8);
  const p = c.partner;
  const { side, sx } = seatedLean(c, 0);
  const sky = c.world.window.clone().add(V(0, c.meta.id === 'look_at_stars' ? 2.2 : 0.4, -3));
  const out: ActionOutput = { weight: w, look: sky, lookWeight: 0.9, expression: c.meta.expression[c.role === 'initiator' ? 0 : 1] };
  if (p) {
    if (c.role === 'initiator') {
      const away = p.pos.clone().sub(c.self.pos).setY(0).normalize();
      out.hands = { [side]: hand(p.bonePos('spine_03').addScaledVector(away, 0.16).addScaledVector(UP, 0.07), ramp(c.t, 0.4, 1.4), away.clone().negate()) };
      out.grips = { [side]: 'flat' };
    } else {
      out.fk = { neck_01: [0, 0, -sx * 0.2], head: [0, 0, -sx * 0.2] };
    }
  }
  return out;
};

const waterPlants: Program = (c) => {
  const w = envelope(c, 0.6, 0.8);
  const f = frame(c.self);
  const over = c.world.plant.clone();
  over.y = 1.05;
  const tilt = pulse(c.t, 1.0, 1.6, 3.6, 4.2);
  return {
    weight: w,
    hands: { r: hand(c.self.bonePos('spine_02').addScaledVector(f.f, 0.35).lerp(over, 0.5), 1, f.l.clone().lerp(UP.clone().negate(), tilt)) },
    props: { r: 'watering_can' },
    grips: { r: 'grip' },
    fk: { spine_02: [0.1 * tilt, 0, 0] },
    look: over,
    lookWeight: 0.9,
    events: tilt > 0.5 ? ['water'] : [],
    expression: 'happy',
  };
};

const celebrate: Program = (c) => {
  const w = envelope(c, 0.4, 0.9);
  const f = frame(c.self);
  const jump = Math.max(0, Math.sin(c.t * 7)) * pulse(c.t, 0.3, 0.5, 2.0, 2.4);
  const up = (side: 'l' | 'r') => c.self.bonePos(`upperarm_${side}`).addScaledVector(UP, 0.45).addScaledVector(side === 'l' ? f.l : f.r, 0.18).addScaledVector(f.f, 0.08);
  return {
    weight: w,
    pelvis: [0, 0.05 * jump, 0],
    tiptoe: jump,
    hands: { l: hand(up('l'), pulse(c.t, 0.2, 0.6, 3.2, 3.8), f.f), r: hand(up('r'), pulse(c.t, 0.2, 0.6, 3.2, 3.8), f.f) },
    grips: { l: 'open', r: 'open' },
    look: lookAtPartnerEyes(c),
    events: c.t > 0.5 ? ['confetti'] : [],
    expression: 'laughing',
  };
};

const cutCake: Program = (c) => {
  const w = envelope(c, 0.8, 0.8);
  const knife = c.world.table.clone().add(V(0, 0.14 - 0.1 * pulse(c.t, 2.5, 3.0, 3.4, 3.8), 0));
  const f = frame(c.self);
  return {
    weight: w,
    hands: { r: hand(knife.clone().addScaledVector(f.f, -0.06), ramp(c.t, 0.5, 1.5) * (1 - ramp(c.t, 5.2, 6.0)), UP.clone().negate()) },
    grips: { r: 'grip' },
    look: c.t > 4 && c.partner ? c.partner.eyePos() : knife,
    lookWeight: 0.8,
    events: c.t > 3.0 ? ['cut'] : [],
    expression: c.t > 3.8 ? 'laughing' : 'excited',
  };
};

const fireplace: Program = (c) => {
  const w = envelope(c, 1.0, 0.8);
  const f = frame(c.self);
  const warm = pulse((c.t % 12) / 12, 0.1, 0.2, 0.45, 0.55);
  const fire = c.world.fire.clone();
  const p = c.partner;
  const { sx } = seatedLean(c, 0);
  return {
    weight: w,
    hands: { l: hand(c.self.bonePos('spine_02').addScaledVector(f.f, 0.42).addScaledVector(f.l, 0.08), warm, f.f.clone()), r: hand(c.self.bonePos('spine_02').addScaledVector(f.f, 0.42).addScaledVector(f.r, 0.08), warm, f.f.clone()) },
    grips: { l: 'open', r: 'open' },
    fk: p ? { spine_02: [0, 0, -sx * 0.08], head: [0, 0, -sx * 0.18] } : undefined,
    look: Math.sin(c.t * 0.3) > 0.6 && p ? p.eyePos() : fire,
    lookWeight: 0.7,
    expression: 'relaxed',
  };
};

const sitSolo: Program = (c) => ({ weight: envelope(c, 0.8, 0.6), look: c.partner ? c.partner.eyePos() : null, lookWeight: 0.5, expression: 'relaxed' });

export const PROGRAMS: Record<string, Program> = {
  hug, long_hug: hug, side_hug: sideHug, kiss, forehead_kiss: foreheadKiss, cheek_kiss: cheekKiss,
  hold_hands: holdHands, walk_together: holdHands, cuddle, head_on_shoulder: headOnShoulder,
  high_five: highFive, fist_bump: fistBump, wave, blow_kiss: blowKiss, flying_hearts: flyingHearts,
  playful_dance: playfulDance, couple_dance: coupleDance, spin_partner: spinPartner,
  give_flowers: giveFlowers, exchange_gifts: exchangeGifts,
  sit_together: sitTogether, sleep_beside: sleepBeside, watch_tv: sitTogether, eat_dinner: eatDinner,
  drink_coffee: drinkCoffee, cook_together: cook, read_book: readBook, take_selfie: selfie,
  look_at_stars: windowView, water_plants: waterPlants, anniversary: celebrate, cut_cake: cutCake,
  fireplace, watch_sunset: windowView, sit: sitSolo, lie_down: sleepBeside,
};

/** Posture each slot pose maps to. */
export function postureForSlot(pose: 'sit' | 'lie' | 'stand', surface: number): 'sit' | 'floor' | 'lie' | 'stand' {
  if (pose === 'lie') return 'lie';
  if (pose === 'sit') return surface < 0.1 ? 'floor' : 'sit';
  return 'stand';
}
