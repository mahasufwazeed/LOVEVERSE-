import * as THREE from 'three';
import { buildAvatar, MORPHS } from '../engine/avatar/AvatarFactory';
import { compileSdf, polygonize } from '../engine/core/sdf';
import { buildRig, resolveSpec } from '../engine/avatar/rig';

const ALEX = { skinColor: '#E0AC88', hairStyle: 'short' as const, hairColor: '#3B2414', eyeColor: '#4E3424', shirtColor: '#4A6FA5', pantsColor: '#2C3447' };
const EMMA = { skinColor: '#F1C7A8', hairStyle: 'wavy' as const, hairColor: '#8A3B1E', eyeColor: '#3E7D5A', shirtColor: '#E9879F', pantsColor: '#5B3A6B', genderPresentation: 'feminine' as const, jewelry: 'earrings' as const };

describe('surface nets', () => {
  it('polygonises a sphere into a closed, outward-facing mesh', () => {
    const sdf = compileSdf({ prims: [{ kind: 'ellipsoid', c: [0, 0, 0], r: [0.1, 0.1, 0.1], k: 0, bone: 0 }] }, 0.03);
    const m = polygonize(sdf, 0.01);
    expect(m.vertexCount).toBeGreaterThan(300);
    // every vertex lies on the surface and its normal points outward
    for (let v = 0; v < m.vertexCount; v += 7) {
      const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
      expect(Math.abs(Math.hypot(x, y, z) - 0.1)).toBeLessThan(0.002);
      expect(x * m.normals[v * 3] + y * m.normals[v * 3 + 1] + z * m.normals[v * 3 + 2]).toBeGreaterThan(0);
    }
    // triangle winding agrees with outward normals
    let agree = 0;
    const ix = m.indices;
    for (let t = 0; t < ix.length; t += 3) {
      const a = new THREE.Vector3().fromArray(m.positions, ix[t] * 3);
      const b = new THREE.Vector3().fromArray(m.positions, ix[t + 1] * 3);
      const c = new THREE.Vector3().fromArray(m.positions, ix[t + 2] * 3);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      if (n.dot(a) > 0) agree++;
    }
    expect(agree / (ix.length / 3)).toBeGreaterThan(0.99);
  });
});

describe('skinned humanoid', () => {
  it('uses the UE5-style humanoid bone naming with a full hand rig', () => {
    const rig = buildRig(resolveSpec(ALEX));
    for (const n of ['pelvis', 'spine_01', 'spine_03', 'neck_01', 'head', 'upperarm_l', 'lowerarm_r', 'hand_l', 'index_03_l', 'thumb_01_r', 'thigh_l', 'calf_r', 'foot_l', 'ball_r']) {
      expect(rig.index[n]).toBeDefined();
    }
    expect(rig.names.length).toBeGreaterThan(50);
  });

  it.each([['Alex', ALEX], ['Emma', EMMA]])('builds %s as skinned meshes bound to one skeleton', async (_n, cfg) => {
    const a = await buildAvatar(cfg as any, 'medium');
    // generous ceiling: Jest runs suites in parallel and under ts-jest, so this
    // only catches pathological regressions. Real build times are measured
    // in the browser and recorded in docs/PERFORMANCE_REPORT.md.
    expect(a.stats.buildMs).toBeLessThan(60000);
    const skinned = a.meshes.filter((m) => (m as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh[];
    expect(skinned.map((m) => m.name)).toEqual(expect.arrayContaining(['body', 'head', 'hand_l', 'hand_r', 'hair', 'top', 'shoe_l', 'shoe_r']));
    for (const m of skinned) {
      expect(m.skeleton).toBe(a.skeleton);
      const w = m.geometry.attributes.skinWeight;
      const idx = m.geometry.attributes.skinIndex;
      for (let v = 0; v < w.count; v += 11) {
        const s = w.getX(v) + w.getY(v) + w.getZ(v) + w.getW(v);
        expect(Math.abs(s - 1)).toBeLessThan(1e-4);
        expect(idx.getX(v)).toBeLessThan(a.bones.length);
      }
    }
    // facial blend shapes exist
    expect(Object.keys(a.headMesh.morphTargetDictionary || {})).toEqual([...MORPHS]);
    // character stands on the floor and has a believable height
    const box = new THREE.Box3();
    a.group.updateMatrixWorld(true);
    for (const m of skinned) {
      const p = m.geometry.attributes.position;
      for (let v = 0; v < p.count; v++) box.expandByPoint(new THREE.Vector3(p.getX(v), p.getY(v), p.getZ(v)));
    }
    expect(box.min.y).toBeGreaterThan(-0.01);
    expect(box.min.y).toBeLessThan(0.02);
    expect(box.max.y).toBeGreaterThan(a.spec.height - 0.08);
    expect(box.max.y).toBeLessThan(a.spec.height + 0.18);
    // eslint-disable-next-line no-console
    console.log(`${_n}: ${a.stats.vertices} verts, ${a.stats.triangles} tris, built in ${a.stats.buildMs} ms`);
    a.dispose();
  }, 60000);
});
