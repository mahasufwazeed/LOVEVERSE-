import * as THREE from 'three';

// World-space IK helpers operating directly on THREE.Bone hierarchies.
// All rotations are applied as world-space deltas converted back into the
// bone's local frame, so they compose with any FK pose underneath.

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _t = new THREE.Vector3();
const _d1 = new THREE.Vector3();
const _d2 = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _id = new THREE.Quaternion();

export function worldPos(o: THREE.Object3D, out = new THREE.Vector3()) {
  return out.setFromMatrixPosition(o.matrixWorld);
}

/** Rotate `bone` (world space) by the minimal rotation taking dir `from` to `to`. */
export function rotateWorld(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, weight = 1) {
  if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) return;
  _q.setFromUnitVectors(_d1.copy(from).normalize(), _d2.copy(to).normalize());
  if (weight < 1) _q.slerp(_id, 1 - weight);
  applyWorldDelta(bone, _q);
}

export function applyWorldDelta(bone: THREE.Object3D, delta: THREE.Quaternion) {
  const parent = bone.parent!;
  parent.getWorldQuaternion(_pq);
  // local' = parent^-1 * delta * parent * local
  _wq.copy(_pq).invert().multiply(delta).multiply(_pq);
  bone.quaternion.premultiply(_wq);
  bone.updateMatrixWorld(true);
}

/** Set a bone's world orientation (blended with weight). */
export function setWorldQuaternion(bone: THREE.Object3D, q: THREE.Quaternion, weight = 1) {
  bone.parent!.getWorldQuaternion(_pq);
  _wq.copy(_pq).invert().multiply(q);
  if (weight >= 1) bone.quaternion.copy(_wq);
  else bone.quaternion.slerp(_wq, weight);
  bone.updateMatrixWorld(true);
}

/**
 * Analytic two-bone IK (shoulder-elbow-wrist or hip-knee-ankle).
 * `pole` is a world-space point the middle joint should bend toward.
 * Returns the reach error in metres (0 when the target was reached).
 */
export function twoBoneIK(
  upper: THREE.Object3D,
  lower: THREE.Object3D,
  end: THREE.Object3D,
  target: THREE.Vector3,
  pole: THREE.Vector3,
  weight = 1,
  softness = 0.002
): number {
  if (weight <= 0.001) return 0;
  worldPos(upper, _a);
  worldPos(lower, _b);
  worldPos(end, _c);
  const lab = _a.distanceTo(_b), lbc = _b.distanceTo(_c);
  _t.copy(target);
  if (weight < 1) _t.lerpVectors(_c, target, weight);
  const toT = _d1.subVectors(_t, _a);
  let dist = toT.length();
  const maxReach = lab + lbc - softness;
  const minReach = Math.abs(lab - lbc) + 0.005;
  const err = Math.max(0, dist - maxReach);
  dist = Math.min(maxReach, Math.max(minReach, dist));
  const axis = toT.normalize().clone();
  // bend plane from pole
  _pole.subVectors(pole, _a);
  _pole.addScaledVector(axis, -_pole.dot(axis));
  if (_pole.lengthSq() < 1e-8) {
    _pole.subVectors(_b, _a);
    _pole.addScaledVector(axis, -_pole.dot(axis));
  }
  _pole.normalize();
  const cosA = Math.max(-1, Math.min(1, (lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  const bNew = new THREE.Vector3().copy(_a).addScaledVector(axis, cosA * lab).addScaledVector(_pole, sinA * lab);
  rotateWorld(upper, _d2.subVectors(_b, _a).clone(), bNew.clone().sub(_a));
  worldPos(lower, _b);
  worldPos(end, _c);
  const endTarget = new THREE.Vector3().copy(_a).addScaledVector(axis, dist);
  rotateWorld(lower, _c.clone().sub(_b), endTarget.sub(_b));
  return err;
}

/**
 * Aim a chain (e.g. spine + neck + head) so `effector` moves toward `target`
 * using a few cyclic-coordinate-descent passes with per-joint limits.
 */
export function ccd(chain: THREE.Object3D[], effector: THREE.Object3D, target: THREE.Vector3, iterations = 3, maxAngle = 0.35, weight = 1) {
  const e = new THREE.Vector3();
  const j = new THREE.Vector3();
  for (let it = 0; it < iterations; it++) {
    for (let i = chain.length - 1; i >= 0; i--) {
      worldPos(effector, e);
      worldPos(chain[i], j);
      const from = e.clone().sub(j);
      const to = target.clone().sub(j);
      if (from.lengthSq() < 1e-8 || to.lengthSq() < 1e-8) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
      const angle = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
      const limit = maxAngle / iterations;
      let w = weight;
      if (angle > limit) w *= limit / angle;
      q.slerp(_id, 1 - w);
      applyWorldDelta(chain[i], q);
    }
  }
}

/**
 * Turn neck + head so the face (local +Z of the head bone at rest) looks at
 * `target`, with yaw/pitch limits relative to the chest.
 */
export function lookAt(neck: THREE.Object3D, head: THREE.Object3D, chestQuat: THREE.Quaternion, target: THREE.Vector3, weight: number, maxYaw = 1.1, maxPitch = 0.6) {
  if (weight <= 0.001) return;
  const hp = worldPos(head, new THREE.Vector3());
  const dirW = target.clone().sub(hp).normalize();
  // express desired direction in chest space for limiting
  const inv = chestQuat.clone().invert();
  const d = dirW.clone().applyQuaternion(inv);
  let yaw = Math.atan2(d.x, d.z);
  let pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
  yaw = Math.max(-maxYaw, Math.min(maxYaw, yaw));
  pitch = Math.max(-maxPitch, Math.min(maxPitch, pitch));
  const limited = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).applyQuaternion(chestQuat);
  for (const [bone, share] of [[neck, 0.4], [head, 1]] as [THREE.Object3D, number][]) {
    const q = new THREE.Quaternion();
    bone.getWorldQuaternion(q);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    rotateWorld(bone, fwd, limited, weight * share);
  }
}

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
