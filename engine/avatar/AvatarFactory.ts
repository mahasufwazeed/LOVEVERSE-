import * as THREE from 'three';
import type { AvatarConfig } from '../../types';
import { compileSdf, polygonize, cullTriangles, primDistance, FlatPrims, PolyMesh, Prim, SdfModel, CompiledSdf, Vec3 } from '../core/sdf';
import { eyeTexture, fabricWeave, knit, hairStrands } from '../core/textures';
import { buildRig, resolveSpec, AvatarSpec, RigDef, Side } from './rig';
import { bodyPrims, handPrims, headPrims, hairModel, topModel, bottomModel, shoeModel, beardModel, HeadInfo } from './anatomy';

export type AvatarQuality = 'high' | 'medium' | 'low';

const CELLS: Record<AvatarQuality, { body: number; head: number; hand: number; hair: number; cloth: number }> = {
  high: { body: 0.0095, head: 0.0036, hand: 0.0026, hair: 0.005, cloth: 0.0095 },
  medium: { body: 0.012, head: 0.0046, hand: 0.0034, hair: 0.0065, cloth: 0.012 },
  low: { body: 0.017, head: 0.006, hand: 0.0046, hair: 0.009, cloth: 0.017 },
};

export const MORPHS = ['jawOpen', 'smile', 'frown', 'pucker', 'wide', 'browUp', 'browDown', 'browInnerUp', 'cheekRaise'] as const;
export type MorphName = (typeof MORPHS)[number];

export interface AvatarInstance {
  group: THREE.Group;
  spec: AvatarSpec;
  rig: RigDef;
  bones: THREE.Bone[];
  bone: (name: string) => THREE.Bone;
  skeleton: THREE.Skeleton;
  meshes: THREE.Mesh[];
  headMesh: THREE.SkinnedMesh;
  morph: Record<MorphName, number>;
  eyes: Record<Side, THREE.Object3D>;
  lids: Record<Side, { upper: THREE.Object3D; lower: THREE.Object3D; restUpper: number }>;
  brows: Record<Side, THREE.Object3D>;
  blush: { value: number };
  headInfo: HeadInfo;
  stats: { vertices: number; triangles: number; buildMs: number };
  dispose: () => void;
}

const yieldFrame = () => new Promise<void>((r) => setTimeout(r, 0));

// ----------------------------------------------------------------- weights
function skinWeights(
  pos: Float32Array,
  prims: Prim[],
  sigma: number,
  post?: (x: number, y: number, z: number, w: Map<number, number>) => void
) {
  const n = pos.length / 3;
  const idx = new Uint16Array(n * 4);
  const wts = new Float32Array(n * 4);
  const flat = new FlatPrims(prims.filter((p) => !p.sub), sigma * 6);
  const d = new Float32Array(flat.n);
  const acc = new Map<number, number>();
  const tb = [0, 0, 0, 0], tw = [0, 0, 0, 0];
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    let dmin = Infinity;
    for (let i = 0; i < flat.n; i++) {
      d[i] = flat.inBox(i, x, y, z) ? flat.dist(i, x, y, z) : Infinity;
      if (d[i] < dmin) dmin = d[i];
    }
    if (dmin === Infinity) {
      for (let i = 0; i < flat.n; i++) {
        d[i] = flat.dist(i, x, y, z);
        if (d[i] < dmin) dmin = d[i];
      }
    }
    acc.clear();
    for (let i = 0; i < flat.n; i++) {
      const e = (d[i] - dmin) / sigma;
      if (e > 5) continue;
      const w = Math.exp(-e * e * 0.5 - e);
      const b = flat.bone[i];
      acc.set(b, (acc.get(b) || 0) + w);
    }
    if (post) post(x, y, z, acc);
    tw[0] = tw[1] = tw[2] = tw[3] = 0;
    acc.forEach((w, b) => {
      // insertion into a fixed top-4 list
      for (let k = 0; k < 4; k++) {
        if (w > tw[k]) {
          for (let m = 3; m > k; m--) { tw[m] = tw[m - 1]; tb[m] = tb[m - 1]; }
          tw[k] = w; tb[k] = b;
          break;
        }
      }
    });
    const sum = tw[0] + tw[1] + tw[2] + tw[3] || 1;
    for (let k = 0; k < 4; k++) {
      idx[v * 4 + k] = tw[k] > 0 ? tb[k] : 0;
      wts[v * 4 + k] = tw[k] / sum;
    }
  }
  return { idx, wts };
}

function rigidWeights(n: number, bone: number) {
  const idx = new Uint16Array(n * 4);
  const wts = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    idx[v * 4] = bone;
    wts[v * 4] = 1;
  }
  return { idx, wts };
}

function ambientOcclusion(mesh: PolyMesh, sdf: CompiledSdf, dist: number): Float32Array {
  const ao = new Float32Array(mesh.vertexCount);
  const p = mesh.positions, nrm = mesh.normals;
  for (let v = 0; v < mesh.vertexCount; v++) {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    const a = sdf(x + nrm[v * 3] * dist, y + nrm[v * 3 + 1] * dist, z + nrm[v * 3 + 2] * dist) / dist;
    const b = sdf(x + nrm[v * 3] * dist * 2.5, y + nrm[v * 3 + 1] * dist * 2.5, z + nrm[v * 3 + 2] * dist * 2.5) / (dist * 2.5);
    ao[v] = Math.max(0.35, Math.min(1, (a + b) * 0.5));
  }
  return ao;
}

function geometryFrom(mesh: PolyMesh, skin: { idx: Uint16Array; wts: Float32Array }, colors?: Float32Array, uv?: Float32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin.idx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skin.wts, 4));
  if (colors) g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  g.computeBoundingSphere();
  return g;
}

function cylindricalUV(mesh: PolyMesh, cx: number, cz: number, ru: number, rv: number) {
  const uv = new Float32Array(mesh.vertexCount * 2);
  for (let v = 0; v < mesh.vertexCount; v++) {
    const x = mesh.positions[v * 3] - cx, y = mesh.positions[v * 3 + 1], z = mesh.positions[v * 3 + 2] - cz;
    uv[v * 2] = ((Math.atan2(x, z) / (Math.PI * 2)) + 0.5) * ru;
    uv[v * 2 + 1] = y * rv;
  }
  return uv;
}

const col = (hex: string) => new THREE.Color(hex);

// --------------------------------------------------------------- materials
function skinMaterial(blush: { value: number }, blushColor: THREE.Color) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.52,
    metalness: 0,
    sheen: 0.35,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color(0.9, 0.45, 0.38),
    clearcoat: 0.04,
    clearcoatRoughness: 0.6,
  });
  // Cheap subsurface approximation: wrap diffuse lighting and redden the
  // terminator, plus an animated blush mask driven by the emotion system.
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uBlush = blush;
    shader.uniforms.uBlushColor = { value: blushColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float blushMask;\nvarying float vBlush;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlush = blushMask;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uBlush;\nuniform vec3 uBlushColor;\nvarying float vBlush;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uBlushColor, clamp(vBlush * uBlush, 0.0, 1.0));')
      .replace(
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.10, 0.025, 0.015);'
      );
  };
  m.customProgramCacheKey = () => 'lv-skin';
  return m;
}

// ------------------------------------------------------------------ build
export async function buildAvatar(config: AvatarConfig, quality: AvatarQuality = 'high'): Promise<AvatarInstance> {
  const t0 = Date.now();
  const spec = resolveSpec(config);
  const rig = buildRig(spec);
  const cells = CELLS[quality];
  const group = new THREE.Group();
  group.name = 'avatar';

  // Skeleton: identity rest rotations, model-space rest positions.
  const bones = rig.names.map((name) => {
    const b = new THREE.Bone();
    b.name = name;
    return b;
  });
  rig.parents.forEach((p, i) => {
    const r = rig.rest[i];
    if (p < 0) {
      bones[i].position.set(r[0], r[1], r[2]);
      group.add(bones[i]);
    } else {
      const pr = rig.rest[p];
      bones[i].position.set(r[0] - pr[0], r[1] - pr[1], r[2] - pr[2]);
      bones[p].add(bones[i]);
    }
  });
  const inverses = rig.rest.map((r) => new THREE.Matrix4().makeTranslation(-r[0], -r[1], -r[2]));
  const skeleton = new THREE.Skeleton(bones, inverses);
  const meshes: THREE.Mesh[] = [];
  const disposables: { dispose: () => void }[] = [];
  let vertices = 0, triangles = 0;

  const addSkinned = (geo: THREE.BufferGeometry, mat: THREE.Material, name: string) => {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
    m.bind(skeleton, new THREE.Matrix4());
    meshes.push(m);
    disposables.push(geo, mat);
    vertices += geo.attributes.position.count;
    triangles += (geo.index?.count || 0) / 3;
    return m;
  };

  const skinTone = col(spec.skin);
  const headIdx = rig.index.head, neckIdx = rig.index.neck_01;
  const headY = rig.rest[headIdx][1];
  // Shared neck blend so the body's neck and the head mesh deform identically.
  const neckBlend = (y: number, w: Map<number, number>, faceFront: boolean) => {
    const hw = w.get(headIdx) || 0, nw = w.get(neckIdx) || 0;
    const tot = hw + nw;
    if (tot <= 0) return;
    const f = faceFront ? 1 : Math.max(0, Math.min(1, (y - (headY - 0.06)) / 0.06));
    w.set(headIdx, tot * f);
    w.set(neckIdx, tot * (1 - f));
  };

  // ---- garments first (needed to hide covered skin)
  const body = bodyPrims(spec, rig);
  const garmentSdfs: CompiledSdf[] = [];
  const top = compileSdf(topModel(spec, rig, body), cells.cloth * 3);
  garmentSdfs.push(top);
  const bottomM = bottomModel(spec, rig, body);
  const bottom = bottomM ? compileSdf(bottomM, cells.cloth * 3) : null;
  if (bottom) garmentSdfs.push(bottom);
  const shoes = (['l', 'r'] as Side[]).map((side) => compileSdf(shoeModel(spec, rig, body, side), cells.cloth * 3));
  garmentSdfs.push(...shoes);

  // ---- body
  const bodySdf = compileSdf({ prims: body }, cells.body * 3);
  let bodyMesh = polygonize(bodySdf, cells.body);
  const hidden = new Uint8Array(bodyMesh.vertexCount);
  for (let v = 0; v < bodyMesh.vertexCount; v++) {
    const x = bodyMesh.positions[v * 3], y = bodyMesh.positions[v * 3 + 1], z = bodyMesh.positions[v * 3 + 2];
    for (const g of garmentSdfs) if (g(x, y, z) < -0.0035) { hidden[v] = 1; break; }
  }
  bodyMesh = cullTriangles(bodyMesh, hidden);
  const bodyAO = ambientOcclusion(bodyMesh, bodySdf, 0.02);
  const bodyCol = new Float32Array(bodyMesh.vertexCount * 3);
  for (let v = 0; v < bodyMesh.vertexCount; v++) {
    const a = 0.55 + 0.45 * bodyAO[v];
    bodyCol[v * 3] = skinTone.r * a;
    bodyCol[v * 3 + 1] = skinTone.g * a * 0.98;
    bodyCol[v * 3 + 2] = skinTone.b * a * 0.97;
  }
  const blush = { value: 0 };
  const blushColor = new THREE.Color(1.0, 0.62, 0.62);
  const skinMat = skinMaterial(blush, blushColor);
  const bodyGeo = geometryFrom(
    bodyMesh,
    skinWeights(bodyMesh.positions, body, 0.012, (_x, y, _z, w) => neckBlend(y, w, false)),
    bodyCol
  );
  bodyGeo.setAttribute('blushMask', new THREE.BufferAttribute(new Float32Array(bodyMesh.vertexCount), 1));
  addSkinned(bodyGeo, skinMat, 'body');
  await yieldFrame();

  // ---- hands
  for (const side of ['l', 'r'] as Side[]) {
    const prims = handPrims(rig, side, spec);
    const sdf = compileSdf({ prims }, cells.hand * 3);
    const hm = polygonize(sdf, cells.hand);
    const ao = ambientOcclusion(hm, sdf, 0.006);
    const n = rig.palmNormal[side];
    const tips = prims.filter((p) => p.tag === 'fingertip');
    const c = new Float32Array(hm.vertexCount * 3);
    for (let v = 0; v < hm.vertexCount; v++) {
      const x = hm.positions[v * 3], y = hm.positions[v * 3 + 1], z = hm.positions[v * 3 + 2];
      const dorsal = -(hm.normals[v * 3] * n[0] + hm.normals[v * 3 + 1] * n[1] + hm.normals[v * 3 + 2] * n[2]);
      let nail = 0;
      for (const tp of tips) {
        if (primDistance(tp, x, y, z) < 0.0012 && dorsal > 0.45) {
          const b = tp.b!;
          if (Math.hypot(x - b[0], y - b[1], z - b[2]) < 0.012) nail = 1;
        }
      }
      const a = 0.6 + 0.4 * ao[v];
      const palm = dorsal < -0.3 ? 1.04 : 1;
      c[v * 3] = (nail ? 0.93 : skinTone.r * palm) * a;
      c[v * 3 + 1] = (nail ? 0.72 : skinTone.g * (palm > 1 ? 0.97 : 1)) * a;
      c[v * 3 + 2] = (nail ? 0.7 : skinTone.b * (palm > 1 ? 0.97 : 1)) * a;
    }
    const geo = geometryFrom(hm, skinWeights(hm.positions, prims, 0.004), c);
    geo.setAttribute('blushMask', new THREE.BufferAttribute(new Float32Array(hm.vertexCount), 1));
    addSkinned(geo, skinMat, `hand_${side}`);
  }
  await yieldFrame();

  // ---- head
  const { prims: headP, info } = headPrims(spec, rig);
  const headSdf = compileSdf({ prims: headP }, cells.head * 3);
  const hmesh = polygonize(headSdf, cells.head);
  const hs = info.scale, o = info.origin;
  const hv = hmesh.vertexCount;
  const headAO = ambientOcclusion(hmesh, headSdf, 0.008);
  const lipColor = col(spec.lipColor);
  const browCol = col(spec.browColor);
  const headCol = new Float32Array(hv * 3);
  const blushMask = new Float32Array(hv);
  const lips = headP.filter((p) => p.tag === 'lips');
  const mouthP = headP.find((p) => p.tag === 'mouth')!;
  for (let v = 0; v < hv; v++) {
    const x = hmesh.positions[v * 3], y = hmesh.positions[v * 3 + 1], z = hmesh.positions[v * 3 + 2];
    const lx = (x - o[0]) / hs, ly = (y - o[1]) / hs, lz = (z - o[2]) / hs;
    let r = skinTone.r, g = skinTone.g, b = skinTone.b;
    // lips
    let lipD = Infinity;
    for (const lp of lips) lipD = Math.min(lipD, primDistance(lp, x, y, z));
    const lipT = Math.max(0, Math.min(1, 1 - (lipD - 0.0006) / 0.0022)) * (lz > 0.082 ? 1 : 0);
    r += (lipColor.r - r) * lipT; g += (lipColor.g - g) * lipT; b += (lipColor.b - b) * lipT;
    // mouth interior (visible when the jaw opens)
    if (primDistance(mouthP, x, y, z) < 0.0012 && lz < 0.1) {
      const deep = Math.max(0, Math.min(1, (0.1 - lz) / 0.006));
      r = r * (1 - deep) + 0.22 * deep; g = g * (1 - deep) + 0.05 * deep; b = b * (1 - deep) + 0.06 * deep;
    }
    // cheek warmth + blush mask
    const ck = Math.exp(-(((Math.abs(lx) - 0.042) / 0.016) ** 2 + ((ly - 0.052) / 0.014) ** 2)) * (lz > 0.05 ? 1 : 0);
    blushMask[v] = ck;
    r *= 1 + ck * 0.04; g *= 1 - ck * 0.03; b *= 1 - ck * 0.03;
    // makeup: eyeshadow / liner zone above eyes
    if (spec.makeup !== 'none') {
      const es = Math.exp(-(((Math.abs(lx) - 0.032) / 0.013) ** 2 + ((ly - 0.093) / 0.006) ** 2)) * (lz > 0.07 ? 1 : 0);
      const k = spec.makeup === 'glam' ? 0.35 : 0.15;
      r *= 1 - es * k * 0.6; g *= 1 - es * k; b *= 1 - es * k * 0.4;
      blushMask[v] = Math.min(1, ck * (spec.makeup === 'glam' ? 1.6 : 1.25));
    }
    // stubble shading on the jaw
    if (spec.facialHair === 'stubble' || spec.facialHair === 'beard') {
      const jaw = ly < 0.058 && lz > -0.03 && lipT < 0.2 && !(ly > 0.04 && Math.abs(lx) > 0.05);
      if (jaw) { const k = 0.82; r = r * k + browCol.r * (1 - k); g = g * k + browCol.g * (1 - k); b = b * k + browCol.b * (1 - k); }
    }
    const a = 0.5 + 0.5 * headAO[v];
    headCol[v * 3] = r * a; headCol[v * 3 + 1] = g * a; headCol[v * 3 + 2] = b * a;
  }
  const headSkin = skinWeights(hmesh.positions, headP, 0.01, (x, y, z, w) => {
    const lz = (z - o[2]) / hs;
    void x;
    neckBlend(y, w, lz > 0.03);
  });
  const headGeo = geometryFrom(hmesh, headSkin, headCol);
  headGeo.setAttribute('blushMask', new THREE.BufferAttribute(blushMask, 1));
  // procedural blend shapes (deformation fields in head-local space)
  const morphs: THREE.BufferAttribute[] = [];
  const gauss = (dx: number, dy: number, dz: number, s: number) => Math.exp(-(dx * dx + dy * dy + dz * dz) / (s * s));
  const mouthY = 0.0222;
  for (const name of MORPHS) {
    const delta = new Float32Array(hv * 3);
    for (let v = 0; v < hv; v++) {
      const lx = (hmesh.positions[v * 3] - o[0]) / hs, ly = (hmesh.positions[v * 3 + 1] - o[1]) / hs, lz = (hmesh.positions[v * 3 + 2] - o[2]) / hs;
      let dx = 0, dy = 0, dz = 0;
      const front = Math.max(0, Math.min(1, (lz - 0.03) / 0.04));
      const sx = lx >= 0 ? 1 : -1;
      switch (name) {
        case 'jawOpen': {
          const below = Math.max(0, Math.min(1, (mouthY + 0.0005 - ly) / 0.004));
          const notNeck = Math.max(0, Math.min(1, (ly + 0.07) / 0.05));
          const fz = Math.max(0, Math.min(1, (lz + 0.02) / 0.05));
          const w = below * notNeck * fz;
          const ang = 0.2, py = 0.045, pz = -0.01;
          const ry = ly - py, rz = lz - pz;
          const ny = ry * Math.cos(ang) - rz * Math.sin(ang);
          const nz = ry * Math.sin(ang) + rz * Math.cos(ang);
          dy = (ny - ry) * w; dz = (nz - rz) * w * 0.6;
          break;
        }
        case 'smile': {
          const c = gauss(Math.abs(lx) - 0.021, ly - mouthY, lz - 0.095, 0.012) * front;
          const ch = gauss(Math.abs(lx) - 0.038, ly - 0.045, lz - 0.07, 0.018) * front;
          dx = sx * 0.0032 * c; dy = 0.0042 * c + 0.0022 * ch; dz = -0.0022 * c + 0.0014 * ch;
          break;
        }
        case 'frown': {
          const c = gauss(Math.abs(lx) - 0.021, ly - mouthY, lz - 0.095, 0.011) * front;
          dy = -0.0036 * c; dx = sx * 0.0008 * c;
          break;
        }
        case 'pucker': {
          const c = gauss(lx, ly - mouthY, lz - 0.096, 0.016) * front;
          dx = -lx * 0.32 * c; dz = 0.0065 * c; dy = -(ly - mouthY) * 0.15 * c;
          break;
        }
        case 'wide': {
          const c = gauss(Math.abs(lx) - 0.02, ly - mouthY, lz - 0.095, 0.012) * front;
          dx = sx * 0.004 * c; dz = -0.0015 * c;
          break;
        }
        case 'browUp': {
          const c = gauss(Math.abs(lx) - 0.03, ly - 0.106, lz - 0.085, 0.02) * front;
          dy = 0.0035 * c;
          break;
        }
        case 'browDown': {
          const c = gauss(Math.abs(lx) - 0.022, ly - 0.104, lz - 0.085, 0.016) * front;
          dy = -0.0028 * c; dz = 0.001 * c;
          break;
        }
        case 'browInnerUp': {
          const c = gauss(Math.abs(lx) - 0.012, ly - 0.104, lz - 0.088, 0.012) * front;
          dy = 0.0034 * c;
          break;
        }
        case 'cheekRaise': {
          const c = gauss(Math.abs(lx) - 0.038, ly - 0.06, lz - 0.07, 0.016) * front;
          dy = 0.0025 * c; dz = 0.001 * c;
          break;
        }
      }
      delta[v * 3] = dx * hs; delta[v * 3 + 1] = dy * hs; delta[v * 3 + 2] = dz * hs;
    }
    const attr = new THREE.BufferAttribute(delta, 3);
    attr.name = name;
    morphs.push(attr);
  }
  headGeo.morphAttributes.position = morphs;
  headGeo.morphTargetsRelative = true;
  const headMesh = addSkinned(headGeo, skinMat, 'head');
  headMesh.updateMorphTargets();
  const morph = {} as Record<MorphName, number>;
  MORPHS.forEach((m, i) => (morph[m] = i));
  await yieldFrame();

  // ---- eyes, lids, brows (rigid children of the head bone)
  const headBone = bones[headIdx];
  const toHead = (p: Vec3) => new THREE.Vector3(p[0] - o[0], p[1] - o[1], p[2] - o[2]);
  const eyeMat = new THREE.MeshPhysicalMaterial({ map: eyeTexture(spec.eyeColor), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.02 });
  const eyeGeo = new THREE.SphereGeometry(info.eyeRadius, 32, 24);
  disposables.push(eyeMat, eyeGeo);
  const eyes = {} as AvatarInstance['eyes'];
  const lids = {} as AvatarInstance['lids'];
  const brows = {} as AvatarInstance['brows'];
  const lidR = info.eyeRadius * 1.09;
  const restUpper = 0;
  const edgeTheta = { almond: 1.12, round: 1.0, hooded: 1.22 }[spec.eyeShape];
  const lashCol = new THREE.Color(0.06, 0.04, 0.035);
  const fem = spec.presentation === 'feminine' || spec.makeup !== 'none';
  const lidGeometry = (t0: number, t1: number, edgeAt: number) => {
    const g = new THREE.SphereGeometry(lidR, 28, 10, Math.PI / 2 - 1.3, 2.6, t0, t1 - t0);
    const c = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) {
      const y = g.attributes.position.getY(i);
      const th = Math.acos(Math.max(-1, Math.min(1, y / lidR)));
      const e = Math.abs(th - edgeAt) < (fem ? 0.14 : 0.09) ? 1 : 0;
      const k = 0.9;
      c[i * 3] = e ? lashCol.r : skinTone.r * k;
      c[i * 3 + 1] = e ? lashCol.g : skinTone.g * k * 0.97;
      c[i * 3 + 2] = e ? lashCol.b : skinTone.b * k * 0.96;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  const lidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  disposables.push(lidMat);
  for (const side of ['l', 'r'] as Side[]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.copy(toHead(info.eye[side]));
    eye.rotation.y = 0;
    headBone.add(eye);
    eyes[side] = eye;
    const pivot = new THREE.Object3D();
    pivot.position.copy(eye.position);
    headBone.add(pivot);
    const ug = lidGeometry(0, edgeTheta, edgeTheta);
    const upper = new THREE.Mesh(ug, lidMat);
    const lg = lidGeometry(Math.PI / 2 + 0.42, Math.PI / 2 + 1.0, Math.PI / 2 + 0.42);
    const lower = new THREE.Mesh(lg, lidMat);
    disposables.push(ug, lg);
    const uPivot = new THREE.Object3D();
    uPivot.add(upper);
    pivot.add(uPivot);
    const lPivot = new THREE.Object3D();
    lPivot.add(lower);
    pivot.add(lPivot);
    if (fem) {
      // lash ribbon along the upper lid edge
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) {
        const phi = Math.PI / 2 - 1.05 + (2.1 * i) / 12;
        const th = edgeTheta;
        pts.push(new THREE.Vector3(-lidR * Math.cos(phi) * Math.sin(th), lidR * Math.cos(th), lidR * Math.sin(phi) * Math.sin(th)));
      }
      const pos: number[] = [];
      const ind: number[] = [];
      pts.forEach((p, i) => {
        const out = p.clone().normalize();
        const lift = 0.0028 * (0.6 + 0.4 * Math.sin((i / 12) * Math.PI)) * (side === 'l' ? 1 + i / 24 : 1.5 - i / 24);
        pos.push(p.x, p.y, p.z, p.x + out.x * 0.0012, p.y + lift, p.z + out.z * 0.0022);
        if (i < pts.length - 1) ind.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      });
      const lg2 = new THREE.BufferGeometry();
      lg2.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      lg2.setIndex(ind);
      lg2.computeVertexNormals();
      const lashMat = new THREE.MeshStandardMaterial({ color: lashCol, roughness: 0.7, side: THREE.DoubleSide });
      upper.add(new THREE.Mesh(lg2, lashMat));
      disposables.push(lg2, lashMat);
    }
    lids[side] = { upper: uPivot, lower: lPivot, restUpper };

    // eyebrow ribbon conforming to the brow surface
    const sx = side === 'l' ? 1 : -1;
    const browPts: THREE.Vector3[] = [];
    const browNormals: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const lx = sx * (0.011 + t * 0.043);
      const arch = spec.presentation === 'feminine' ? 0.0075 : 0.004;
      const ly = 0.104 + Math.sin(Math.min(1, t * 1.35) * Math.PI) * arch - t * 0.004;
      const wx = o[0] + lx * hs, wy = o[1] + ly * hs;
      // march along -Z from the front to find the skin surface
      let z = o[2] + 0.16 * hs;
      for (let k = 0; k < 80; k++) {
        const d = headSdf(wx, wy, z);
        if (d < 0.0002) break;
        z -= Math.max(d, 0.0004);
      }
      const e = 0.0006;
      const n = new THREE.Vector3(
        headSdf(wx + e, wy, z) - headSdf(wx - e, wy, z),
        headSdf(wx, wy + e, z) - headSdf(wx, wy - e, z),
        headSdf(wx, wy, z + e) - headSdf(wx, wy, z - e)
      ).normalize();
      browPts.push(new THREE.Vector3(wx - o[0], wy - o[1], z - o[2]).addScaledVector(n, 0.0007));
      browNormals.push(n);
    }
    const bpos: number[] = [];
    const bind: number[] = [];
    browPts.forEach((p, i) => {
      const t = i / 10;
      const w = (spec.presentation === 'feminine' ? 0.0032 : 0.0046) * (1 - t * 0.55);
      bpos.push(p.x, p.y + w * 0.5, p.z, p.x, p.y - w * 0.5, p.z + 0.0003);
      if (i < browPts.length - 1) {
        const a = i * 2;
        if (side === 'l') bind.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        else bind.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    });
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bpos, 3));
    bg.setIndex(bind);
    bg.computeVertexNormals();
    const bm = new THREE.MeshStandardMaterial({ color: browCol, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 });
    const brow = new THREE.Object3D();
    brow.add(new THREE.Mesh(bg, bm));
    headBone.add(brow);
    brows[side] = brow;
    disposables.push(bg, bm);
  }
  await yieldFrame();

  // ---- hair
  const hm = hairModel(spec, rig, info);
  if (hm) {
    const hsdf = compileSdf(hm, cells.hair * 3);
    const hairMesh = polygonize(hsdf, cells.hair);
    const ao = ambientOcclusion(hairMesh, hsdf, 0.012);
    const hc = col(spec.hairColor);
    const c = new Float32Array(hairMesh.vertexCount * 3);
    for (let v = 0; v < hairMesh.vertexCount; v++) {
      const a = 0.45 + 0.55 * ao[v];
      c[v * 3] = hc.r * a; c[v * 3 + 1] = hc.g * a; c[v * 3 + 2] = hc.b * a;
    }
    const hb = rig.index.hair_back;
    const skin = skinWeights(hairMesh.positions, hm.prims, 0.02, (_x, y, _z, w) => {
      // everything above the nape follows the skull; lower strands swing
      const ly = (y - o[1]) / hs;
      const f = Math.max(0, Math.min(1, (0.03 - ly) / 0.14));
      const tot = [...w.values()].reduce((s, x) => s + x, 0);
      w.clear();
      w.set(headIdx, tot * (1 - f));
      if (f > 0) w.set(hb, tot * f);
    });
    const uv = cylindricalUV(hairMesh, o[0], o[2], 6, 9);
    const { map, normalMap } = hairStrands();
    const hairMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.48,
      sheen: 0.8,
      sheenRoughness: 0.32,
      sheenColor: hc.clone().lerp(new THREE.Color(1, 0.95, 0.85), 0.45),
      anisotropy: 0.6,
      anisotropyRotation: Math.PI / 2,
    });
    addSkinned(geometryFrom(hairMesh, skin, c, uv), hairMat, 'hair');
  }
  await yieldFrame();

  // ---- clothing
  const cloth = (mesh: PolyMesh, sdf: CompiledSdf, prims: Prim[], color: string, material: THREE.Material, name: string, colorFn?: (y: number) => THREE.Color | null) => {
    const ao = ambientOcclusion(mesh, sdf, 0.015);
    const c = new Float32Array(mesh.vertexCount * 3);
    const base = col(color);
    for (let v = 0; v < mesh.vertexCount; v++) {
      const special = colorFn ? colorFn(mesh.positions[v * 3 + 1]) : null;
      const cc = special || base;
      const a = 0.5 + 0.5 * ao[v];
      c[v * 3] = cc.r * a; c[v * 3 + 1] = cc.g * a; c[v * 3 + 2] = cc.b * a;
    }
    const uv = cylindricalUV(mesh, 0, 0, 10, 14);
    const skin = skinWeights(mesh.positions, prims, 0.013, (_x, y, _z, w) => neckBlend(y, w, false));
    addSkinned(geometryFrom(mesh, skin, c, uv), material, name);
  };
  const weave = fabricWeave();
  const topMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.88,
    sheen: spec.top === 'sweater' ? 0.9 : 0.4,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(1, 1, 1),
    normalMap: spec.top === 'sweater' ? knit().normalMap : weave.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  const topPrims = body; // weights follow the underlying body
  cloth(polygonize(top, cells.cloth), top, topPrims, spec.topColor, topMat, 'top');
  await yieldFrame();
  if (bottom) {
    const pantsMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.9,
      sheen: 0.3,
      sheenColor: new THREE.Color(0.8, 0.85, 1),
      normalMap: weave.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
    });
    cloth(polygonize(bottom, cells.cloth), bottom, body, spec.bottomColor, pantsMat, 'bottom');
  }
  const shoeMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: spec.shoes === 'boots' ? 0.5 : 0.7, clearcoat: spec.shoes === 'boots' ? 0.4 : 0 });
  const soleCol = spec.shoes === 'sneakers' ? col('#F4F1EA') : col('#2A211C');
  shoes.forEach((s, i) => {
    const m = polygonize(s, cells.cloth * 0.75);
    cloth(m, s, body, spec.shoesColor, shoeMat, `shoe_${i ? 'r' : 'l'}`, (y) => (y < 0.026 ? soleCol : null));
  });
  const bm2 = beardModel(spec, rig, headP, info);
  if (bm2) {
    const bs = compileSdf(bm2, cells.hair * 2);
    const bmesh = polygonize(bs, cells.head * 1.2);
    const hairMat2 = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    const c = new Float32Array(bmesh.vertexCount * 3);
    for (let v = 0; v < bmesh.vertexCount; v++) { c[v * 3] = browCol.r; c[v * 3 + 1] = browCol.g; c[v * 3 + 2] = browCol.b; }
    addSkinned(geometryFrom(bmesh, rigidWeights(bmesh.vertexCount, headIdx), c), hairMat2, 'beard');
  }

  // ---- accessories (rigid, attached to bones)
  attachAccessories(spec, info, bones, rig, disposables);

  const instance: AvatarInstance = {
    group,
    spec,
    rig,
    bones,
    bone: (name) => bones[rig.index[name]],
    skeleton,
    meshes,
    headMesh,
    morph,
    eyes,
    lids,
    brows,
    blush,
    headInfo: info,
    stats: { vertices, triangles, buildMs: Date.now() - t0 },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
      skeleton.dispose();
    },
  };
  return instance;
}

function attachAccessories(spec: AvatarSpec, info: HeadInfo, bones: THREE.Bone[], rig: RigDef, disposables: { dispose: () => void }[]) {
  const head = bones[rig.index.head];
  const o = info.origin, hs = info.scale;
  const L = (x: number, y: number, z: number) => new THREE.Vector3(x * hs, y * hs, z * hs);
  const metal = new THREE.MeshPhysicalMaterial({ color: '#E8C77A', metalness: 1, roughness: 0.25 });
  disposables.push(metal);
  void o;
  if (spec.glasses !== 'none') {
    const frameMat = new THREE.MeshPhysicalMaterial({ color: spec.glasses === 'sunglasses' ? '#111111' : '#3A2A22', roughness: 0.3, clearcoat: 0.8 });
    const g = new THREE.Group();
    for (const sx of [1, -1]) {
      const ring = new THREE.Mesh(
        spec.glasses === 'square' ? new THREE.TorusGeometry(0.0165, 0.0016, 6, 4) : new THREE.TorusGeometry(0.016, 0.0014, 8, 28),
        frameMat
      );
      if (spec.glasses === 'square') ring.rotation.z = Math.PI / 4;
      ring.scale.set(1.15, spec.glasses === 'square' ? 0.82 : 0.9, 1);
      ring.position.copy(L(sx * 0.032, 0.083, 0.104));
      g.add(ring);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 0.1, 6), frameMat);
      arm.rotation.x = Math.PI / 2;
      arm.position.copy(L(sx * 0.07, 0.086, 0.052));
      arm.rotation.y = sx * 0.12;
      g.add(arm);
      if (spec.glasses === 'sunglasses' || true) {
        const lens = new THREE.Mesh(
          new THREE.CircleGeometry(0.0155, 24),
          new THREE.MeshPhysicalMaterial({
            color: spec.glasses === 'sunglasses' ? '#1a1a1a' : '#ffffff',
            transparent: true,
            opacity: spec.glasses === 'sunglasses' ? 0.82 : 0.12,
            roughness: 0.05,
            metalness: 0.1,
          })
        );
        lens.scale.copy(ring.scale);
        lens.position.copy(ring.position);
        g.add(lens);
      }
    }
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.007, 0.0012, 6, 12, Math.PI), frameMat);
    bridge.position.copy(L(0, 0.086, 0.106));
    g.add(bridge);
    head.add(g);
    disposables.push(frameMat);
  }
  if (spec.jewelry === 'earrings' || spec.jewelry === 'both' || spec.accessory === 'earrings') {
    for (const sx of [1, -1]) {
      const e = new THREE.Mesh(new THREE.TorusGeometry(0.006, 0.0011, 8, 20), metal);
      e.position.copy(L(sx * 0.081, 0.032, -0.002));
      e.rotation.y = Math.PI / 2;
      head.add(e);
    }
  }
  if (spec.jewelry === 'necklace' || spec.jewelry === 'both') {
    const chest = bones[rig.index.spine_03];
    const neckY = rig.rest[rig.index.neck_01][1] - rig.rest[rig.index.spine_03][1];
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.0012, 6, 48), metal);
    chain.rotation.x = Math.PI / 2 - 0.35;
    chain.position.set(0, neckY - 0.03, 0.0);
    chain.scale.set(1, 1.18, 1);
    const pendant = new THREE.Mesh(new THREE.SphereGeometry(0.005, 12, 10), new THREE.MeshPhysicalMaterial({ color: '#F25C8A', roughness: 0.1, clearcoat: 1 }));
    pendant.position.set(0, neckY - 0.085, 0.072);
    chest.add(chain, pendant);
  }
  if (spec.accessory === 'flower') {
    const f = new THREE.Group();
    const petal = new THREE.MeshPhysicalMaterial({ color: '#FF7AA8', roughness: 0.5, sheen: 0.6, side: THREE.DoubleSide });
    for (let i = 0; i < 6; i++) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), petal);
      p.scale.set(1, 0.45, 0.6);
      const a = (i / 6) * Math.PI * 2;
      p.position.set(Math.cos(a) * 0.011, Math.sin(a) * 0.011, 0);
      p.rotation.z = a;
      f.add(p);
    }
    const c = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), new THREE.MeshStandardMaterial({ color: '#FFD45C' }));
    f.add(c);
    f.position.copy(L(0.07, 0.16, 0.04));
    f.rotation.y = 1.1;
    head.add(f);
    disposables.push(petal);
  }
  if (spec.accessory === 'beanie' || spec.accessory === 'hat' || spec.accessory === 'crown') {
    const mat = new THREE.MeshPhysicalMaterial({
      color: spec.accessory === 'crown' ? '#E8C77A' : '#C44D58',
      roughness: spec.accessory === 'crown' ? 0.25 : 0.9,
      metalness: spec.accessory === 'crown' ? 1 : 0,
      sheen: spec.accessory === 'beanie' ? 1 : 0,
    });
    let m: THREE.Object3D;
    if (spec.accessory === 'beanie') {
      m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), mat);
      m.position.copy(L(0, 0.112, -0.012));
      m.scale.set(0.95, 1.05, 1.08);
    } else if (spec.accessory === 'hat') {
      const hat = new THREE.Group();
      hat.add(new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.08, 32), mat));
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.006, 40), mat);
      brim.position.y = -0.038;
      hat.add(brim);
      hat.position.copy(L(0, 0.2, -0.01));
      m = hat;
    } else {
      m = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.04, 10, 1, true), mat);
      m.position.copy(L(0, 0.205, -0.01));
    }
    head.add(m);
    disposables.push(mat);
  }
}

/** Builds a quick summary used by tests/benchmarks. */
export function describeSpec(config: AvatarConfig) {
  const spec = resolveSpec(config);
  const rig = buildRig(spec);
  return { spec, rig };
}

export type { SdfModel };
