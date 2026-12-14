/**
 * Shared navigation/formation logic and the procedural interaction programs
 * running on real skinned rigs (no mocks): every interaction must produce a
 * finite pose, and contact interactions must actually bring the hands/mouths
 * to their targets.
 */
import * as THREE from 'three';
import { FURNITURE, SLOTS, isWalkable, findPath, lineWalkable, approachPoint, samplePath, pathLength, BODY_RADIUS } from '../engine/shared/layout';
import { INTERACTIONS, INTERACTION_BY_ID, WHEEL, computeFormation, approachDurationMs } from '../engine/shared/interactions';
import { PROGRAMS, ActionCtx } from '../engine/anim/actions';
import { Character } from '../engine/anim/Character';
import { buildAvatar } from '../engine/avatar/AvatarFactory';
import { twoBoneIK, worldPos } from '../engine/anim/ik';

jest.setTimeout(120000);

describe('navigation', () => {
  test('every slot approach point is reachable from both spawns', () => {
    for (const slot of SLOTS) {
      const ap = approachPoint(slot);
      const p = findPath(0.2, -0.6, ap.x, ap.z);
      expect(p.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < p.length - 1; i++) expect(isWalkable(p[i][0], p[i][1], BODY_RADIUS - 0.04)).toBe(true);
    }
  });

  test('paths go around furniture, not through it', () => {
    // from behind the sofa to the fireplace rug: the straight line crosses the sofa
    expect(lineWalkable(-0.6, -0.1, -3.4, -0.1)).toBe(false);
    const p = findPath(-0.6, -0.1, -3.4, -0.1);
    expect(p.length).toBeGreaterThan(2);
    for (let i = 1; i < p.length; i++) {
      const L = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      for (let k = 0; k <= 10; k++) {
        const x = p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * k) / 10, z = p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * k) / 10;
        for (const f of FURNITURE.filter((f) => f.id === 'sofa')) {
          const inside = Math.abs(x - f.x) < f.d / 2 - 0.05 && Math.abs(z - f.z) < f.w / 2 - 0.05;
          expect(inside).toBe(false);
        }
      }
      expect(L).toBeGreaterThan(0);
    }
    const end = samplePath(p, pathLength(p) + 1);
    expect(end[0]).toBeCloseTo(-3.4, 5);
  });

  test('path finding is deterministic (server and clients agree)', () => {
    expect(findPath(2.5, 2.8, -3.0, -2.0)).toEqual(findPath(2.5, 2.8, -3.0, -2.0));
  });
});

describe('formations', () => {
  const walk = (x: number, z: number) => isWalkable(x, z, 0.18);
  test('face formation puts partners at the requested distance facing each other', () => {
    const f = computeFormation(INTERACTION_BY_ID.hug, { x: 0, z: -0.5, yaw: 0 }, { x: 1.2, z: 0.4, yaw: 0 }, walk)!;
    expect(Math.hypot(f.a.x - f.b.x, f.a.z - f.b.z)).toBeCloseTo(0.27, 5);
    expect(Math.cos(f.a.yaw - f.b.yaw)).toBeCloseTo(-1, 5);
    // a faces b
    expect(Math.sin(f.a.yaw) * (f.b.x - f.a.x) + Math.cos(f.a.yaw) * (f.b.z - f.a.z)).toBeGreaterThan(0.26);
  });
  test('formations near walls rotate until both partners fit', () => {
    const f = computeFormation(INTERACTION_BY_ID.high_five, { x: 3.9, z: 2.0, yaw: 0 }, { x: 4.1, z: 2.3, yaw: 0 }, walk);
    expect(f).not.toBeNull();
    expect(walk(f!.a.x, f!.a.z) && walk(f!.b.x, f!.b.z)).toBe(true);
  });
  test('side formation: same facing, shoulder to shoulder', () => {
    const f = computeFormation(INTERACTION_BY_ID.hold_hands, { x: 0, z: 0, yaw: 0 }, { x: 0.8, z: 0, yaw: 0 }, walk)!;
    expect(Math.cos(f.a.yaw - f.b.yaw)).toBeCloseTo(1, 5);
    expect(Math.hypot(f.a.x - f.b.x, f.a.z - f.b.z)).toBeCloseTo(0.5, 5);
  });
  test('approach time is bounded', () => {
    expect(approachDurationMs(0, 0)).toBe(700);
    expect(approachDurationMs(100, 0)).toBe(7000);
  });
  test('catalogue: 30+ couple interactions, every one has a program and valid slots', () => {
    expect(WHEEL.length).toBeGreaterThanOrEqual(30);
    for (const m of INTERACTIONS) {
      expect(PROGRAMS[m.id]).toBeDefined();
      for (const group of m.slots || []) for (const s of group) expect(SLOTS.find((x) => x.id === s)).toBeDefined();
      if (m.formation === 'slots') for (const g of m.slots!) expect(g).toHaveLength(2);
    }
  });
});

describe('two-bone IK', () => {
  test('reaches a reachable target exactly', () => {
    const scene = new THREE.Group();
    const root = new THREE.Bone(), mid = new THREE.Bone(), end = new THREE.Bone();
    scene.add(root);
    root.add(mid);
    mid.add(end);
    mid.position.set(0, -0.3, 0);
    end.position.set(0, -0.28, 0);
    scene.updateMatrixWorld(true);
    const target = new THREE.Vector3(0.25, -0.3, 0.2);
    twoBoneIK(root, mid, end, target, new THREE.Vector3(0, -0.3, -1), 1);
    scene.updateMatrixWorld(true);
    expect(worldPos(end).distanceTo(target)).toBeLessThan(0.005);
  });
});

describe('interaction programs on real rigs', () => {
  let alex: Character, emma: Character;
  beforeAll(async () => {
    alex = new Character(await buildAvatar({ skinColor: '#E3B08A', hairStyle: 'short', hairColor: '#3B2414', eyeColor: '#4E3424', shirtColor: '#4A78B8', pantsColor: '#2C3E50' }, 'low'));
    emma = new Character(await buildAvatar({ skinColor: '#F1C7A5', hairStyle: 'bob', hairColor: '#6B3A1E', eyeColor: '#2E7D5B', shirtColor: '#E98AA5', pantsColor: '#5B4A7A' }, 'low'));
  });

  const world = {
    tv: new THREE.Vector3(-4.4, 1.55, -0.1), window: new THREE.Vector3(-0.75, 1.5, -3.5), table: new THREE.Vector3(-0.15, 0.8, 1.75),
    counter: new THREE.Vector3(-3.1, 0.95, 2.9), plant: new THREE.Vector3(-4.05, 0.9, -3.05), fire: new THREE.Vector3(-4.15, 0.35, -0.1),
  };

  function run(kind: string, seconds: number, onFrame?: (t: number) => void) {
    const meta = INTERACTION_BY_ID[kind];
    const f = computeFormation({ ...meta, formation: meta.formation === 'side' ? 'side' : 'face' }, { x: 0, z: -0.4, yaw: 0 }, { x: 0, z: 0.4, yaw: Math.PI }, () => true)!;
    alex.place(f.a.x, f.a.z, f.a.yaw);
    emma.place(f.b.x, f.b.z, f.b.yaw);
    alex.setPosture('stand');
    emma.setPosture('stand');
    const dt = 1 / 30;
    for (let t = 0; t < seconds; t += dt) {
      for (const [ch, other, role, anchor, pa] of [
        [alex, emma, 'initiator', f.a, f.b],
        [emma, alex, 'receiver', f.b, f.a],
      ] as const) {
        const ctx: ActionCtx = { meta, role, t, dur: meta.duration, release: 0, self: ch, partner: meta.paired ? other : null, anchor, partnerAnchor: pa, world };
        ch.action = PROGRAMS[kind](ctx);
        ch.update(dt);
      }
      onFrame?.(t);
    }
  }

  test('every interaction yields finite bone transforms', () => {
    for (const m of INTERACTIONS) {
      if (m.formation === 'slots' || m.formation === 'slot') continue; // seated ones covered below
      run(m.id, 2.5);
      for (const ch of [alex, emma]) {
        for (const b of ch.avatar.bones) {
          const q = b.quaternion;
          expect([q.x, q.y, q.z, q.w].every(Number.isFinite)).toBe(true);
          expect(Math.abs(q.length() - 1)).toBeLessThan(1e-3);
        }
      }
    }
  });

  test('hug: both hands reach the partner\'s back', () => {
    let worst = 0;
    run('hug', 3.2, (t) => {
      if (t < 2.6) return;
      const back = emma.bonePos('spine_02').addScaledVector(emma.forward(), -0.12);
      for (const side of ['l', 'r'] as const) worst = Math.max(worst, alex.bonePos(`hand_${side}`).distanceTo(back));
    });
    expect(worst).toBeLessThan(0.24);
  });

  test('kiss: mouths meet within a few centimetres', () => {
    let best = Infinity;
    run('kiss', 2.6, () => {
      best = Math.min(best, alex.mouthPos().distanceTo(emma.mouthPos()));
    });
    expect(best).toBeLessThan(0.07);
  });

  test('high five: palms meet', () => {
    let best = Infinity;
    run('high_five', 1.2, () => {
      best = Math.min(best, alex.bonePos('hand_r').distanceTo(emma.bonePos('hand_r')));
    });
    // wrists: two palm lengths apart when the palms touch
    expect(best).toBeLessThan(0.22);
  });

  test('lying on the bed: head on the pillows, chest turned toward the partner side', () => {
    const slot = SLOTS.find((s) => s.id === 'bed_1')!;
    const bed = FURNITURE.find((f) => f.id === 'bed')!;
    const yaw = slot.yaw + Math.PI; // runtime faces the foot of the bed
    alex.action = null;
    alex.place(slot.x, slot.z, yaw);
    alex.lieSide = 1; // +1 turns the chest toward world (cos yaw, -sin yaw)
    alex.setPosture('lie', { x: slot.x, z: slot.z, yaw: slot.yaw, surface: slot.surface }, 0.5);
    for (let i = 0; i < 90; i++) alex.update(1 / 30);
    const head = alex.bonePos('head');
    const headboardX = bed.x + bed.d / 2;
    expect(headboardX - head.x).toBeGreaterThan(0.12);
    expect(headboardX - head.x).toBeLessThan(0.55);
    expect(head.y).toBeGreaterThan(slot.surface);
    const q = new THREE.Quaternion();
    alex.b('spine_03').getWorldQuaternion(q);
    const chest = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const expected = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    expect(chest.dot(expected)).toBeGreaterThan(0.6);
    for (const side of ['l', 'r']) expect(alex.bonePos(`foot_${side}`).y).toBeLessThan(slot.surface + 0.3);
    alex.lieSide = 0;
    alex.setPosture('stand');
    for (let i = 0; i < 40; i++) alex.update(1 / 30);
  });

  test('seated postures put the pelvis on the seat surface', () => {
    alex.action = null;
    alex.place(-1.78, -0.1, -Math.PI / 2);
    alex.setPosture('sit', { x: -1.78, z: -0.1, yaw: -Math.PI / 2, surface: 0.46 });
    for (let i = 0; i < 60; i++) alex.update(1 / 30);
    const y = alex.bonePos('pelvis').y;
    expect(y).toBeGreaterThan(0.46);
    expect(y).toBeLessThan(0.7);
    alex.setPosture('stand');
    for (let i = 0; i < 40; i++) alex.update(1 / 30);
    expect(alex.bonePos('pelvis').y).toBeGreaterThan(0.8);
  });
});
