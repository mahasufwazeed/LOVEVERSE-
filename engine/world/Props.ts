import * as THREE from 'three';
import { mugMesh } from './Apartment';

// Hand-held props for interactions. Original procedural models.

const std = (c: string, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness: r, metalness: m });

function bouquet() {
  const g = new THREE.Group();
  const paper = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 18, 1, true), new THREE.MeshStandardMaterial({ color: '#f4e1d2', roughness: 0.9, side: THREE.DoubleSide }));
  paper.rotation.x = Math.PI;
  paper.position.y = 0.06;
  g.add(paper);
  const ribbon = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 6, 18), std('#d94b6a', 0.4));
  ribbon.rotation.x = Math.PI / 2;
  ribbon.position.y = 0.0;
  g.add(ribbon);
  const cols = ['#e84a6f', '#f7a1b5', '#ffffff', '#e84a6f', '#ffd1dc', '#c2185b', '#f7a1b5'];
  cols.forEach((c, i) => {
    const a = (i / cols.length) * Math.PI * 2;
    const r = i === 0 ? 0 : 0.045;
    const rose = new THREE.Mesh(new THREE.IcosahedronGeometry(0.032, 1), new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.55, sheen: 0.8, sheenColor: new THREE.Color('#ffffff') }));
    rose.position.set(Math.cos(a) * r, 0.2 + (i === 0 ? 0.02 : 0), Math.sin(a) * r);
    rose.scale.set(1, 0.8, 1);
    g.add(rose);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), std('#4f7d45', 0.6));
    leaf.scale.set(0.6, 0.2, 1.6);
    leaf.position.set(Math.cos(a + 0.4) * 0.06, 0.17, Math.sin(a + 0.4) * 0.06);
    leaf.rotation.y = -a;
    g.add(leaf);
  });
  return g;
}

function gift(color: string, ribbonColor: string) {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.16), std(color, 0.45));
  box.position.y = 0.04;
  g.add(box);
  for (const r of [0, Math.PI / 2]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.145, 0.025), std(ribbonColor, 0.3, 0.2));
    band.rotation.y = r;
    band.position.y = 0.04;
    g.add(band);
  }
  for (const s of [-1, 1]) {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.008, 6, 14), std(ribbonColor, 0.3, 0.2));
    bow.position.set(s * 0.022, 0.125, 0);
    bow.rotation.set(0, Math.PI / 2, s * 0.6);
    g.add(bow);
  }
  return g;
}

function book() {
  const g = new THREE.Group();
  const cover = std('#7c3f4b', 0.7);
  for (const s of [-1, 1]) {
    const half = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.004, 0.17), cover);
    half.position.set(s * 0.056, 0, 0);
    half.rotation.z = s * 0.18;
    g.add(half);
    const pages = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, 0.16), std('#f5efe2', 0.9));
    pages.position.set(s * 0.054, 0.008, 0);
    pages.rotation.z = s * 0.18;
    g.add(pages);
  }
  g.rotation.x = -0.9;
  return g;
}

function phone() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.15, 0.008), std('#e8d9cf', 0.3, 0.4));
  g.add(body);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.064, 0.14), new THREE.MeshBasicMaterial({ color: '#9ec4ff' }));
  screen.position.z = -0.0045;
  screen.rotation.y = Math.PI;
  g.add(screen);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.003, 12), std('#111', 0.2, 0.6));
  lens.rotation.x = Math.PI / 2;
  lens.position.set(-0.02, 0.055, 0.005);
  g.add(lens);
  return g;
}

function wateringCan() {
  const g = new THREE.Group();
  const m = std('#7fa7a0', 0.35, 0.5);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 20), m);
  body.position.set(0, -0.06, 0.04);
  g.add(body);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, 0.2, 8), m);
  spout.rotation.x = Math.PI / 3;
  spout.position.set(0, -0.02, 0.17);
  g.add(spout);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.009, 8, 16, Math.PI), m);
  handle.position.set(0, 0.01, 0.0);
  handle.rotation.y = Math.PI / 2;
  g.add(handle);
  return g;
}

function utensil(kind: 'fork' | 'spoon') {
  const g = new THREE.Group();
  const m = std('#d6d9dc', 0.2, 0.95);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.13, 0.004), m);
  g.add(handle);
  const head = new THREE.Mesh(kind === 'spoon' ? new THREE.SphereGeometry(0.018, 10, 8) : new THREE.BoxGeometry(0.022, 0.04, 0.003), m);
  head.scale.set(1, kind === 'spoon' ? 1.4 : 1, kind === 'spoon' ? 0.35 : 1);
  head.position.y = 0.08;
  g.add(head);
  return g;
}

const FACTORY: Record<string, () => THREE.Object3D> = {
  bouquet,
  gift_a: () => gift('#e9b7a4', '#c2185b'),
  gift_b: () => gift('#9fb7c4', '#f4d6a0'),
  mug: () => mugMesh('#f2c6b4'),
  book,
  phone,
  watering_can: wateringCan,
  fork: () => utensil('fork'),
  spoon: () => utensil('spoon'),
};

export function makeProp(id: string): THREE.Object3D | null {
  const f = FACTORY[id];
  if (!f) return null;
  const o = f();
  o.name = `prop_${id}`;
  o.traverse((x) => ((x as THREE.Mesh).castShadow = true));
  return o;
}

/** A birthday cake that appears on the dining table during cut_cake. */
export function makeCake() {
  const g = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.015, 32), std('#fbf8f3', 0.2));
  g.add(plate);
  const tier = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 32), std('#fbe3ea', 0.6));
  tier.position.y = 0.058;
  g.add(tier);
  const icing = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.012, 8, 32), std('#ffffff', 0.5));
  icing.rotation.x = Math.PI / 2;
  icing.position.y = 0.106;
  g.add(icing);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const berry = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), std('#c62845', 0.35));
    berry.position.set(Math.cos(a) * 0.085, 0.118, Math.sin(a) * 0.085);
    g.add(berry);
  }
  for (const s of [-1, 1]) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.06, 8), std('#9fc5e8', 0.5));
    c.position.set(s * 0.03, 0.14, 0);
    g.add(c);
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd27a' }));
    flame.scale.set(0.7, 1.7, 0.7);
    flame.position.set(s * 0.03, 0.18, 0);
    flame.name = 'flame';
    g.add(flame);
  }
  g.traverse((x) => ((x as THREE.Mesh).castShadow = true));
  return g;
}
