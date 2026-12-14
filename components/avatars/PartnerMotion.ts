import { Vector3, MathUtils } from 'three';
import type { AvatarParts } from './AvatarRenderer';
import type { CoupleInteraction, InteractionPhase } from '../../types';

const down = new Vector3(0, -1, 0);
const { sin, cos, PI } = Math;
const ease = (v: number) => MathUtils.smootherstep(v, 0, 1);
const mix = MathUtils.lerp;
export const pairedActions = new Set<CoupleInteraction>([
  'dance',
  'hug',
  'kiss',
  'forehead_kiss',
  'hold_hands',
]);

// Two equal 25.5 cm segments. The bend direction projects onto the
// plane perpendicular to the shoulder-to-hand line, so elbows stay outside.
function reach(p: AvatarParts, side: number, goal: Vector3, amount: number) {
  const key = side < 0 ? 'left' : 'right',
    arm = p.arms[key],
    elbow = p.elbows[key];
  const line = goal.sub(arm.position);
  const half = Math.min(0.25499, line.length() / 2);
  line.normalize();
  const bend = new Vector3(side, -0.78, -0.42);
  bend
    .addScaledVector(line, -line.dot(bend))
    .normalize()
    .multiplyScalar(Math.sqrt(0.255 ** 2 - half ** 2));
  const upper = line.clone().multiplyScalar(half).add(bend).normalize();
  const lower = line.multiplyScalar(half).sub(bend).normalize();
  const q = arm.quaternion.clone().setFromUnitVectors(down, upper);
  const local = q.clone().invert().multiply(q.clone().setFromUnitVectors(down, lower));
  arm.quaternion.slerp(q, amount);
  elbow.quaternion.slerp(local, amount);
}

export function partnerPose(
  p: AvatarParts,
  sign: number,
  action: CoupleInteraction,
  phase: InteractionPhase,
  f: number,
  time: number
) {
  const turning = phase === 'TURNING',
    approaching = phase === 'APPROACHING',
    returning = phase === 'RETURNING';
  const held = phase === 'ACTION',
    release = phase === 'REACTION';
  const travel = turning ? 0 : approaching ? ease(f) : returning ? 1 - ease(f) : 1;
  const weight = held ? ease(f * 4) : release ? 1 - ease(f) : 0;
  const beat = held ? f : release ? 1 : 0;
  const hand = action === 'hold_hands',
    dance = action === 'dance',
    hug = action === 'hug';
  const turn = turning ? ease(f) : returning ? 1 - ease(f) : 1;
  const align = phase === 'ALIGNING' ? ease(f) : held || release ? 1 : returning ? 1 - ease(f * 2) : 0;
  const pivot = dance ? 2 * PI * ease(beat) : 0;
  const sway = sin(beat * PI * 4) * weight;
  const gap = hand ? 0.45 : dance ? 0.434 : hug ? 0.325 : 0.36;
  const radius = mix(0.75, gap, travel) - (hug ? 0.099 : hand || dance ? 0 : 0.048) * weight;
  const stride = approaching || returning ? sin(2 * PI * travel) * 0.335 : 0;
  const bounce = dance ? 0.045 * sway * sway : 0.019 * stride * stride;
  p.group.position.set(
    -sign * radius * cos(pivot),
    0.032 + bounce,
    0.2 + sign * (radius * sin(pivot) + (hug ? 0.112 : 0) * weight) + 0.29 * travel
  );
  p.group.rotation.set(0, sign * mix(0.27, PI / 2, turn) + pivot - sign * (hand ? 1.42 : 0) * align, 0);
  const nod = action === 'forehead_kiss' ? (sign > 0 ? 0.32 : -0.25) : 0;
  p.head.position.set(hug ? -0.106 * weight : 0, 1.38 + nod * 0.32 * weight + 0.007 * sin(time * 3), 0);
  p.head.rotation.set(
    nod * weight + 0.027 * sin(time * 2),
    hand ? sign * 0.48 * align : 0,
    (hug ? 0.26 : sign * 0.115) * weight + 0.04 * sway
  );
  p.torso.rotation.set(0, 0.06 * stride, 0.035 * sway);
  p.hair.rotation.z = 0.035 * sway;
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right',
      step = s * stride;
    const knee = Math.max(0, step) * 0.8 + (dance ? 0.25 * Math.max(0, s * sway) : 0);
    p.legs[key].rotation.set(step - knee * 0.48, 0, 0);
    p.knees[key].rotation.set(knee, 0, 0);
    p.arms[key].rotation.set(-step + 0.07, 0, 0.102 * s);
    p.elbows[key].rotation.set(-0.21, 0, 0);
    if (hand) {
      if (s === sign) {
        // Transform the same center point to each avatar's local space.
        const angle = p.group.rotation.y;
        reach(
          p,
          s,
          new Vector3(
            sign * radius * cos(angle) - 0.16 * sin(angle),
            0.79 + 0.04 * sway,
            sign * radius * sin(angle) + 0.16 * cos(angle)
          ),
          weight
        );
      }
    } else {
      const y = hug
        ? 1.05 + s * 0.105
        : dance
          ? 1.04 + sign * s * 0.135 + 0.075 * sway
          : 1.08 + s * 0.13;
      reach(
        p,
        s,
        new Vector3(s * (hug ? 0.277 : 0.26), y, hug ? 0.488 : dance ? radius : 0.41),
        weight
      );
    }
  }
  return weight > 0.75 && !dance && !hand;
}
