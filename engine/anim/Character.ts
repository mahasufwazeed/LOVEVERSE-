import * as THREE from 'three';
import type { AvatarInstance, MorphName } from '../avatar/AvatarFactory';
import { FINGERS, Side, A_POSE_DEG } from '../avatar/rig';
import { twoBoneIK, lookAt, worldPos, setWorldQuaternion, ccd, applyWorldDelta } from './ik';

export type Posture = 'stand' | 'sit' | 'floor' | 'lie';
export type Grip = 'relaxed' | 'fist' | 'open' | 'grip' | 'point' | 'interlace' | 'flat';

export interface HandGoal {
  target: THREE.Vector3;
  pole?: THREE.Vector3;
  weight: number;
  /** world direction the palm should face */
  palm?: THREE.Vector3;
}

/** Written each frame by an interaction program (see actions.ts). */
export interface ActionLayer {
  weight: number;
  fk?: Record<string, [number, number, number]>;
  hands?: Partial<Record<Side, HandGoal>>;
  look?: THREE.Vector3 | null;
  lookWeight?: number;
  /** move the mouth toward this world point with the spine/neck chain */
  reach?: { target: THREE.Vector3; weight: number; effector?: 'mouth' | 'forehead' | 'chest' } | null;
  pelvis?: [number, number, number];
  tiptoe?: number;
  grips?: Partial<Record<Side, Grip>>;
  expression?: string;
  eyesClosed?: number;
  morph?: Partial<Record<MorphName, number>>;
  feetLocked?: boolean;
}

export const EXPRESSIONS: Record<string, { m: Partial<Record<MorphName, number>>; lids: number; blush: number; brow: [number, number] }> = {
  neutral: { m: {}, lids: 0.1, blush: 0, brow: [0, 0] },
  happy: { m: { smile: 0.65, cheekRaise: 0.4 }, lids: 0.2, blush: 0.1, brow: [0.2, 0] },
  loving: { m: { smile: 0.45, browInnerUp: 0.25, cheekRaise: 0.2 }, lids: 0.32, blush: 0.45, brow: [0.15, 0.2] },
  excited: { m: { smile: 0.9, jawOpen: 0.22, browUp: 0.6, cheekRaise: 0.5 }, lids: 0.05, blush: 0.2, brow: [0.6, 0] },
  shy: { m: { smile: 0.3, browInnerUp: 0.45 }, lids: 0.35, blush: 0.8, brow: [0.1, 0.4] },
  blushing: { m: { smile: 0.5, cheekRaise: 0.3 }, lids: 0.28, blush: 1, brow: [0.2, 0.1] },
  laughing: { m: { smile: 1, jawOpen: 0.4, cheekRaise: 0.8 }, lids: 0.5, blush: 0.3, brow: [0.4, 0] },
  surprised: { m: { jawOpen: 0.45, pucker: 0.2, browUp: 1 }, lids: -0.15, blush: 0, brow: [1, 0] },
  sad: { m: { frown: 0.7, browInnerUp: 0.85 }, lids: 0.3, blush: 0, brow: [0, 0.8] },
  sleepy: { m: { browDown: 0.2 }, lids: 0.62, blush: 0, brow: [-0.2, 0] },
  curious: { m: { smile: 0.15, browUp: 0.45 }, lids: 0.05, blush: 0, brow: [0.5, 0] },
  relaxed: { m: { smile: 0.28 }, lids: 0.28, blush: 0.05, brow: [0, 0] },
  playful: { m: { smile: 0.6, wide: 0.2, cheekRaise: 0.3 }, lids: 0.2, blush: 0.15, brow: [0.45, -0.1] },
};

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const smoother = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
const damp = (cur: number, target: number, rate: number, dt: number) => target + (cur - target) * Math.exp(-rate * dt);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

interface Foot {
  planted: boolean;
  pos: THREE.Vector3; // ground contact (world)
  from: THREE.Vector3;
  swingT: number; // 0..1 for idle settle steps
  settling: boolean;
  yaw: number;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

export class Character {
  readonly root = new THREE.Group();
  readonly avatar: AvatarInstance;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  readonly vel = new THREE.Vector3();
  speed = 0;
  private prevPos = new THREE.Vector3();
  private hasPrev = false;

  posture: Posture = 'stand';
  private postureFrom: Posture = 'stand';
  private postureT = 1;
  seat: { x: number; z: number; yaw: number; surface: number; side?: number } | null = null;
  lieSide = 0; // -1/0/1 roll for side-lying

  expression = 'happy';
  talk = 0;
  lookTarget: THREE.Vector3 | null = null;
  action: ActionLayer | null = null;
  private actionW = 0;
  jumpY = 0;
  grips: Record<Side, Grip> = { l: 'relaxed', r: 'relaxed' };

  // gait
  private phase = 0;
  private feet: Foot[];
  // face
  private face: Record<MorphName, number>;
  private lidW = 0.15;
  private blushW = 0;
  private browW: [number, number] = [0, 0];
  private blinkT = 0;
  private nextBlink = 2;
  private saccade = new THREE.Vector2();
  private nextSaccade = 1;
  // inertialization
  private snapQ: Float32Array | null = null;
  private snapP = new THREE.Vector3();
  private blendT = 1;
  private blendDur = 0.3;
  private lastQ: Float32Array;
  private lastP = new THREE.Vector3();
  // hair spring
  private hairTip = new THREE.Vector3();
  private hairVel = new THREE.Vector3();
  private hairInit = false;

  private bones: Record<string, THREE.Bone> = {};
  private restPos: THREE.Vector3[];
  time = 0;

  constructor(avatar: AvatarInstance) {
    this.avatar = avatar;
    this.root.add(avatar.group);
    for (const b of avatar.bones) this.bones[b.name] = b;
    this.restPos = avatar.bones.map((b) => b.position.clone());
    this.lastQ = new Float32Array(avatar.bones.length * 4);
    const mk = (): Foot => ({ planted: true, pos: new THREE.Vector3(), from: new THREE.Vector3(), swingT: 1, settling: false, yaw: 0 });
    this.feet = [mk(), mk()];
    this.face = Object.fromEntries(Object.keys(avatar.morph).map((k) => [k, 0])) as Record<MorphName, number>;
  }

  get height() {
    return this.avatar.spec.height;
  }

  b(name: string) {
    return this.bones[name];
  }

  /** Teleport (spawn / restore). Resets foot locks. */
  place(x: number, z: number, yaw: number) {
    this.pos.set(x, 0, z);
    this.yaw = yaw;
    this.prevPos.copy(this.pos);
    this.hasPrev = true;
    this.vel.set(0, 0, 0);
    this.syncRoot();
    this.resetFeet();
  }

  private syncRoot() {
    this.root.position.set(this.pos.x, this.jumpY, this.pos.z);
    this.root.rotation.set(0, this.yaw, 0);
    this.root.updateMatrixWorld(true);
  }

  private footHome(i: number, out: THREE.Vector3) {
    const side = i === 0 ? 1 : -1;
    const hip = this.avatar.rig.rest[this.avatar.rig.index[i === 0 ? 'foot_l' : 'foot_r']];
    out.set(hip[0] + side * 0.01, 0, 0.01).applyAxisAngle(Y, this.yaw).add(this.pos);
    out.y = 0;
    return out;
  }

  private resetFeet() {
    this.feet.forEach((f, i) => {
      this.footHome(i, f.pos);
      f.planted = true;
      f.settling = false;
      f.yaw = this.yaw;
    });
  }

  setPosture(p: Posture, seat: Character['seat'] = null, duration = 0.9) {
    if (p === this.posture && seat?.x === this.seat?.x && seat?.z === this.seat?.z) return;
    this.postureFrom = this.posture;
    this.posture = p;
    this.seat = seat;
    this.postureT = 0;
    this.startBlend(duration);
    if (p === 'stand') this.resetFeet();
  }

  /** Inertialization: freeze the current pose and blend out of it. */
  startBlend(duration = 0.3) {
    if (this.time === 0) return; // no pose evaluated yet: nothing to blend from
    if (!this.snapQ) this.snapQ = new Float32Array(this.lastQ.length);
    this.snapQ.set(this.lastQ);
    this.snapP.copy(this.lastP);
    this.blendT = 0;
    this.blendDur = duration;
  }

  // ------------------------------------------------------------------ update
  update(dt: number) {
    this.time += dt;
    const av = this.avatar;
    const s = av.spec.s;
    // velocity from root motion (works for local input, network and paths)
    if (this.hasPrev && dt > 0) {
      _v.subVectors(this.pos, this.prevPos).divideScalar(dt);
      _v.y = 0;
      if (_v.length() > 8) _v.set(0, 0, 0);
      this.vel.lerp(_v, 1 - Math.exp(-12 * dt));
    }
    this.prevPos.copy(this.pos);
    this.hasPrev = true;
    this.speed = this.vel.length();
    this.syncRoot();
    if (this.postureT < 1) this.postureT = Math.min(1, this.postureT + dt / 0.9);
    const aw = this.action?.weight ?? 0;
    this.actionW = aw;

    // 1) reset to rest
    av.bones.forEach((b, i) => {
      b.quaternion.identity();
      b.position.copy(this.restPos[i]);
    });

    // 2) base layer
    const pelvis = this.b('pelvis');
    if (this.posture === 'stand') this.poseStanding(dt, s);
    else this.poseSeated(s);

    // 3) action FK offsets
    const act = this.action;
    if (act && aw > 0) {
      if (act.fk) {
        for (const [name, [x, y, z]] of Object.entries(act.fk)) {
          const bone = this.bones[name];
          if (!bone) continue;
          _q.setFromEuler(_e.set(x * aw, y * aw, z * aw));
          bone.quaternion.premultiply(_q);
        }
      }
      if (act.pelvis) pelvis.position.add(_v.set(act.pelvis[0] * aw, act.pelvis[1] * aw, act.pelvis[2] * aw));
    }
    av.group.updateMatrixWorld(true);

    // 4) IK: feet, hands, reach, look
    if (this.posture === 'stand') this.solveLegs(s, act && aw > 0 ? act.tiptoe ?? 0 : 0, aw);
    else if (this.posture === 'sit' && this.postureT > 0.2) this.solveSeatedFeet(s);
    if (act && aw > 0) {
      if (act.reach) this.solveReach(act.reach, aw);
      if (act.hands) {
        for (const side of ['l', 'r'] as Side[]) {
          const g = act.hands[side];
          if (g && g.weight > 0) this.solveHand(side, g, aw);
        }
      }
    }
    this.solveLook(act, aw);
    this.applyGrips(act, aw);

    // 5) inertial blend against the snapshot
    this.blendOut(dt);

    // 6) face + secondary motion
    this.updateFace(dt, act, aw);
    this.updateHair(dt);
  }

  // ------------------------------------------------------------- standing
  private poseStanding(dt: number, s: number) {
    const B = (n: string) => this.bones[n];
    const t = this.time;
    const spd = this.speed;
    const moving = spd > 0.08;
    const run = Math.max(0, Math.min(1, (spd - 1.7) / 1.2));
    const stepLen = Math.min(1.15, 0.3 + 0.3 * spd) * s;
    const stride = stepLen * 2;
    if (moving) this.phase = (this.phase + (spd * dt) / stride) % 1;
    const gait = Math.min(1, spd / 1.2);
    const ph = this.phase * Math.PI * 2;
    const pelvis = B('pelvis');
    // pelvis: bob, sway, hip rotation; idle weight shift + breathing
    const breathe = Math.sin(t * ((Math.PI * 2) / 4.2));
    const shift = Math.sin(t * ((Math.PI * 2) / 7.5)) * (1 - gait);
    pelvis.position.y += -0.012 * gait - (0.012 + 0.02 * run) * gait * Math.cos(ph * 2) - 0.01 * (1 - gait);
    pelvis.position.x += 0.018 * gait * Math.sin(ph) * (1 - run) + 0.012 * shift;
    pelvis.quaternion.setFromEuler(_e.set(0.04 * run, 0.1 * gait * Math.sin(ph), 0.03 * gait * Math.sin(ph) + 0.02 * shift));
    // spine: lean with speed, counter-rotate the chest
    const lean = 0.04 * gait + 0.14 * run;
    B('spine_01').quaternion.setFromEuler(_e.set(lean * 0.4 + 0.01 * breathe, -0.04 * gait * Math.sin(ph), 0));
    B('spine_02').quaternion.setFromEuler(_e.set(lean * 0.3 + 0.012 * breathe, -0.05 * gait * Math.sin(ph), -0.01 * shift));
    B('spine_03').quaternion.setFromEuler(_e.set(lean * 0.3 - 0.016 * breathe, -0.06 * gait * Math.sin(ph), 0));
    B('neck_01').quaternion.setFromEuler(_e.set(-lean * 0.5, 0.04 * gait * Math.sin(ph), 0));
    B('head').quaternion.setFromEuler(_e.set(-lean * 0.4 + 0.01 * Math.sin(t * 0.7), 0.05 * Math.sin(t * 0.31) * (1 - gait), 0.02 * shift));
    // shoulders breathe
    B('clavicle_l').quaternion.setFromEuler(_e.set(0, 0, 0.01 * breathe));
    B('clavicle_r').quaternion.setFromEuler(_e.set(0, 0, -0.01 * breathe));
    this.poseArms(gait, run, ph);
  }

  private poseArms(gait: number, run: number, ph: number) {
    const rig = this.avatar.rig;
    const lower = ((90 - A_POSE_DEG - 12) * Math.PI) / 180; // relax from A-pose
    for (const side of ['l', 'r'] as Side[]) {
      const sx = side === 'l' ? 1 : -1;
      const swing = (side === 'l' ? 1 : -1) * Math.sin(ph) * (0.32 * gait + 0.25 * run);
      const qz = _q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -sx * lower);
      const qx = new THREE.Quaternion().setFromAxisAngle(X, -0.06 + swing);
      this.bones[`upperarm_${side}`].quaternion.copy(qx.multiply(qz));
      const dir = rig.armDir[side];
      const elbowAxis = new THREE.Vector3(dir[0], dir[1], dir[2]).cross(new THREE.Vector3(0, 0, 1)).normalize();
      const bend = 0.22 + 0.2 * gait + 0.9 * run + Math.max(0, -swing) * 0.4;
      this.bones[`lowerarm_${side}`].quaternion.setFromAxisAngle(elbowAxis, bend);
      // wrist: slight inward rotation
      this.bones[`hand_${side}`].quaternion.setFromAxisAngle(new THREE.Vector3(dir[0], dir[1], dir[2]), sx * -0.15);
    }
  }

  private solveLegs(s: number, tiptoe: number, aw: number) {
    const spd = this.speed;
    const moving = spd > 0.08 && !(this.action?.feetLocked && aw > 0.5);
    const run = Math.max(0, Math.min(1, (spd - 1.7) / 1.2));
    const duty = 0.6 - 0.22 * run;
    const stepLen = Math.min(1.15, 0.3 + 0.3 * spd) * s;
    const stride = stepLen * 2;
    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const ankleH = this.avatar.rig.rest[this.avatar.rig.index.foot_l][1];
    const home = new THREE.Vector3();
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const p = (this.phase + i * 0.5) % 1;
      this.footHome(i, home);
      let lift = 0;
      let heel = 0;
      if (moving) {
        f.settling = false;
        if (p < duty) {
          if (!f.planted) {
            f.planted = true;
          }
          heel = Math.max(0, (p - (duty - 0.18)) / 0.18) * 0.05;
        } else {
          if (f.planted) {
            f.planted = false;
            f.from.copy(f.pos);
          }
          const sw = (p - duty) / (1 - duty);
          const tLand = spd > 0.01 ? ((1 - p) * stride) / spd : 0;
          const target = home.clone().addScaledVector(this.vel, tLand).addScaledVector(fwd, stepLen * 0.5);
          f.pos.lerpVectors(f.from, target, smoother(sw));
          lift = Math.sin(sw * Math.PI) * (0.07 + 0.06 * run) * s;
        }
      } else {
        // idle: settle steps when a foot is far from home or after turning
        const off = f.pos.distanceTo(home);
        const other = this.feet[1 - i];
        if (!f.settling && (off > 0.12 || !f.planted) && !other.settling) {
          f.settling = true;
          f.swingT = 0;
          f.from.copy(f.pos);
        }
        if (f.settling) {
          f.swingT = Math.min(1, f.swingT + this.dtCache / 0.32);
          f.pos.lerpVectors(f.from, home, smoother(f.swingT));
          lift = Math.sin(f.swingT * Math.PI) * 0.05 * s;
          if (f.swingT >= 1) {
            f.settling = false;
            f.planted = true;
          }
        }
      }
      const side = i === 0 ? 'l' : 'r';
      const target = f.pos.clone();
      target.y = ankleH + lift + heel + tiptoe * 0.07 - this.jumpY;
      if (this.jumpY > 0.01) target.y = ankleH + this.jumpY * 0.2 - this.jumpY + 0.12 * Math.min(1, this.jumpY * 4);
      const hip = worldPos(this.bones[`thigh_${side}`]);
      const pole = hip.clone().addScaledVector(fwd, 1.2);
      pole.y -= 0.3;
      // keep leg chain feasible: if the pelvis sits too high, let the knee straighten
      twoBoneIK(this.bones[`thigh_${side}`], this.bones[`calf_${side}`], this.bones[`foot_${side}`], target.add(new THREE.Vector3(0, this.jumpY, 0)), pole, 1);
      // foot orientation: flat on the ground, facing the walk direction
      const pitch = moving && !f.planted ? -0.25 : heel * 6 + tiptoe * 0.9;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, this.yaw + (i === 0 ? 0.08 : -0.08), 0, 'YXZ'));
      setWorldQuaternion(this.bones[`foot_${side}`], q, 1);
      if (heel > 0 || tiptoe > 0) this.bones[`ball_${side}`].quaternion.setFromAxisAngle(X, -(heel * 6 + tiptoe * 0.9));
    }
  }
  private dtCache = 0.016;

  // -------------------------------------------------------------- seated
  private poseSeated(s: number) {
    const B = (n: string) => this.bones[n];
    const t = this.time;
    const u = smooth(this.postureT);
    const pelvis = B('pelvis');
    const breathe = Math.sin(t * ((Math.PI * 2) / 4.8));
    const seat = this.seat;
    const surface = seat?.surface ?? 0.46;
    const restY = this.restPos[this.avatar.rig.index.pelvis].y;
    if (this.posture === 'sit') {
      pelvis.position.y += ((surface + 0.1 * s) - restY) * u;
      pelvis.position.z += -0.06 * u;
      B('spine_01').quaternion.setFromEuler(_e.set(-0.1 * u + 0.008 * breathe, 0, 0));
      B('spine_02').quaternion.setFromEuler(_e.set(0.04 * u + 0.01 * breathe, 0, 0));
      B('spine_03').quaternion.setFromEuler(_e.set(0.05 * u - 0.012 * breathe, 0, 0));
      B('neck_01').quaternion.setFromEuler(_e.set(0.02, 0, 0));
      for (const side of ['l', 'r'] as Side[]) {
        const sx = side === 'l' ? 1 : -1;
        B(`thigh_${side}`).quaternion.setFromEuler(_e.set(-1.5 * u, 0, sx * 0.06 * u));
        B(`calf_${side}`).quaternion.setFromEuler(_e.set(1.45 * u, 0, 0));
        B(`foot_${side}`).quaternion.setFromEuler(_e.set(0.05 * u, 0, 0));
      }
      this.poseArms(0, 0, 0);
      // hands on lap
      for (const side of ['l', 'r'] as Side[]) {
        const sx = side === 'l' ? 1 : -1;
        const dir = this.avatar.rig.armDir[side];
        const elbowAxis = new THREE.Vector3(dir[0], dir[1], dir[2]).cross(new THREE.Vector3(0, 0, 1)).normalize();
        B(`lowerarm_${side}`).quaternion.setFromAxisAngle(elbowAxis, 0.22 + 1.0 * u);
        B(`upperarm_${side}`).quaternion.premultiply(_q.setFromAxisAngle(X, -0.35 * u));
        B(`upperarm_${side}`).quaternion.premultiply(_q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), sx * 0.12 * u));
      }
    } else if (this.posture === 'floor') {
      pelvis.position.y += (0.16 * s - restY) * u;
      B('spine_01').quaternion.setFromEuler(_e.set(0.06 * u + 0.008 * breathe, 0, 0));
      B('spine_02').quaternion.setFromEuler(_e.set(0.06 * u, 0, 0));
      for (const side of ['l', 'r'] as Side[]) {
        const sx = side === 'l' ? 1 : -1;
        B(`thigh_${side}`).quaternion.setFromEuler(_e.set(-1.35 * u, sx * 0.25 * u, sx * 0.95 * u));
        B(`calf_${side}`).quaternion.setFromEuler(_e.set(2.35 * u, 0, 0));
        B(`foot_${side}`).quaternion.setFromEuler(_e.set(0.3 * u, 0, -sx * 0.4 * u));
      }
      this.poseArms(0, 0, 0);
      for (const side of ['l', 'r'] as Side[]) {
        const dir = this.avatar.rig.armDir[side];
        const elbowAxis = new THREE.Vector3(dir[0], dir[1], dir[2]).cross(new THREE.Vector3(0, 0, 1)).normalize();
        B(`lowerarm_${side}`).quaternion.setFromAxisAngle(elbowAxis, 0.9 * u);
        B(`upperarm_${side}`).quaternion.premultiply(_q.setFromAxisAngle(X, -0.45 * u));
      }
    } else if (this.posture === 'lie') {
      // u: 0 = sitting on the bed edge, 1 = lying flat in the slot
      const lieU = smooth(Math.max(0, (this.postureT - 0.35) / 0.65));
      const sitU = smooth(Math.min(1, this.postureT / 0.35));
      const lift = surface + 0.11 * s;
      pelvis.position.y += (lift - restY) * sitU;
      const roll = this.lieSide * 1.25 * lieU;
      pelvis.quaternion.setFromEuler(_e.set(-Math.PI / 2 * lieU, 0, 0)).multiply(_q.setFromAxisAngle(Y, roll));
      // legs: bent while sitting, extended (slightly bent when on the side) when lying
      for (const side of ['l', 'r'] as Side[]) {
        const sx = side === 'l' ? 1 : -1;
        const knee = 1.45 * sitU * (1 - lieU) + (this.lieSide ? 0.5 : 0.08) * lieU;
        B(`thigh_${side}`).quaternion.setFromEuler(_e.set(-1.5 * sitU * (1 - lieU) - (this.lieSide ? 0.45 : 0.02) * lieU, 0, sx * 0.04));
        B(`calf_${side}`).quaternion.setFromEuler(_e.set(knee, 0, 0));
        B(`foot_${side}`).quaternion.setFromEuler(_e.set(0.4 * lieU, 0, 0));
      }
      B('spine_01').quaternion.setFromEuler(_e.set(0.01 * breathe, 0, 0));
      B('spine_02').quaternion.setFromEuler(_e.set(0.012 * breathe, 0, 0));
      B('neck_01').quaternion.setFromEuler(_e.set(0.25 * lieU, 0, 0));
      this.poseArms(0, 0, 0);
      for (const side of ['l', 'r'] as Side[]) {
        const dir = this.avatar.rig.armDir[side];
        const elbowAxis = new THREE.Vector3(dir[0], dir[1], dir[2]).cross(new THREE.Vector3(0, 0, 1)).normalize();
        B(`lowerarm_${side}`).quaternion.setFromAxisAngle(elbowAxis, 0.3 + 0.5 * (this.lieSide ? 1 : 0) * lieU);
      }
    }
  }

  private solveSeatedFeet(s: number) {
    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const ankleH = this.avatar.rig.rest[this.avatar.rig.index.foot_l][1];
    for (const side of ['l', 'r'] as Side[]) {
      const hip = worldPos(this.bones[`thigh_${side}`]);
      const sx = side === 'l' ? 1 : -1;
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const target = this.pos.clone().addScaledVector(fwd, 0.44 * s).addScaledVector(right, sx * 0.13);
      target.y = ankleH;
      const pole = hip.clone().addScaledVector(fwd, 1).add(new THREE.Vector3(0, 0.4, 0));
      twoBoneIK(this.bones[`thigh_${side}`], this.bones[`calf_${side}`], this.bones[`foot_${side}`], target, pole, smooth(this.postureT));
      setWorldQuaternion(this.bones[`foot_${side}`], new THREE.Quaternion().setFromEuler(new THREE.Euler(0, this.yaw, 0)), smooth(this.postureT));
    }
  }

  // ---------------------------------------------------------------- IK layers
  private solveHand(side: Side, g: HandGoal, aw: number) {
    const upper = this.bones[`upperarm_${side}`];
    const lower = this.bones[`lowerarm_${side}`];
    const hand = this.bones[`hand_${side}`];
    const sh = worldPos(upper);
    const sx = side === 'l' ? 1 : -1;
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const pole = g.pole || sh.clone().addScaledVector(right, sx * 0.6).add(new THREE.Vector3(0, -0.5, 0)).addScaledVector(new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), -0.4);
    // wrist target sits ~9cm behind the palm centre along the forearm
    twoBoneIK(upper, lower, hand, g.target, pole, g.weight * aw);
    if (g.palm) {
      const n = this.avatar.rig.palmNormal[side];
      const hq = new THREE.Quaternion();
      hand.getWorldQuaternion(hq);
      const cur = new THREE.Vector3(n[0], n[1], n[2]).applyQuaternion(hq);
      const q = new THREE.Quaternion().setFromUnitVectors(cur.normalize(), g.palm.clone().normalize());
      q.slerp(new THREE.Quaternion(), 1 - g.weight * aw * 0.8);
      applyWorldDelta(hand, q);
    }
  }

  private solveReach(r: NonNullable<ActionLayer['reach']>, aw: number) {
    const head = this.bones.head;
    const eff = new THREE.Object3D();
    const info = this.avatar.headInfo;
    const local = r.effector === 'forehead' ? [0, 0.115, 0.095] : r.effector === 'chest' ? [0, -0.25, 0.12] : [0, 0.024, 0.104];
    eff.position.set(local[0] * info.scale, local[1] * info.scale, local[2] * info.scale);
    head.add(eff);
    eff.updateMatrixWorld(true);
    ccd([this.bones.spine_02, this.bones.spine_03, this.bones.neck_01, head], eff, r.target, 4, 0.9, r.weight * aw);
    head.remove(eff);
  }

  private solveLook(act: ActionLayer | null, aw: number) {
    const target = act && aw > 0 && act.look !== undefined ? act.look : this.lookTarget;
    if (!target) return;
    const w = act && aw > 0 ? (act.lookWeight ?? 0.8) * aw + 0.7 * (1 - aw) : 0.7;
    const chest = new THREE.Quaternion();
    this.bones.spine_03.getWorldQuaternion(chest);
    lookAt(this.bones.neck_01, this.bones.head, chest, target, w * (this.posture === 'lie' ? 0.3 : 1));
  }

  private applyGrips(act: ActionLayer | null, aw: number) {
    const rig = this.avatar.rig;
    for (const side of ['l', 'r'] as Side[]) {
      const grip = (act && aw > 0.3 && act.grips?.[side]) || this.grips[side];
      const curl = ({
        relaxed: [0.25, 0.3, 0.38, 0.45, 0.5],
        fist: [0.6, 1.3, 1.4, 1.45, 1.5],
        open: [0.05, 0.05, 0.04, 0.05, 0.08],
        flat: [0.1, 0.08, 0.06, 0.06, 0.08],
        grip: [0.55, 0.95, 1.05, 1.1, 1.15],
        point: [0.6, 0.05, 1.4, 1.45, 1.5],
        interlace: [0.3, 0.55, 0.6, 0.62, 0.65],
      } as Record<string, number[]>)[grip];
      const ax = rig.fingerAxis[side];
      const axis = new THREE.Vector3(ax[0], ax[1], ax[2]);
      FINGERS.forEach((f, fi) => {
        const c = curl[fi];
        for (let j = 1; j <= 3; j++) {
          const bone = this.bones[`${f}_0${j}_${side}`];
          if (f === 'thumb') {
            const n = rig.palmNormal[side];
            bone.quaternion.setFromAxisAngle(new THREE.Vector3(n[0], n[1], n[2]).cross(new THREE.Vector3(0, 0, 1)).normalize(), c * (j === 1 ? 0.4 : 0.7));
          } else {
            bone.quaternion.setFromAxisAngle(axis, c * (j === 1 ? 0.8 : j === 2 ? 1.1 : 0.8));
          }
        }
      });
    }
  }

  private blendOut(dt: number) {
    const bones = this.avatar.bones;
    const pelvisIdx = this.avatar.rig.index.pelvis;
    if (this.blendT < 1 && this.snapQ) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendDur);
      const w = smoother(this.blendT);
      const qa = new THREE.Quaternion();
      bones.forEach((b, i) => {
        qa.fromArray(this.snapQ!, i * 4);
        b.quaternion.copy(qa.slerp(b.quaternion, w));
      });
      bones[pelvisIdx].position.lerpVectors(this.snapP, bones[pelvisIdx].position.clone(), w);
      this.avatar.group.updateMatrixWorld(true);
    }
    bones.forEach((b, i) => b.quaternion.toArray(this.lastQ, i * 4));
    this.lastP.copy(bones[pelvisIdx].position);
    this.dtCache = dt;
  }

  // ------------------------------------------------------------------- face
  private updateFace(dt: number, act: ActionLayer | null, aw: number) {
    const av = this.avatar;
    const exprName = (act && aw > 0.3 && act.expression) || this.expression;
    const ex = EXPRESSIONS[exprName] || EXPRESSIONS.happy;
    const rate = 5;
    for (const k of Object.keys(this.face) as MorphName[]) {
      let target = ex.m[k] || 0;
      if (act?.morph?.[k] !== undefined) target = target * (1 - aw) + act.morph[k]! * aw;
      if (k === 'jawOpen') {
        if (exprName === 'laughing') target += 0.18 * Math.max(0, Math.sin(this.time * 14));
        target += this.talk * (0.25 + 0.25 * Math.sin(this.time * 17) * Math.sin(this.time * 7.3));
      }
      this.face[k] = damp(this.face[k], target, rate, dt);
      av.headMesh.morphTargetInfluences![av.morph[k]] = this.face[k];
    }
    this.blushW = damp(this.blushW, ex.blush, 2.5, dt);
    av.blush.value = this.blushW * 0.55;
    this.browW = [damp(this.browW[0], ex.brow[0], rate, dt), damp(this.browW[1], ex.brow[1], rate, dt)];
    for (const side of ['l', 'r'] as Side[]) {
      const sx = side === 'l' ? 1 : -1;
      const brow = av.brows[side];
      brow.position.y = (this.browW[0] * 0.003 + this.browW[1] * 0.0015) * av.headInfo.scale;
      brow.rotation.z = sx * this.browW[1] * 0.12;
    }
    // blink
    this.blinkT += dt;
    if (this.blinkT > this.nextBlink) {
      this.blinkT = 0;
      this.nextBlink = 1.6 + ((Math.sin(this.time * 12.9898) * 43758.5453) % 1 + 1) % 1 * 4.2;
    }
    const blink = this.blinkT < 0.16 ? Math.sin((this.blinkT / 0.16) * Math.PI) : 0;
    const closed = Math.max(act && aw > 0 ? (act.eyesClosed ?? 0) * aw : 0, this.posture === 'lie' && exprName === 'sleepy' ? 1 : 0);
    this.lidW = damp(this.lidW, ex.lids, rate, dt);
    const lid = Math.min(1, Math.max(this.lidW, closed) + blink * (1 - closed));
    const smileSquint = this.face.smile * 0.12 + this.face.cheekRaise * 0.12;
    for (const side of ['l', 'r'] as Side[]) {
      av.lids[side].upper.rotation.x = -0.12 + lid * 0.95;
      av.lids[side].lower.rotation.x = -smileSquint - closed * 0.12;
    }
    // eyes: look target + micro saccades
    this.nextSaccade -= dt;
    if (this.nextSaccade < 0) {
      this.nextSaccade = 0.4 + Math.abs(Math.sin(this.time * 3.7)) * 1.6;
      this.saccade.set(Math.sin(this.time * 7.1) * 0.06, Math.cos(this.time * 5.3) * 0.04);
    }
    const look = (act && aw > 0 && act.look) || this.lookTarget;
    for (const side of ['l', 'r'] as Side[]) {
      const eye = av.eyes[side];
      let yaw = this.saccade.x, pitch = this.saccade.y;
      if (look) {
        const ep = worldPos(eye);
        const hq = new THREE.Quaternion();
        this.bones.head.getWorldQuaternion(hq);
        const d = look.clone().sub(ep).applyQuaternion(hq.invert()).normalize();
        yaw += Math.max(-0.45, Math.min(0.45, Math.atan2(d.x, d.z)));
        pitch += Math.max(-0.3, Math.min(0.3, Math.asin(d.y)));
      }
      eye.rotation.set(-pitch, yaw, 0);
    }
  }

  private updateHair(dt: number) {
    const hb = this.bones.hair_back;
    if (!hb) return;
    hb.updateMatrixWorld(true);
    const pivot = worldPos(hb);
    const hq = new THREE.Quaternion();
    this.bones.head.getWorldQuaternion(hq);
    const restDir = new THREE.Vector3(0, -1, -0.15).normalize().applyQuaternion(hq);
    const len = 0.22;
    const anchor = pivot.clone().addScaledVector(restDir, len);
    if (!this.hairInit) {
      this.hairTip.copy(anchor);
      this.hairInit = true;
    }
    const k = 90, c = 9;
    const acc = anchor.clone().sub(this.hairTip).multiplyScalar(k).addScaledVector(this.hairVel, -c);
    acc.y -= 2.5; // gravity bias
    this.hairVel.addScaledVector(acc, Math.min(dt, 0.05));
    this.hairTip.addScaledVector(this.hairVel, Math.min(dt, 0.05));
    // keep length
    const d = this.hairTip.clone().sub(pivot).setLength(len);
    this.hairTip.copy(pivot).add(d);
    const from = restDir.clone();
    const to = d.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(from, to);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
    if (ang > 0.5) q.slerp(new THREE.Quaternion(), 1 - 0.5 / ang);
    applyWorldDelta(hb, q);
  }

  /** World position of a named bone (after update). */
  bonePos(name: string, out = new THREE.Vector3()) {
    return worldPos(this.bones[name], out);
  }
  /** Approximate world position of the mouth. */
  mouthPos(out = new THREE.Vector3()) {
    const info = this.avatar.headInfo;
    const p = new THREE.Vector3(0, 0.024 * info.scale, 0.104 * info.scale);
    return out.copy(p).applyMatrix4(this.bones.head.matrixWorld);
  }
  eyePos(out = new THREE.Vector3()) {
    const info = this.avatar.headInfo;
    return out.set(0, 0.082 * info.scale, 0.09 * info.scale).applyMatrix4(this.bones.head.matrixWorld);
  }
  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }
  right(out = new THREE.Vector3()) {
    return out.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
  }
  turnToward(targetYaw: number, dt: number, rate = 9) {
    this.yaw += wrap(targetYaw - this.yaw) * (1 - Math.exp(-rate * dt));
  }
}

export { smooth, smoother, wrap };
