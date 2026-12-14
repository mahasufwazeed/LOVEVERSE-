import * as THREE from 'three';
import { ROOM } from '../shared/layout';

// Cinematic camera: a damped third-person spring arm that stays inside the
// apartment, plus authored shots for interactions (two-shot on faces, wide
// establishing, selfie) and an overview/free orbit for decorating.

export type CameraMode = 'follow' | 'overview' | 'cinematic';
export type Shot = 'faces' | 'wide' | 'selfie' | 'follow';

const MARGIN = 0.25;

function clampInRoom(p: THREE.Vector3) {
  p.x = Math.max(ROOM.minX + MARGIN, Math.min(ROOM.maxX - MARGIN, p.x));
  p.z = Math.max(ROOM.minZ + MARGIN, Math.min(ROOM.maxZ - MARGIN, p.z));
  p.y = Math.max(0.35, Math.min(ROOM.height - 0.18, p.y));
  return p;
}

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'follow';
  /** user orbit around the target */
  yaw = Math.PI * 0.85;
  pitch = 0.32;
  dist = 3.1;
  private pos = new THREE.Vector3(2, 1.8, 2);
  private look = new THREE.Vector3(0, 1, 0);
  private vel = new THREE.Vector3();
  private lookVel = new THREE.Vector3();
  private fov = 50;
  shot: Shot | null = null;
  private shotT = 0;
  private userOrbitT = 0;
  /** set by the runtime: shake/punch-in when something happens */
  private punch = 0;
  /** distance from `from` to the first piece of furniture toward `to`, or null if clear */
  blocked: ((from: THREE.Vector3, to: THREE.Vector3) => number | null) | null = null;
  private shotAngle = 0;
  private shotEval = 0;
  private armEval = 0;
  private armLimit = Infinity;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(50, aspect, 0.05, 80);
    this.camera.position.copy(this.pos);
  }

  orbit(dx: number, dy: number) {
    this.yaw -= dx * 0.006;
    this.pitch = Math.max(-0.15, Math.min(1.25, this.pitch + dy * 0.004));
    this.userOrbitT = 2.5; // the user's framing wins over shots for a moment
  }

  zoom(d: number) {
    this.dist = Math.max(1.2, Math.min(7.5, this.dist * (1 + d)));
    this.userOrbitT = 2.5;
  }

  setShot(s: Shot | null) {
    if (s !== this.shot) this.shotT = 0;
    this.shot = s;
  }

  kick(amount = 1) {
    this.punch = Math.max(this.punch, amount);
  }

  update(dt: number, me: { pos: THREE.Vector3; yaw: number; height: number; speed: number }, partner: { pos: THREE.Vector3; yaw: number; height: number } | null) {
    this.shotT += dt;
    this.userOrbitT = Math.max(0, this.userOrbitT - dt);
    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3();
    let fov = 50;
    let stiffness = 5;

    if (this.mode === 'overview') {
      targetLook.set(0, 0.6, 0);
      const r = 9.5;
      targetPos.set(Math.sin(this.yaw) * r * Math.cos(Math.max(0.6, this.pitch)), 1.2 + Math.max(0.6, this.pitch) * 6, Math.cos(this.yaw) * r);
      fov = 55;
      stiffness = 4;
      // overview shows the dollhouse from above, intentionally outside the room
      this.integrate(dt, targetPos, targetLook, stiffness, false);
      return this.apply(fov, dt);
    }

    const useShot = this.shot && this.shot !== 'follow' && partner && this.userOrbitT <= 0;
    if (useShot && partner) {
      const mid = me.pos.clone().add(partner.pos).multiplyScalar(0.5);
      const axis = partner.pos.clone().sub(me.pos).setY(0);
      const sep = Math.max(0.2, axis.length());
      axis.normalize();
      const eyeH = Math.min(me.height, partner.height) * 0.93;
      const drift = Math.sin(this.shotT * 0.15) * 0.25;
      // narrow (portrait) screens need more distance to keep both faces in frame
      const narrow = Math.min(2.2, Math.max(1, 1.25 / Math.max(0.3, this.camera.aspect)));
      const faces = this.shot === 'faces';
      const d = faces ? Math.min(3.2, (1.45 + sep * 0.6) * narrow) : Math.min(4.2, (2.9 + sep * 0.5) * Math.sqrt(narrow));
      const camY = faces ? eyeH + 0.05 : 1.55;
      const lookAt = mid.clone().setY(faces ? eyeH - 0.04 : 0.85);
      // a shot direction is an angle away from the pair's side axis; prefer
      // the profile view, then rotate until furniture no longer blocks it
      const posFor = (ang: number, out = new THREE.Vector3()) => {
        const dir = new THREE.Vector3(-axis.z, 0, axis.x).applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
        out.copy(mid).addScaledVector(dir, faces ? d : d * 0.85);
        if (!faces) out.addScaledVector(axis.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), ang), d * 0.35 * Math.sign(Math.cos(ang) || 1));
        out.y = camY;
        return clampInRoom(out);
      };
      this.shotEval -= dt;
      if (this.shotEval <= 0 || this.shotT < dt * 1.5) {
        this.shotEval = 0.6;
        const room = (p: THREE.Vector3) => Math.min(p.x - ROOM.minX, ROOM.maxX - p.x, p.z - ROOM.minZ, ROOM.maxZ - p.z);
        const cands = [0, Math.PI, 0.5, -0.5, Math.PI + 0.5, Math.PI - 0.5, 1.0, -1.0, Math.PI + 1.0, Math.PI - 1.0];
        let best = this.shotAngle, bestScore = -Infinity;
        // the pair's mean facing: we want to see faces, not backs
        const fx = Math.sin(me.yaw) + Math.sin(partner.yaw), fz = Math.cos(me.yaw) + Math.cos(partner.yaw);
        const fl = Math.hypot(fx, fz);
        for (const ang of cands) {
          const p = posFor(ang);
          const vx = p.x - lookAt.x, vz = p.z - lookAt.z;
          const front = fl > 0.6 ? (vx * fx + vz * fz) / (fl * Math.max(1e-3, Math.hypot(vx, vz))) : 0;
          const clearDist = this.blocked ? this.blocked(lookAt, p) : null;
          const clear = clearDist === null;
          // how much of the intended distance survives room clamping
          const kept = p.distanceTo(lookAt) / d;
          const score = (clear ? 10 : 0) + front * 4 + kept * 3 + room(p) * 0.3 - Math.abs(Math.sin(ang)) * 0.8 + (ang === this.shotAngle ? 0.6 : 0);
          if (score > bestScore) {
            bestScore = score;
            best = ang;
          }
        }
        this.shotAngle = best;
      }
      if (faces) {
        posFor(this.shotAngle, targetPos).addScaledVector(axis, drift * 0.6);
        targetLook.copy(lookAt);
        fov = 38;
      } else if (this.shot === 'selfie') {
        const fwd = new THREE.Vector3(Math.sin(me.yaw), 0, Math.cos(me.yaw));
        targetPos.copy(mid).addScaledVector(fwd, 0.85);
        targetPos.y = eyeH + 0.2;
        targetLook.copy(mid).setY(eyeH - 0.05);
        fov = 62;
      } else {
        posFor(this.shotAngle, targetPos).addScaledVector(axis, drift);
        targetLook.copy(lookAt);
        fov = 46;
      }
      stiffness = this.shotT < 1.5 ? 2.2 : 3;
    } else {
      // third-person spring arm
      const head = me.pos.clone().setY(me.height * 0.82);
      const off = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
      // lead slightly in the direction of travel
      const lead = new THREE.Vector3(Math.sin(me.yaw), 0, Math.cos(me.yaw)).multiplyScalar(Math.min(0.5, me.speed * 0.25));
      targetLook.copy(head).add(lead);
      // arm collision against the room box: shorten the arm instead of clipping
      let d = this.dist;
      for (let i = 0; i < 12; i++) {
        const p = targetLook.clone().addScaledVector(off, d);
        if (p.x > ROOM.minX + MARGIN && p.x < ROOM.maxX - MARGIN && p.z > ROOM.minZ + MARGIN && p.z < ROOM.maxZ - MARGIN && p.y < ROOM.height - 0.18) break;
        d *= 0.85;
      }
      targetPos.copy(targetLook).addScaledVector(off, Math.max(0.9, d));
      // furniture between the camera and the character: pull the arm in
      this.armEval -= dt;
      if (this.blocked && this.armEval <= 0) {
        this.armEval = 0.1;
        const hit = this.blocked(targetLook, targetPos);
        this.armLimit = hit === null ? Infinity : Math.max(0.7, hit - 0.15);
      }
      if (this.armLimit < targetPos.distanceTo(targetLook)) targetPos.copy(targetLook).addScaledVector(off, this.armLimit);
      fov = 50 + Math.min(6, me.speed * 2);
      stiffness = 6;
    }
    clampInRoom(targetPos);
    this.integrate(dt, targetPos, targetLook, stiffness, true);
    return this.apply(fov, dt);
  }

  private integrate(dt: number, tp: THREE.Vector3, tl: THREE.Vector3, k: number, clamp: boolean) {
    // frame-rate independent exponential smoothing, plus a velocity term so
    // the camera eases into motion instead of snapping
    const step = (x: THREE.Vector3, v: THREE.Vector3, target: THREE.Vector3) => {
      const want = target.clone().sub(x).multiplyScalar(k);
      v.lerp(want, 1 - Math.exp(-k * 1.5 * dt));
      x.addScaledVector(v, dt);
    };
    step(this.pos, this.vel, tp);
    step(this.look, this.lookVel, tl);
    if (clamp) clampInRoom(this.pos);
  }

  private apply(fov: number, dt: number) {
    this.fov += (fov - this.fov) * (1 - Math.exp(-3 * dt));
    this.punch = Math.max(0, this.punch - dt * 2);
    const c = this.camera;
    c.position.copy(this.pos);
    c.fov = this.fov - this.punch * 3;
    c.updateProjectionMatrix();
    c.lookAt(this.look);
    return c;
  }

  /** Jump the camera to the target pose (first frame, teleports). */
  snap(me: { pos: THREE.Vector3; yaw: number; height: number; speed: number }) {
    this.yaw = me.yaw + Math.PI;
    const off = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    this.look.copy(me.pos).setY(me.height * 0.82);
    this.pos.copy(this.look).addScaledVector(off, this.dist);
    clampInRoom(this.pos);
    this.vel.set(0, 0, 0);
    this.lookVel.set(0, 0, 0);
  }
}
