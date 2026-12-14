import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FURNITURE, ROOM, Footprint } from '../shared/layout';
import { woodFloor, plaster, fabricWeave, velvet, rug, marble, cityView, makeTexture, knit } from '../core/textures';
import { seededRandom, tileFbm2 } from '../core/noise';

// The couple's apartment, built entirely from original procedural geometry and
// generated textures (no third-party assets). Furniture placement comes from
// engine/shared/layout.ts so collisions, the server and the visuals agree.

export type Quality = 'high' | 'medium' | 'low';

export interface WorldState {
  preset: string;
  auto_time?: boolean;
  bedside_lamps?: boolean;
  floor_lamp?: boolean;
  ceiling?: boolean;
  fairy_lights?: boolean;
  curtains?: 'open' | 'closed';
  tv?: boolean;
  fireplace?: boolean;
  candles?: boolean;
  music?: boolean;
  stove?: boolean;
  door?: boolean;
}

interface Preset {
  sun: string;
  sunI: number;
  elev: number; // degrees
  az: number; // degrees from the window normal
  skyTop: string;
  skyBottom: string;
  hemi: number;
  night: boolean;
  exposure: number;
  weather?: 'rain' | 'snow';
  fog: number;
}

export const PRESETS: Record<string, Preset> = {
  morning: { sun: '#ffe2c2', sunI: 3.2, elev: 24, az: -35, skyTop: '#9cc6ee', skyBottom: '#fbe0c4', hemi: 0.55, night: false, exposure: 1.0, fog: 0 },
  afternoon: { sun: '#fff5e8', sunI: 3.6, elev: 52, az: 20, skyTop: '#6fa9e6', skyBottom: '#d8e9f8', hemi: 0.7, night: false, exposure: 0.95, fog: 0 },
  golden: { sun: '#ffbf75', sunI: 3.4, elev: 13, az: 30, skyTop: '#f2a965', skyBottom: '#fde3b4', hemi: 0.5, night: false, exposure: 1.0, fog: 0 },
  sunset: { sun: '#ff8456', sunI: 2.4, elev: 5, az: 40, skyTop: '#4e3f86', skyBottom: '#ff9466', hemi: 0.35, night: false, exposure: 1.1, fog: 0 },
  night: { sun: '#8ea7ff', sunI: 0.35, elev: 40, az: -20, skyTop: '#060a22', skyBottom: '#1b2150', hemi: 0.12, night: true, exposure: 1.25, fog: 0 },
  rain: { sun: '#c8d2de', sunI: 0.9, elev: 40, az: 0, skyTop: '#5f6b79', skyBottom: '#9aa5b1', hemi: 0.45, night: false, exposure: 1.1, weather: 'rain', fog: 0.02 },
  candle: { sun: '#8ea7ff', sunI: 0.18, elev: 40, az: -20, skyTop: '#04061a', skyBottom: '#141838', hemi: 0.05, night: true, exposure: 1.35, fog: 0 },
  winter: { sun: '#e0ebff', sunI: 2.0, elev: 18, az: -10, skyTop: '#b9cbe2', skyBottom: '#eef3fa', hemi: 0.65, night: false, exposure: 1.0, weather: 'snow', fog: 0 },
};

const WIN = { x0: -2.0, x1: 0.5, y0: 0.55, y1: 2.45 }; // back wall (z = minZ) window opening
const C = (hex: string) => new THREE.Color(hex);

function std(color: string, rough = 0.7, metal = 0, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color: C(color), roughness: rough, metalness: metal, ...extra });
}
function fabric(color: string, kind: 'weave' | 'velvet' | 'knit' = 'weave', repeat = 3) {
  const t = kind === 'weave' ? fabricWeave() : kind === 'velvet' ? velvet() : knit();
  const normalMap = t.normalMap.clone();
  normalMap.repeat.set(repeat, repeat);
  normalMap.needsUpdate = true;
  const mat = new THREE.MeshPhysicalMaterial({
    color: C(color),
    roughness: kind === 'velvet' ? 0.75 : 0.88,
    sheen: kind === 'velvet' ? 1 : 0.6,
    sheenRoughness: kind === 'velvet' ? 0.35 : 0.6,
    sheenColor: C(color).lerp(C('#ffffff'), 0.4),
    normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
  });
  if ('map' in t && t.map) {
    const map = (t.map as THREE.Texture).clone();
    map.repeat.set(repeat, repeat);
    map.needsUpdate = true;
    mat.map = map;
  }
  return mat;
}

function oak(tint = '#a8774f', repeat = 1) {
  const w = woodFloor();
  const map = w.map.clone();
  map.repeat.set(repeat * 0.5, repeat * 0.25);
  map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ color: C(tint).lerp(C('#ffffff'), 0.35), map, roughness: 0.55 });
}

export class Apartment {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly anchors = {
    tv: new THREE.Vector3(-4.4, 1.55, -0.1),
    window: new THREE.Vector3(-0.75, 1.5, ROOM.minZ),
    table: new THREE.Vector3(-0.15, 0.8, 1.75),
    counter: new THREE.Vector3(-3.1, 0.95, 2.9),
    plant: new THREE.Vector3(-4.05, 0.9, -3.05),
    plantBed: new THREE.Vector3(4.1, 0.7, 1.0),
    fire: new THREE.Vector3(-4.15, 0.35, -0.1),
  };
  /** Meshes the camera may fade when they block the view (walls, tall furniture). */
  readonly occluders: THREE.Object3D[] = [];
  /** Objects that can be tapped, tagged with userData.furnitureId. */
  readonly pickables: THREE.Object3D[] = [];
  state: WorldState = { preset: 'golden' };

  private quality: Quality;
  private skyMat: THREE.ShaderMaterial;
  private cityMat: THREE.MeshBasicMaterial;
  private cityDay: THREE.Texture;
  private cityNight: THREE.Texture;
  private lamps: Record<string, { light: THREE.PointLight; glow: THREE.MeshStandardMaterial; base: number; on: number }> = {};
  private fire: { light: THREE.PointLight; flames: THREE.Mesh[]; on: number; embers: THREE.MeshStandardMaterial };
  private tvScreen: THREE.MeshStandardMaterial;
  private tvLight: THREE.PointLight;
  private tvOn = 0;
  private candles: { flames: THREE.Mesh[]; light: THREE.PointLight; on: number };
  private fairy: { mesh: THREE.InstancedMesh; mat: THREE.MeshBasicMaterial; lights: THREE.PointLight[]; on: number };
  private curtains: { l: THREE.Mesh; r: THREE.Mesh; open: number };
  private stove: { mat: THREE.MeshStandardMaterial; on: number };
  private door: { pivot: THREE.Group; open: number };
  private weather: { rain: THREE.LineSegments; snow: THREE.Points; rainPos: Float32Array; snowPos: Float32Array };
  private dust: THREE.Points;
  private sunTarget = new THREE.Object3D();
  private cur: Preset;
  private sunCol = new THREE.Color();
  private t = 0;

  constructor(quality: Quality = 'high') {
    this.quality = quality;
    this.group.name = 'apartment';
    this.cur = { ...PRESETS.golden };

    // ---------------------------------------------------------------- lights
    this.hemi = new THREE.HemisphereLight(0xdfe8ff, 0x7a5a44, 0.5);
    this.group.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const sm = quality === 'high' ? 2048 : quality === 'medium' ? 1536 : 1024;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera;
    sc.left = -6; sc.right = 6; sc.top = 6; sc.bottom = -6; sc.near = 0.5; sc.far = 30;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 4;
    this.sun.target = this.sunTarget;
    this.sunTarget.position.set(-0.6, 0, -0.6);
    this.group.add(this.sun, this.sunTarget);

    // ---------------------------------------------------------------- outdoors
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { top: { value: C('#9cc6ee') }, bottom: { value: C('#fbe0c4') }, sunDir: { value: new THREE.Vector3(0, 0.3, -1) }, sunCol: { value: C('#ffd8a8') }, night: { value: 0 } },
      vertexShader: `varying vec3 vP; void main(){ vP = (modelMatrix*vec4(position,1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vP,1.); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunCol; uniform float night; varying vec3 vP;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
        void main(){ vec3 d = normalize(vP - vec3(-0.75,1.4,-3.5)); float t = clamp(d.y*1.6+0.25,0.,1.);
          vec3 c = mix(bottom, top, t);
          float s = max(dot(d, normalize(sunDir)), 0.); c += sunCol * (pow(s, 400.)*4. + pow(s, 12.)*0.35) * (1.-night*0.85);
          vec2 g = floor(d.xy*380.); float star = step(0.9975, h(g)) * night * smoothstep(0.05,0.4,d.y); c += vec3(star);
          gl_FragColor = vec4(c,1.); }`,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 16), this.skyMat);
    sky.position.set(-0.75, 0, -3.5);
    this.group.add(sky);
    this.cityDay = cityView(false);
    this.cityNight = cityView(true);
    this.cityMat = new THREE.MeshBasicMaterial({ map: this.cityDay, transparent: true, depthWrite: false, fog: false });
    const city = new THREE.Mesh(new THREE.PlaneGeometry(36, 12), this.cityMat);
    city.position.set(-0.75, 1.0, -22);
    this.group.add(city);
    // balcony rail outside the window
    const rail = std('#2d2a2a', 0.4, 0.8);
    const railY = 1.0;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 3.2, 8), rail);
    top.rotation.z = Math.PI / 2;
    top.position.set(-0.75, railY, -4.4);
    this.group.add(top);
    for (let x = -2.3; x <= 0.8; x += 0.12) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, railY, 6), rail);
      bar.position.set(x, railY / 2, -4.4);
      this.group.add(bar);
    }
    const balcony = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.08, 1.0), std('#9a948c', 0.9));
    balcony.position.set(-0.75, -0.04, -4.0);
    balcony.receiveShadow = true;
    this.group.add(balcony);

    this.buildShell();
    this.buildFurniture();
    this.lamps.ceiling = this.makeLamp('ceiling', new THREE.Vector3(-1.2, 2.35, 0.2), 9, '#ffe2bc', 6);
    this.fire = this.buildFire();
    const tv = this.buildTv();
    this.tvScreen = tv.screen;
    this.tvLight = tv.light;
    this.candles = this.buildCandles();
    this.fairy = this.buildFairyLights();
    this.curtains = this.buildCurtains();
    this.stove = { mat: this.stoveMat!, on: 0 };
    this.door = this.buildDoor();
    this.weather = this.buildWeather();
    this.dust = this.buildDust();

    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !(o as any).userData.noShadow) {
        o.receiveShadow = true;
      }
    });
  }

  // =================================================================== shell
  private buildShell() {
    const g = this.group;
    const W = ROOM.maxX - ROOM.minX, D = ROOM.maxZ - ROOM.minZ, H = ROOM.height;
    const wood = woodFloor();
    const fm = new THREE.MeshStandardMaterial({ map: wood.map.clone(), roughnessMap: wood.roughnessMap.clone(), normalMap: wood.normalMap.clone(), normalScale: new THREE.Vector2(0.5, 0.5), roughness: 1 });
    for (const t of [fm.map!, fm.roughnessMap!, fm.normalMap!]) { t.repeat.set(W / 2.4, D / 2.4); t.needsUpdate = true; }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), fm);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((ROOM.minX + ROOM.maxX) / 2, 0, (ROOM.minZ + ROOM.maxZ) / 2);
    floor.name = 'floor';
    g.add(floor);

    const pl = plaster();
    const wallMat = (tint: string) => {
      const m = new THREE.MeshStandardMaterial({ color: C(tint), map: pl.map.clone(), normalMap: pl.normalMap.clone(), roughness: 0.92, normalScale: new THREE.Vector2(0.35, 0.35) });
      m.map!.repeat.set(3, 1); m.map!.needsUpdate = true;
      m.normalMap!.repeat.set(3, 1); m.normalMap!.needsUpdate = true;
      return m;
    };
    const living = wallMat('#efe2d4');
    const accent = wallMat('#c9a7a0'); // dusty rose feature wall behind the bed
    const ceilingMat = std('#f6f1ea', 0.95);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilingMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(floor.position.x, H, floor.position.z);
    g.add(ceil);
    // wooden ceiling beams
    const beamMat = oak('#7b5236', 2);
    for (const x of [-3.2, -1.0, 1.2, 3.4]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, D), beamMat);
      beam.position.set(x, H - 0.07, 0);
      beam.castShadow = true;
      g.add(beam);
    }

    const T = 0.2; // wall thickness
    const wall = (w: number, h: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, T), mat);
      m.position.set(x, y, z);
      m.rotation.y = ry;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
      this.occluders.push(m);
      return m;
    };
    const zb = ROOM.minZ - T / 2;
    // back wall with the big window
    wall(WIN.x0 - ROOM.minX + T, H, living, (ROOM.minX - T + WIN.x0) / 2, H / 2, zb);
    wall(ROOM.maxX + T - WIN.x1, H, living, (WIN.x1 + ROOM.maxX + T) / 2, H / 2, zb);
    wall(WIN.x1 - WIN.x0, WIN.y0, living, (WIN.x0 + WIN.x1) / 2, WIN.y0 / 2, zb);
    wall(WIN.x1 - WIN.x0, H - WIN.y1, living, (WIN.x0 + WIN.x1) / 2, (WIN.y1 + H) / 2, zb);
    // front wall with the entry door opening (x 0.25 ± 0.5)
    const zf = ROOM.maxZ + T / 2;
    wall(-0.25 - ROOM.minX + T, H, living, (ROOM.minX - T - 0.25) / 2, H / 2, zf);
    wall(ROOM.maxX + T - 0.75, H, living, (0.75 + ROOM.maxX + T) / 2, H / 2, zf);
    wall(1.0, H - 2.1, living, 0.25, (2.1 + H) / 2, zf);
    // side walls
    wall(D + 2 * T, H, living, ROOM.minX - T / 2, H / 2, 0, Math.PI / 2);
    wall(D + 2 * T, H, accent, ROOM.maxX + T / 2, H / 2, 0, Math.PI / 2);
    // dark hallway behind the door
    const hall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.3, 1.2), std('#3a302b', 1, 0, { side: THREE.BackSide }));
    hall.position.set(0.25, 1.15, ROOM.maxZ + 0.75);
    g.add(hall);

    // skirting boards + crown moulding
    const trim = std('#fbf7f0', 0.5);
    const skirt = (len: number, x: number, z: number, ry: number) => {
      const s = new THREE.Mesh(new THREE.BoxGeometry(len, 0.1, 0.02), trim);
      s.position.set(x, 0.05, z);
      s.rotation.y = ry;
      g.add(s);
      const cr = new THREE.Mesh(new THREE.BoxGeometry(len, 0.07, 0.05), trim);
      cr.position.set(x, H - 0.035, z);
      cr.rotation.y = ry;
      g.add(cr);
    };
    skirt(W, 0, ROOM.minZ + 0.01, 0);
    skirt(W, 0, ROOM.maxZ - 0.01, 0);
    skirt(D, ROOM.minX + 0.01, 0, Math.PI / 2);
    skirt(D, ROOM.maxX - 0.01, 0, Math.PI / 2);

    // window frame, mullions, sill, glass
    const frameMat = std('#f4efe8', 0.45);
    const fx = (WIN.x0 + WIN.x1) / 2, fw = WIN.x1 - WIN.x0, fh = WIN.y1 - WIN.y0, fy = (WIN.y0 + WIN.y1) / 2;
    const bar = (w: number, h: number, x: number, y: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), frameMat);
      m.position.set(x, y, ROOM.minZ - 0.06);
      m.castShadow = true;
      g.add(m);
    };
    bar(fw + 0.1, 0.06, fx, WIN.y1);
    bar(fw + 0.1, 0.06, fx, WIN.y0);
    bar(0.06, fh, WIN.x0, fy);
    bar(0.06, fh, WIN.x1, fy);
    bar(0.05, fh, fx - fw / 6, fy);
    bar(0.05, fh, fx + fw / 6, fy);
    bar(fw, 0.04, fx, WIN.y0 + fh * 0.72);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.3, 0.04, 0.32), marbleMat());
    sill.position.set(fx, WIN.y0 - 0.02, ROOM.minZ + 0.06);
    sill.castShadow = true;
    g.add(sill);
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(fw, fh),
      new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0, transmission: 0, transparent: true, opacity: 0.08, envMapIntensity: 1.5, depthWrite: false })
    );
    glass.position.set(fx, fy, ROOM.minZ - 0.05);
    glass.userData.noShadow = true;
    g.add(glass);
    // curtain rod
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, fw + 1.2, 12), std('#b08a4a', 0.3, 0.9));
    rod.rotation.z = Math.PI / 2;
    rod.position.set(fx, WIN.y1 + 0.18, ROOM.minZ + 0.12);
    g.add(rod);

    // rugs
    const lr = rug('#c98b7f', '#5c3b45', '#f0d3a6');
    const livingRug = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.2), new THREE.MeshStandardMaterial({ map: lr.map, normalMap: lr.normalMap, roughness: 1 }));
    livingRug.rotation.x = -Math.PI / 2;
    livingRug.position.set(-2.55, 0.006, -0.1);
    g.add(livingRug);
    const br = rug('#e9dccb', '#8f6f63', '#c9a7a0');
    const bedRug = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.8), new THREE.MeshStandardMaterial({ map: br.map, normalMap: br.normalMap, roughness: 1 }));
    bedRug.rotation.x = -Math.PI / 2;
    bedRug.position.set(2.7, 0.006, -1.35);
    g.add(bedRug);

    // wall art: original generated abstract paintings
    this.addArt(new THREE.Vector3(-0.2, 1.65, ROOM.maxZ - 0.03), Math.PI, 0.9, 0.65, 1);
    this.addArt(new THREE.Vector3(ROOM.maxX - 0.03, 1.75, -1.35), -Math.PI / 2, 1.3, 0.55, 2);
    this.addArt(new THREE.Vector3(2.6, 1.55, ROOM.maxZ - 0.03), Math.PI, 0.5, 0.7, 4);
    this.addArt(new THREE.Vector3(ROOM.minX + 0.03, 1.6, -2.2), Math.PI / 2, 0.55, 0.75, 5);
  }

  private addArt(pos: THREE.Vector3, ry: number, w: number, h: number, seed: number) {
    if (w < 0.1) return;
    const rnd = seededRandom(seed * 97);
    const palette = [['#f2c6b4', '#c97b6d', '#5e4b6e', '#f7ebdc'], ['#bcd2c8', '#557a6e', '#e8c39e', '#f5efe6'], ['#f4d6a0', '#d9895b', '#3e4a61', '#f8f1e7'], ['#d8c3e0', '#8a6fa3', '#f2b9b0', '#faf4ef'], ['#a8c5da', '#2f4b63', '#e6b980', '#f5f2ec']][seed % 5];
    const blobs = Array.from({ length: 6 }, () => ({ x: rnd(), y: rnd(), r: 0.12 + rnd() * 0.3, c: C(palette[Math.floor(rnd() * 3)]) }));
    const bg = C(palette[3]);
    const tex = makeTexture(`art-${seed}`, 256, (u, v) => {
      const col = bg.clone();
      for (const b of blobs) {
        const d = Math.hypot((u - b.x) * (w / h), v - b.y) - b.r;
        const k = 1 - Math.min(1, Math.max(0, (d + 0.01) / 0.02));
        col.lerp(b.c, k * 0.85);
      }
      const grain = 0.94 + tileFbm2(u * 30, v * 30, 30, 2, seed) * 0.08;
      return [col.r * grain, col.g * grain, col.b * grain];
    }, { srgb: true, clampEdges: true });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.03), std('#2b2420', 0.4));
    const canvas = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    canvas.position.z = 0.016;
    const grp = new THREE.Group();
    grp.add(frame, canvas);
    grp.position.copy(pos);
    grp.rotation.y = ry;
    frame.castShadow = true;
    this.group.add(grp);
  }

  // =============================================================== furniture
  private stoveMat: THREE.MeshStandardMaterial | null = null;

  private place(f: Footprint, obj: THREE.Object3D) {
    obj.position.set(f.x, 0, f.z);
    obj.rotation.y = f.yaw;
    obj.userData.furnitureId = f.id;
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = !o.userData.noShadow;
        o.userData.furnitureId = f.id;
      }
    });
    if (f.interactive) this.pickables.push(obj);
    if (f.h > 1.4) this.occluders.push(obj);
    this.group.add(obj);
  }

  private buildFurniture() {
    const byId = Object.fromEntries(FURNITURE.map((f) => [f.id, f]));
    const make: Record<string, (f: Footprint) => THREE.Object3D | null> = {
      sofa: (f) => this.sofa(f),
      coffee_table: (f) => this.coffeeTable(f),
      fireplace: (f) => this.fireplace(f),
      tv: () => null,
      floor_lamp: (f) => this.floorLamp(f),
      plant: (f) => this.plant(f),
      armchair: (f) => this.armchair(f),
      kitchen: (f) => this.kitchen(f),
      fridge: (f) => this.fridge(f),
      dining_table: (f) => this.diningTable(f),
      chair: (f) => this.chair(),
      bed: (f) => this.bed(f),
      nightstand: (f) => this.nightstand(f),
      wardrobe: (f) => this.wardrobe(f),
      bookshelf: (f) => this.bookshelf(f),
      divider: (f) => this.divider(f),
      door: () => null,
    };
    for (const f of FURNITURE) {
      const obj = make[f.kind]?.(f);
      if (obj) this.place(f, obj);
    }
    void byId;
  }

  private sofa(f: Footprint) {
    const g = new THREE.Group();
    const cloth = fabric('#9fae9a', 'velvet', 4); // sage velvet
    const legMat = oak('#6b4a33');
    const W = f.w, D = f.d;
    const base = rb(W, 0.24, D, 0.04, cloth); base.position.set(0, 0.24, 0); g.add(base);
    const back = rb(W, 0.5, 0.22, 0.07, cloth); back.position.set(0, 0.56, -D / 2 + 0.11); g.add(back);
    for (const sx of [-1, 1]) {
      const arm = rb(0.2, 0.4, D, 0.08, cloth); arm.position.set(sx * (W / 2 - 0.1), 0.48, 0); g.add(arm);
    }
    const seatW = (W - 0.4) / 3;
    for (let i = 0; i < 3; i++) {
      const x = -W / 2 + 0.2 + seatW * (i + 0.5);
      const seat = rb(seatW - 0.01, 0.12, D - 0.28, 0.05, cloth); seat.position.set(x, 0.41, 0.08); g.add(seat);
      const bc = rb(seatW - 0.02, 0.38, 0.16, 0.07, cloth); bc.position.set(x, 0.66, -D / 2 + 0.28); bc.rotation.x = -0.12; g.add(bc);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.12, 10), legMat);
      leg.position.set(sx * (W / 2 - 0.08), 0.06, sz * (D / 2 - 0.08)); g.add(leg);
    }
    // throw pillows + knitted blanket
    const pillowCols = ['#e7b8a9', '#f2e3cf'];
    [-1, 1].forEach((sx, i) => {
      const p = new THREE.Mesh(pillowGeo(0.42, 0.4, 0.13), fabric(pillowCols[i], 'weave', 2));
      p.position.set(sx * (W / 2 - 0.36), 0.66, -D / 2 + 0.42);
      p.rotation.set(-0.25, sx * 0.25, sx * 0.12);
      g.add(p);
    });
    const blanket = new THREE.Mesh(drapeGeo(0.55, 0.9, 0.05), fabric('#d9c2a7', 'knit', 3));
    blanket.position.set(W / 2 - 0.45, 0.49, 0.05);
    blanket.rotation.y = 0.15;
    g.add(blanket);
    return g;
  }

  private coffeeTable(f: Footprint) {
    const g = new THREE.Group();
    const top = rb(f.w, 0.045, f.d, 0.015, oak('#8a5d3b', 1)); top.position.y = 0.4; g.add(top);
    const shelf = rb(f.w - 0.08, 0.02, f.d - 0.1, 0.008, oak('#8a5d3b', 1)); shelf.position.y = 0.12; g.add(shelf);
    const legMat = std('#2b2622', 0.35, 0.7);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.4, 0.03), legMat);
      leg.position.set(sx * (f.w / 2 - 0.05), 0.2, sz * (f.d / 2 - 0.05)); g.add(leg);
    }
    // books, a tray and a vase
    const bookCols = ['#7c3f4b', '#e9d8bd', '#3f5a68'];
    bookCols.forEach((c, i) => {
      const b = rb(0.2, 0.03, 0.27, 0.004, std(c, 0.8)); b.position.set(0.08, 0.438 + i * 0.031, -0.28 + i * 0.01); b.rotation.y = i * 0.12; g.add(b);
    });
    const tray = rb(0.34, 0.02, 0.22, 0.01, std('#c9a46a', 0.3, 0.8)); tray.position.set(0, 0.432, 0.22); g.add(tray);
    const vase = new THREE.Mesh(latheGeo([[0, 0], [0.04, 0], [0.055, 0.05], [0.04, 0.13], [0.022, 0.17], [0.026, 0.2]]), std('#e8e1d6', 0.25));
    vase.position.set(-0.12, 0.425, -0.05); g.add(vase);
    this.addStems(g, new THREE.Vector3(-0.12, 0.62, -0.05), 5, '#f6a5b6');
    return g;
  }

  private fireplace(f: Footprint) {
    const g = new THREE.Group();
    const stone = marbleMat();
    const surround = rb(f.w, 1.1, f.d, 0.02, stone); surround.position.set(0, 0.55, 0); g.add(surround);
    const mantel = rb(f.w + 0.2, 0.07, f.d + 0.1, 0.015, oak('#5d3d29')); mantel.position.set(0, 1.12, 0.04); g.add(mantel);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.62, 0.3), std('#141110', 0.95));
    box.position.set(0, 0.42, 0.04); g.add(box);
    box.userData.noShadow = true;
    const hearth = rb(f.w + 0.15, 0.05, 0.35, 0.01, std('#3b3936', 0.7)); hearth.position.set(0, 0.025, f.d / 2 + 0.17); g.add(hearth);
    // logs
    const logMat = std('#4b3424', 0.95);
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.6, 10), logMat);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = (i - 1) * 0.25;
      log.position.set(0, 0.16 + (i === 1 ? 0.07 : 0), 0.05 + (i - 1) * 0.06);
      g.add(log);
    }
    // mantel decor: candles, photo frame, small plant
    const frame = rb(0.2, 0.25, 0.025, 0.005, std('#d8c4a0', 0.3, 0.7)); frame.position.set(0.45, 1.28, -0.02); frame.rotation.x = -0.1; g.add(frame);
    const photo = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.21), new THREE.MeshStandardMaterial({ map: makeTexture('photo-heart', 128, (u, v) => {
      const x = (u - 0.5) * 2.4, y = (v - 0.45) * 2.4;
      const heart = (x * x + y * y - 1) ** 3 - x * x * y * y * y < 0;
      return heart ? [0.93, 0.47, 0.55] : [0.98 - v * 0.2, 0.86 - v * 0.2, 0.78];
    }, { srgb: true, clampEdges: true }), roughness: 0.5 }));
    photo.position.set(0.45, 1.28, -0.005); photo.rotation.x = -0.1; g.add(photo);
    return g;
  }

  private floorLamp(f: Footprint) {
    const g = new THREE.Group();
    const brass = std('#b8955a', 0.3, 0.9);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.03, 24), brass); base.position.y = 0.015; g.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.45, 10), brass); pole.position.y = 0.74; g.add(pole);
    const shadeMat = new THREE.MeshStandardMaterial({ color: C('#f5e7d0'), roughness: 0.9, side: THREE.DoubleSide, emissive: C('#ffcf8a'), emissiveIntensity: 0 });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, 0.3, 32, 1, true), shadeMat); shade.position.y = 1.55; g.add(shade);
    shade.userData.noShadow = true;
    this.lamps.floor_lamp = this.makeLamp('floor_lamp', new THREE.Vector3(f.x, 1.5, f.z), 5, '#ffcf96', 7, shadeMat);
    return g;
  }

  private plant(f: Footprint) {
    const g = new THREE.Group();
    const big = f.h > 1.3;
    const potH = big ? 0.42 : 0.3, potR = big ? 0.22 : 0.16;
    const pot = new THREE.Mesh(latheGeo([[0, 0], [potR * 0.75, 0], [potR, potH * 0.9], [potR * 1.04, potH], [potR * 0.92, potH], [0, potH * 0.92]]), std(big ? '#d9cbb8' : '#c77b5e', 0.85));
    g.add(pot);
    const soil = new THREE.Mesh(new THREE.CircleGeometry(potR * 0.9, 20), std('#3b2a20', 1)); soil.rotation.x = -Math.PI / 2; soil.position.y = potH * 0.92; g.add(soil);
    const leafGeo = new THREE.SphereGeometry(1, 10, 6);
    leafGeo.scale(0.05, 0.006, 0.14);
    leafGeo.translate(0, 0, 0.12);
    const n = big ? 70 : 38;
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ roughness: 0.55, side: THREE.DoubleSide }), n);
    const rnd = seededRandom(f.id.length * 13 + Math.round(f.x * 10));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const greens = ['#3f6b3a', '#4f7d45', '#2f5a33', '#5d8c4e'];
    for (let i = 0; i < n; i++) {
      const h = potH + (big ? 0.15 + rnd() * (f.h - potH - 0.25) : 0.05 + rnd() * 0.6);
      const a = rnd() * Math.PI * 2;
      const r = 0.05 + rnd() * (big ? 0.22 : 0.14) * (1 - (h - potH) / f.h * 0.4);
      p.set(Math.cos(a) * r, h, Math.sin(a) * r);
      e.set(-0.5 - rnd() * 0.6, -a + Math.PI / 2, (rnd() - 0.5) * 0.5);
      q.setFromEuler(e);
      const sc = (big ? 1.3 : 1) * (0.7 + rnd() * 0.6);
      s.set(sc, sc, sc);
      m.compose(p, q, s);
      leaves.setMatrixAt(i, m);
      leaves.setColorAt(i, C(greens[i % 4]).multiplyScalar(0.85 + rnd() * 0.3));
    }
    leaves.castShadow = true;
    g.add(leaves);
    // stems
    const stemMat = std('#4d5b35', 0.8);
    for (let i = 0; i < (big ? 7 : 4); i++) {
      const a = (i / (big ? 7 : 4)) * Math.PI * 2;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, f.h - potH, 5), stemMat);
      stem.position.set(Math.cos(a) * 0.05, potH + (f.h - potH) / 2, Math.sin(a) * 0.05);
      stem.rotation.set(Math.sin(a) * 0.2, 0, Math.cos(a) * 0.2);
      g.add(stem);
    }
    return g;
  }

  private armchair(f: Footprint) {
    const g = new THREE.Group();
    const cloth = fabric('#d8a48f', 'weave', 3); // terracotta linen
    const base = rb(f.w, 0.3, f.d, 0.06, cloth); base.position.y = 0.27; g.add(base);
    const seat = rb(f.w - 0.3, 0.1, f.d - 0.22, 0.04, cloth); seat.position.set(0, 0.46, 0.06); g.add(seat);
    const back = rb(f.w, 0.5, 0.18, 0.08, cloth); back.position.set(0, 0.66, -f.d / 2 + 0.09); back.rotation.x = -0.1; g.add(back);
    for (const sx of [-1, 1]) { const arm = rb(0.15, 0.32, f.d - 0.05, 0.07, cloth); arm.position.set(sx * (f.w / 2 - 0.075), 0.56, 0.02); g.add(arm); }
    const legMat = oak('#6b4a33');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.014, 0.12, 8), legMat); leg.position.set(sx * (f.w / 2 - 0.08), 0.06, sz * (f.d / 2 - 0.08)); g.add(leg); }
    const pillow = new THREE.Mesh(pillowGeo(0.38, 0.32, 0.12), fabric('#f2e3cf', 'knit', 2)); pillow.position.set(0, 0.68, -f.d / 2 + 0.26); pillow.rotation.x = -0.2; g.add(pillow);
    // side table with reading lamp
    const st = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 28), oak('#8a5d3b')); top.position.y = 0.55; st.add(top);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 8), std('#2b2622', 0.3, 0.8)); stem.position.y = 0.275; st.add(stem);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.02, 20), std('#2b2622', 0.3, 0.8)); foot.position.y = 0.01; st.add(foot);
    const mug = mugMesh(); mug.position.set(0.05, 0.565, 0.04); st.add(mug);
    st.position.set(f.w / 2 + 0.25, 0, 0.1);
    g.add(st);
    return g;
  }

  private kitchen(f: Footprint) {
    const g = new THREE.Group();
    const cab = std('#5f7466', 0.55); // deep sage cabinets
    const handle = std('#c9a46a', 0.3, 0.9);
    const body = rb(f.w, 0.86, f.d - 0.05, 0.01, cab); body.position.set(0, 0.45, -0.02); g.add(body);
    const kick = new THREE.Mesh(new THREE.BoxGeometry(f.w, 0.08, f.d - 0.12), std('#2f2a27', 0.8)); kick.position.set(0, 0.04, -0.06); g.add(kick);
    const doors = 5;
    for (let i = 0; i < doors; i++) {
      const x = -f.w / 2 + (f.w / doors) * (i + 0.5);
      const door = rb(f.w / doors - 0.02, 0.7, 0.02, 0.006, cab); door.position.set(x, 0.47, f.d / 2 - 0.04); g.add(door);
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.012, 0.02), handle); h.position.set(x, 0.76, f.d / 2 - 0.015); g.add(h);
    }
    const top = rb(f.w + 0.04, 0.04, f.d + 0.02, 0.008, marbleMat()); top.position.set(0, 0.9, 0); g.add(top);
    // backsplash tiles
    const tiles = makeTexture('zellige', 256, (u, v) => {
      const cu = (u * 8) % 1, cv = (v * 4) % 1;
      const grout = cu < 0.04 || cv < 0.04 ? 0.82 : 1;
      const k = (0.9 + tileFbm2(u * 16, v * 16, 16, 3, 2) * 0.12) * grout;
      return [0.86 * k, 0.93 * k, 0.9 * k];
    }, { srgb: true });
    tiles.repeat.set(f.w / 1.2, 1);
    const splash = new THREE.Mesh(new THREE.PlaneGeometry(f.w, 0.6), new THREE.MeshStandardMaterial({ map: tiles, roughness: 0.25 }));
    splash.position.set(0, 1.22, -f.d / 2 + 0.005); g.add(splash);
    // upper cabinets + open shelf
    const upper = rb(f.w * 0.62, 0.7, 0.35, 0.01, std('#efe7dc', 0.5)); upper.position.set(-f.w * 0.19, 1.9, -f.d / 2 + 0.17); g.add(upper);
    const shelf = rb(f.w * 0.32, 0.03, 0.26, 0.005, oak('#8a5d3b')); shelf.position.set(f.w * 0.33, 1.68, -f.d / 2 + 0.13); g.add(shelf);
    for (let i = 0; i < 4; i++) { const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 16), new THREE.MeshPhysicalMaterial({ color: 0xf2efe9, roughness: 0.1, transparent: true, opacity: 0.55 })); jar.position.set(f.w * 0.22 + i * 0.12, 1.77, -f.d / 2 + 0.13); g.add(jar); }
    // sink
    const sink = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.38), std('#cfd3d6', 0.2, 0.9)); sink.position.set(f.w * 0.25, 0.925, 0.02); g.add(sink);
    const tap = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 8, 20, Math.PI), handle); tap.position.set(f.w * 0.25, 1.02, -0.2); g.add(tap);
    // stove: induction plate with glowing zones
    this.stoveMat = new THREE.MeshStandardMaterial({ color: C('#111214'), roughness: 0.15, emissive: C('#ff5a2a'), emissiveIntensity: 0, emissiveMap: makeTexture('stove-rings', 128, (u, v) => {
      const zones = [[0.27, 0.3], [0.73, 0.3], [0.27, 0.72], [0.73, 0.72]];
      let k = 0;
      for (const [x, y] of zones) { const d = Math.hypot(u - x, v - y); k = Math.max(k, Math.abs(d - 0.15) < 0.015 || Math.abs(d - 0.09) < 0.012 ? 1 : 0); }
      return [k, k, k];
    }, { clampEdges: true }) });
    const stove = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.012, 0.5), this.stoveMat); stove.position.set(-f.w * 0.22, 0.926, 0.02); g.add(stove);
    // pot + kettle + fruit bowl
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.14, 24), std('#d4d7da', 0.25, 0.9)); pot.position.set(-f.w * 0.22 - 0.13, 1.0, 0.07); g.add(pot);
    const kettle = new THREE.Mesh(latheGeo([[0, 0], [0.09, 0], [0.1, 0.08], [0.07, 0.17], [0.02, 0.2], [0, 0.21]]), std('#e9b7a4', 0.35, 0.3)); kettle.position.set(-f.w * 0.42, 0.92, 0.05); g.add(kettle);
    const bowl = new THREE.Mesh(latheGeo([[0, 0], [0.06, 0], [0.13, 0.07], [0.125, 0.075], [0.055, 0.008], [0, 0.008]]), std('#f4eee6', 0.3)); bowl.position.set(f.w * 0.02, 0.92, 0.0); g.add(bowl);
    const fruitCols = ['#e8a33d', '#d94b3b', '#9ccc65', '#e8a33d', '#d94b3b'];
    fruitCols.forEach((c, i) => { const fr = new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10), std(c, 0.45)); fr.position.set(f.w * 0.02 + Math.cos(i * 1.3) * 0.06, 0.97 + (i > 2 ? 0.04 : 0), Math.sin(i * 1.3) * 0.06); g.add(fr); });
    // pendant lights over the counter
    for (const x of [-0.7, 0.7]) {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.9, 4), std('#222', 0.6)); cord.position.set(x, 2.35, 0.25); g.add(cord);
      const shade = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), std('#c9a46a', 0.35, 0.8, { side: THREE.DoubleSide })); shade.position.set(x, 1.9, 0.25); g.add(shade);
    }
    return g;
  }

  private fridge(f: Footprint) {
    const g = new THREE.Group();
    const m = std('#e9e4dc', 0.35, 0.1);
    const body = rb(f.w, f.h, f.d, 0.03, m); body.position.y = f.h / 2; g.add(body);
    const seam = new THREE.Mesh(new THREE.BoxGeometry(f.w - 0.02, 0.006, 0.01), std('#b9b3aa', 0.5)); seam.position.set(0, 1.2, f.d / 2 + 0.001); g.add(seam);
    const handle = std('#c9a46a', 0.3, 0.9);
    for (const y of [1.5, 0.85]) { const h = rb(0.025, 0.32, 0.035, 0.01, handle); h.position.set(f.w / 2 - 0.08, y, f.d / 2 + 0.02); g.add(h); }
    // little notes and a heart magnet
    const notes = ['#ffe58f', '#ffc2d1', '#bde0fe'];
    notes.forEach((c, i) => { const n = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), std(c, 0.9)); n.position.set(-0.12 + i * 0.12, 1.55 - (i % 2) * 0.1, f.d / 2 + 0.002); n.rotation.z = (i - 1) * 0.1; g.add(n); });
    return g;
  }

  private diningTable(f: Footprint) {
    const g = new THREE.Group();
    const wood = oak('#7a5134', 1);
    const top = rb(f.w, 0.045, f.d, 0.012, wood); top.position.y = 0.74; g.add(top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.018, 0.72, 10), wood);
      leg.position.set(sx * (f.w / 2 - 0.1), 0.36, sz * (f.d / 2 - 0.1)); leg.rotation.set(sz * 0.05, 0, -sx * 0.05); g.add(leg);
    }
    const runner = new THREE.Mesh(new THREE.PlaneGeometry(0.35, f.d + 0.2), fabric('#e8d5c0', 'weave', 1));
    runner.rotation.x = -Math.PI / 2; runner.position.y = 0.764; g.add(runner);
    // place settings facing each chair
    for (const sz of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.015, 32), std('#fbf8f3', 0.2));
      plate.position.set(0, 0.772, sz * 0.24); g.add(plate);
      const glass = new THREE.Mesh(latheGeo([[0, 0], [0.035, 0], [0.006, 0.01], [0.005, 0.09], [0.04, 0.12], [0.045, 0.2]]), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.35 }));
      glass.position.set(0.2, 0.764, sz * 0.3); g.add(glass);
    }
    const vase = new THREE.Mesh(latheGeo([[0, 0], [0.05, 0], [0.06, 0.12], [0.03, 0.22], [0.035, 0.25]]), std('#9fb7c4', 0.15));
    vase.position.y = 0.764; g.add(vase);
    this.addStems(g, new THREE.Vector3(0, 1.0, 0), 7, '#ffb3c1');
    return g;
  }

  private chair() {
    const g = new THREE.Group();
    const wood = oak('#7a5134', 1);
    const cushion = fabric('#d9a49a', 'weave', 1);
    const seat = rb(0.44, 0.04, 0.42, 0.012, wood); seat.position.y = 0.44; g.add(seat);
    const pad = rb(0.4, 0.04, 0.38, 0.015, cushion); pad.position.y = 0.475; g.add(pad);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.013, 0.44, 8), wood);
      leg.position.set(sx * 0.18, 0.22, sz * 0.17); g.add(leg);
    }
    for (const sx of [-1, 1]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.46, 8), wood); post.position.set(sx * 0.18, 0.69, -0.19); post.rotation.x = -0.08; g.add(post); }
    const rest = rb(0.4, 0.14, 0.025, 0.01, wood); rest.position.set(0, 0.86, -0.21); rest.rotation.x = -0.08; g.add(rest);
    return g;
  }

  private bed(f: Footprint) {
    const g = new THREE.Group();
    const W = f.w, L = f.d; // local: width along X, length along Z, headboard at -Z
    const frameMat = oak('#8a5d3b', 1);
    const frame = rb(W + 0.06, 0.26, L, 0.03, frameMat); frame.position.set(0, 0.2, 0); g.add(frame);
    const mattress = rb(W - 0.04, 0.2, L - 0.08, 0.07, std('#f7f4ee', 0.9)); mattress.position.set(0, 0.42, 0.02); g.add(mattress);
    const head = rb(W + 0.1, 0.85, 0.12, 0.06, fabric('#c9a7a0', 'velvet', 3)); head.position.set(0, 0.72, -L / 2 + 0.02); g.add(head);
    for (let i = -3; i <= 3; i++) { const tuft = rb(0.02, 0.7, 0.02, 0.008, fabric('#b8958e', 'velvet', 1)); tuft.position.set(i * (W / 7), 0.72, -L / 2 + 0.085); g.add(tuft); }
    // duvet folded back at the top third + pillows
    const duvet = new THREE.Mesh(drapeGeo(W + 0.12, L * 0.72, 0.09, 0.32), fabric('#efe4d8', 'weave', 4));
    duvet.position.set(0, 0.53, L * 0.13); g.add(duvet);
    const fold = new THREE.Mesh(drapeGeo(W + 0.1, 0.32, 0.06, 0.1), fabric('#e3cbbf', 'weave', 4));
    fold.position.set(0, 0.6, -L * 0.2); g.add(fold);
    const throwB = new THREE.Mesh(drapeGeo(W + 0.16, 0.45, 0.03, 0.2), fabric('#8f6f63', 'knit', 3));
    throwB.position.set(0, 0.6, L / 2 - 0.3); g.add(throwB);
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(pillowGeo(0.68, 0.46, 0.16), fabric('#fbf8f3', 'weave', 2));
      p.position.set(sx * 0.42, 0.62, -L / 2 + 0.32); p.rotation.x = -1.2; g.add(p);
      const d = new THREE.Mesh(pillowGeo(0.4, 0.32, 0.11), fabric(sx < 0 ? '#c97b6d' : '#e8c39e', 'velvet', 2));
      d.position.set(sx * 0.25, 0.66, -L / 2 + 0.5); d.rotation.set(-1.0, sx * 0.2, 0); g.add(d);
    }
    return g;
  }

  private nightstand(f: Footprint) {
    const g = new THREE.Group();
    const wood = oak('#8a5d3b', 1);
    const body = rb(f.w, 0.5, f.d, 0.015, wood); body.position.y = 0.3; g.add(body);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.06, 6), std('#2b2622', 0.3, 0.8)); leg.position.set(sx * (f.w / 2 - 0.04), 0.03, sz * (f.d / 2 - 0.04)); g.add(leg); }
    const drawer = rb(f.w - 0.04, 0.18, 0.015, 0.006, std('#7a5134', 0.5)); drawer.position.set(0, 0.42, f.d / 2); g.add(drawer);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), std('#c9a46a', 0.3, 0.9)); knob.position.set(0, 0.42, f.d / 2 + 0.015); g.add(knob);
    // ceramic lamp
    const base = new THREE.Mesh(latheGeo([[0, 0], [0.07, 0], [0.09, 0.08], [0.06, 0.18], [0.015, 0.22]]), std('#e7d8c6', 0.3)); base.position.set(0.05, 0.55, -0.03); g.add(base);
    const shadeMat = new THREE.MeshStandardMaterial({ color: C('#fbf2e2'), roughness: 0.9, side: THREE.DoubleSide, emissive: C('#ffcf8a'), emissiveIntensity: 0 });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.17, 28, 1, true), shadeMat); shade.position.set(0.05, 0.86, -0.03); g.add(shade);
    shade.userData.noShadow = true;
    const book = rb(0.15, 0.025, 0.2, 0.003, std('#7c3f4b', 0.8)); book.position.set(-0.1, 0.564, 0.05); book.rotation.y = 0.3; g.add(book);
    const wp = new THREE.Vector3(0.05, 0.84, -0.03).applyAxisAngle(new THREE.Vector3(0, 1, 0), f.yaw).add(new THREE.Vector3(f.x, 0, f.z));
    this.lamps[`bedside_${f.id}`] = this.makeLamp('bedside_lamps', wp, 3.2, '#ffc988', 5, shadeMat);
    return g;
  }

  private wardrobe(f: Footprint) {
    const g = new THREE.Group();
    const m = std('#efe7dc', 0.5);
    const body = rb(f.w, f.h - 0.08, f.d, 0.015, m); body.position.y = (f.h - 0.08) / 2 + 0.08; g.add(body);
    for (let i = 0; i < 3; i++) {
      const x = -f.w / 2 + (f.w / 3) * (i + 0.5);
      const panel = rb(f.w / 3 - 0.02, f.h - 0.2, 0.02, 0.005, m); panel.position.set(x, f.h / 2 + 0.04, f.d / 2); g.add(panel);
      // cane-style insert
      const cane = new THREE.Mesh(new THREE.PlaneGeometry(f.w / 3 - 0.14, f.h * 0.5), new THREE.MeshStandardMaterial({ color: C('#d8bf95'), roughness: 0.8, normalMap: fabricWeave().normalMap }));
      cane.position.set(x, f.h * 0.62, f.d / 2 + 0.012); g.add(cane);
      const h = rb(0.02, 0.2, 0.025, 0.008, std('#c9a46a', 0.3, 0.9)); h.position.set(x + (i === 1 ? -1 : 1) * (f.w / 6 - 0.05), 1.1, f.d / 2 + 0.025); g.add(h);
    }
    const legs = std('#2b2622', 0.3, 0.8);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.08, 6), legs); leg.position.set(sx * (f.w / 2 - 0.05), 0.04, sz * (f.d / 2 - 0.05)); g.add(leg); }
    // hat box + basket on top
    const box = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.2, 24), std('#c97b6d', 0.6)); box.position.set(-0.4, f.h + 0.1, 0); g.add(box);
    return g;
  }

  private bookshelf(f: Footprint) {
    const g = new THREE.Group();
    const wood = oak('#7a5134', 1);
    const sides = [-1, 1].map((sx) => { const s = rb(0.03, f.h, f.d, 0.005, wood); s.position.set(sx * (f.w / 2 - 0.015), f.h / 2, 0); g.add(s); return s; });
    void sides;
    const back = new THREE.Mesh(new THREE.BoxGeometry(f.w, f.h, 0.01), std('#e3d6c4', 0.8)); back.position.set(0, f.h / 2, -f.d / 2 + 0.005); g.add(back);
    const shelves = 5;
    const rnd = seededRandom(7);
    const bookCols = ['#7c3f4b', '#3f5a68', '#e9d8bd', '#c97b6d', '#5f7466', '#d8bf95', '#2f3640', '#e8b4a0', '#8a6fa3'];
    let count = 0;
    const bookGeo = new THREE.BoxGeometry(1, 1, 1);
    const books = new THREE.InstancedMesh(bookGeo, new THREE.MeshStandardMaterial({ roughness: 0.75 }), 120);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < shelves; i++) {
      const y = 0.06 + (i * (f.h - 0.1)) / (shelves - 1);
      const sh = rb(f.w - 0.04, 0.025, f.d - 0.02, 0.004, wood); sh.position.set(0, y, 0); g.add(sh);
      if (i === shelves - 1) break;
      let x = -f.w / 2 + 0.05;
      const end = f.w / 2 - 0.05 - (i % 2 ? 0.3 : 0.05);
      while (x < end && count < 120) {
        const w = 0.02 + rnd() * 0.025, h = 0.2 + rnd() * 0.1, d = 0.16 + rnd() * 0.07;
        const lean = x > end - 0.06 ? 0.25 : 0;
        p.set(x + w / 2, y + 0.0125 + h / 2, -f.d / 2 + 0.03 + d / 2);
        q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -lean);
        s.set(w, h, d);
        m.compose(p, q, s);
        books.setMatrixAt(count, m);
        books.setColorAt(count, C(bookCols[Math.floor(rnd() * bookCols.length)]).multiplyScalar(0.85 + rnd() * 0.25));
        count++;
        x += w + 0.002;
      }
    }
    books.count = count;
    books.castShadow = true;
    g.add(books);
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.08, 20, 14), std('#9fb7c4', 0.4)); globe.position.set(f.w / 2 - 0.18, 0.06 + (f.h - 0.1) / 4 + 0.1, 0); g.add(globe);
    return g;
  }

  private divider(f: Footprint) {
    const g = new THREE.Group();
    const wood = oak('#8a5d3b', 1);
    const n = 14;
    for (let i = 0; i < n; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.04, f.h, 0.06), wood);
      slat.position.set(0, f.h / 2, -f.d / 2 + (f.d / (n - 1)) * i);
      g.add(slat);
    }
    const rail = rb(0.08, 0.04, f.d + 0.04, 0.01, wood); rail.position.y = f.h; g.add(rail);
    const foot = rb(0.3, 0.04, f.d + 0.04, 0.01, wood); foot.position.y = 0.02; g.add(foot);
    // trailing plant on top
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.12, 16), std('#e9dccb', 0.7)); pot.position.set(0, f.h + 0.08, 0.6); g.add(pot);
    const vine = std('#4f7d45', 0.6, 0, { side: THREE.DoubleSide });
    for (let i = 0; i < 9; i++) { const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), vine); leaf.scale.set(1, 0.25, 1.4); leaf.position.set((i % 2 ? 0.05 : -0.05), f.h + 0.1 - i * 0.07, 0.6 + Math.sin(i) * 0.05); g.add(leaf); }
    return g;
  }

  private addStems(g: THREE.Object3D, at: THREE.Vector3, n: number, color: string) {
    const rnd = seededRandom(Math.round(at.x * 100 + at.z * 37 + n));
    const stem = std('#4d6b3a', 0.7);
    const petal = new THREE.MeshPhysicalMaterial({ color: C(color), roughness: 0.6, sheen: 0.6, sheenColor: C('#ffffff') });
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, r = rnd() * 0.05;
      const top = at.clone().add(new THREE.Vector3(Math.cos(a) * r, rnd() * 0.08, Math.sin(a) * r));
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.24, 4), stem);
      s.position.copy(top).add(new THREE.Vector3(0, -0.12, 0));
      s.lookAt(at.clone().add(new THREE.Vector3(0, -0.3, 0)));
      s.rotateX(Math.PI / 2);
      g.add(s);
      const bloom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.028, 1), petal);
      bloom.position.copy(top);
      bloom.scale.set(1, 0.75, 1);
      g.add(bloom);
    }
  }

  // ========================================================== light fixtures
  private makeLamp(group: string, pos: THREE.Vector3, intensity: number, color: string, distance: number, glow?: THREE.MeshStandardMaterial) {
    const light = new THREE.PointLight(C(color), 0, distance, 2);
    light.position.copy(pos);
    this.group.add(light);
    if (group === 'ceiling') {
      // woven pendant
      const shade = new THREE.Mesh(new THREE.SphereGeometry(0.26, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), new THREE.MeshStandardMaterial({ color: C('#d8bf95'), roughness: 0.9, side: THREE.DoubleSide, emissive: C('#ffcf8a'), emissiveIntensity: 0, alphaMap: makeTexture('rattan', 128, (u, v) => { const k = Math.sin(u * 120) * Math.sin(v * 60) > -0.2 ? 1 : 0; return [k, k, k]; }), transparent: true }));
      shade.position.copy(pos).add(new THREE.Vector3(0, 0.05, 0));
      shade.userData.noShadow = true;
      glow = shade.material as THREE.MeshStandardMaterial;
      this.group.add(shade);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, ROOM.height - pos.y, 4), std('#222', 0.6));
      cord.position.set(pos.x, (ROOM.height + pos.y) / 2, pos.z);
      this.group.add(cord);
    }
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 8), new THREE.MeshBasicMaterial({ color: C(color) }));
    bulb.position.copy(pos);
    bulb.userData.noShadow = true;
    this.group.add(bulb);
    return { light, glow: glow || (bulb.material as any), base: intensity, on: 0, bulb };
  }

  private buildFire() {
    const f = FURNITURE.find((x) => x.id === 'fireplace')!;
    const light = new THREE.PointLight(C('#ff8a3c'), 0, 6, 2);
    light.position.set(f.x + 0.35, 0.45, f.z);
    this.group.add(light);
    const flames: THREE.Mesh[] = [];
    const flameMat = new THREE.MeshBasicMaterial({ color: C('#ffb347'), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    const coreMat = new THREE.MeshBasicMaterial({ color: C('#fff0b0'), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 9; i++) {
      const fl = new THREE.Mesh(new THREE.ConeGeometry(0.05 + (i % 3) * 0.012, 0.3, 10, 1, true), i % 3 === 0 ? coreMat : flameMat);
      fl.position.set(f.x + 0.06, 0.32, f.z - 0.24 + (i / 8) * 0.48);
      fl.userData.noShadow = true;
      fl.userData.base = fl.position.clone();
      flames.push(fl);
      this.group.add(fl);
    }
    const embers = new THREE.MeshStandardMaterial({ color: C('#3a1d10'), emissive: C('#ff4a12'), emissiveIntensity: 0, roughness: 1 });
    const bed = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.6), embers);
    bed.position.set(f.x + 0.04, 0.12, f.z);
    this.group.add(bed);
    return { light, flames, on: 0, embers };
  }

  private buildTv() {
    const f = FURNITURE.find((x) => x.id === 'tv')!;
    const g = new THREE.Group();
    const bezel = rb(1.4, 0.8, 0.04, 0.01, std('#111', 0.3, 0.4)); g.add(bezel);
    const screen = new THREE.MeshStandardMaterial({ color: C('#050505'), roughness: 0.15, emissive: C('#9ec4ff'), emissiveIntensity: 0, emissiveMap: makeTexture('tv-scene', 256, (u, v) => {
      // soft original "movie" frame: dusk hills and a moon
      const y = 1 - v;
      const hill = 0.35 + 0.08 * Math.sin(u * 7) + 0.04 * Math.sin(u * 19);
      if (Math.hypot(u - 0.72, y - 0.72) < 0.07) return [1, 0.97, 0.85];
      if (y < hill) return [0.12, 0.2 + y * 0.3, 0.28];
      return [0.35 + y * 0.4, 0.38 + y * 0.25, 0.7];
    }, { srgb: true, clampEdges: true }) });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.34, 0.74), screen);
    scr.position.z = 0.021;
    g.add(scr);
    g.position.set(f.x + 0.05, 1.68, f.z);
    g.rotation.y = f.yaw;
    g.traverse((o) => (o.userData.furnitureId = 'tv'));
    this.pickables.push(g);
    this.group.add(g);
    const light = new THREE.PointLight(C('#a8c8ff'), 0, 4, 2);
    light.position.set(f.x + 0.6, 1.6, f.z);
    this.group.add(light);
    return { screen, light };
  }

  private buildCandles() {
    const spots: [number, number, number][] = [
      [-2.75, 0.425, 0.28], [-2.62, 0.425, 0.32], // coffee table
      [-4.25, 1.155, -0.55], [-4.25, 1.155, -0.42], // mantel
      [-0.15, 0.766, 1.6], // dining table
      [4.15, 0.555, -2.75], // nightstand
    ];
    const wax = std('#f6efe3', 0.6, 0, { emissive: C('#ffb36b'), emissiveIntensity: 0 });
    const flameMat = new THREE.MeshBasicMaterial({ color: C('#ffd27a'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const flames: THREE.Mesh[] = [];
    const rnd = seededRandom(3);
    for (const [x, y, z] of spots) {
      const h = 0.06 + rnd() * 0.08;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, h, 18), wax);
      c.position.set(x, y + h / 2, z);
      this.group.add(c);
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), flameMat);
      fl.scale.set(0.7, 1.8, 0.7);
      fl.position.set(x, y + h + 0.02, z);
      fl.userData.noShadow = true;
      fl.userData.base = fl.position.clone();
      flames.push(fl);
      this.group.add(fl);
    }
    const light = new THREE.PointLight(C('#ffae5c'), 0, 4, 2);
    light.position.set(-2.7, 0.65, 0.3);
    this.group.add(light);
    (flames as any).wax = wax;
    return { flames, light, on: 0 };
  }

  private buildFairyLights() {
    const pts: THREE.Vector3[] = [];
    // swag along the bedroom feature wall and above the window
    const swag = (a: THREE.Vector3, b: THREE.Vector3, sag: number, n: number) => {
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const p = a.clone().lerp(b, t);
        p.y -= Math.sin(t * Math.PI) * sag;
        pts.push(p);
      }
    };
    const xw = ROOM.maxX - 0.06;
    swag(new THREE.Vector3(xw, 2.25, -2.55), new THREE.Vector3(xw, 2.25, -1.35), 0.22, 18);
    swag(new THREE.Vector3(xw, 2.25, -1.35), new THREE.Vector3(xw, 2.25, -0.15), 0.22, 18);
    const zw = ROOM.minZ + 0.1;
    swag(new THREE.Vector3(WIN.x0 - 0.2, 2.62, zw), new THREE.Vector3((WIN.x0 + WIN.x1) / 2, 2.62, zw), 0.12, 16);
    swag(new THREE.Vector3((WIN.x0 + WIN.x1) / 2, 2.62, zw), new THREE.Vector3(WIN.x1 + 0.2, 2.62, zw), 0.12, 16);
    const mat = new THREE.MeshBasicMaterial({ color: C('#ffd99a') });
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.012, 6, 4), mat, pts.length);
    const m = new THREE.Matrix4();
    pts.forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
    mesh.userData.noShadow = true;
    this.group.add(mesh);
    const lights = [new THREE.Vector3(xw - 0.1, 2.05, -1.35), new THREE.Vector3(-0.75, 2.5, zw + 0.1)].map((p) => {
      const l = new THREE.PointLight(C('#ffcf8a'), 0, 3.5, 2);
      l.position.copy(p);
      this.group.add(l);
      return l;
    });
    return { mesh, mat, lights, on: 0 };
  }

  private buildCurtains() {
    const mat = new THREE.MeshPhysicalMaterial({ color: C('#f3e6d8'), roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.92, sheen: 0.5, sheenColor: C('#ffffff'), transmission: 0 });
    const h = WIN.y1 + 0.15;
    const mk = (side: -1 | 1) => {
      const geo = new THREE.PlaneGeometry(1.0, h, 40, 6);
      const p = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i);
        p.setZ(i, Math.sin((x + 0.5) * Math.PI * 9) * 0.035 * (1 + (0.5 - y / h) * 0.3));
      }
      geo.computeVertexNormals();
      geo.translate(side * 0.5, h / 2, 0); // pivot at the inner edge
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(side < 0 ? WIN.x0 - 0.35 : WIN.x1 + 0.35, 0.02, ROOM.minZ + 0.14);
      mesh.castShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    return { l: mk(1), r: mk(-1), open: 1 };
  }

  private buildDoor() {
    const pivot = new THREE.Group();
    pivot.position.set(-0.25, 0, ROOM.maxZ);
    const door = rb(0.98, 2.08, 0.05, 0.01, std('#f1ebe2', 0.55));
    door.position.set(0.49, 1.04, 0);
    pivot.add(door);
    for (const y of [0.55, 1.5]) { const panel = rb(0.7, 0.7, 0.01, 0.005, std('#e7e0d6', 0.55)); panel.position.set(0.49, y, -0.03); pivot.add(panel); }
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), std('#c9a46a', 0.3, 0.9)); knob.position.set(0.88, 1.0, -0.05); pivot.add(knob);
    const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 8, 24), std('#4f7d45', 0.8)); wreath.position.set(0.49, 1.6, -0.06); pivot.add(wreath);
    pivot.traverse((o) => (o.userData.furnitureId = 'entry_door'));
    this.pickables.push(pivot);
    this.group.add(pivot);
    return { pivot, open: 0 };
  }

  private buildWeather() {
    const n = this.quality === 'low' ? 300 : 900;
    const rainPos = new Float32Array(n * 6);
    const rnd = seededRandom(11);
    for (let i = 0; i < n; i++) {
      const x = -3.5 + rnd() * 5.5, y = rnd() * 4, z = -4.0 - rnd() * 4;
      rainPos.set([x, y, z, x + 0.02, y - 0.22, z], i * 6);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xc8d4e2, transparent: true, opacity: 0.45 }));
    rain.frustumCulled = false;
    rain.visible = false;
    this.group.add(rain);
    const snowPos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) snowPos.set([-3.5 + rnd() * 5.5, rnd() * 4, -4.0 - rnd() * 4], i * 3);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    const snow = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.035, transparent: true, opacity: 0.9, depthWrite: false }));
    snow.frustumCulled = false;
    snow.visible = false;
    this.group.add(snow);
    return { rain, snow, rainPos, snowPos };
  }

  private buildDust() {
    const n = this.quality === 'low' ? 120 : 360;
    const pos = new Float32Array(n * 3);
    const rnd = seededRandom(5);
    for (let i = 0; i < n; i++) pos.set([ROOM.minX + rnd() * 9, 0.2 + rnd() * 2.4, ROOM.minZ + rnd() * 7], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff1d6, size: 0.012, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    pts.frustumCulled = false;
    this.group.add(pts);
    return pts;
  }

  // ================================================================== state
  applyWorld(state: WorldState) {
    this.state = { ...this.state, ...state };
  }

  /** Night-ish presets turn practical lights on unless the couple chose otherwise. */
  private lampTarget(key: keyof WorldState, preset: Preset) {
    const v = this.state[key];
    if (typeof v === 'boolean') return v ? 1 : 0;
    return preset.night || this.state.preset === 'sunset' || this.state.preset === 'rain' ? 1 : 0;
  }

  update(dt: number, renderer?: THREE.WebGLRenderer, scene?: THREE.Scene) {
    this.t += dt;
    const t = this.t;
    const target = PRESETS[this.state.preset] || PRESETS.golden;
    const k = 1 - Math.exp(-dt * 1.6);
    const cur = this.cur;
    // blend preset numerics + colours
    cur.sunI += (target.sunI - cur.sunI) * k;
    cur.elev += (target.elev - cur.elev) * k;
    cur.az += (target.az - cur.az) * k;
    cur.hemi += (target.hemi - cur.hemi) * k;
    cur.exposure += (target.exposure - cur.exposure) * k;
    this.sunCol.set(cur.sun).lerp(C(target.sun), k);
    cur.sun = '#' + this.sunCol.getHexString();
    const top = (this.skyMat.uniforms.top.value as THREE.Color).lerp(C(target.skyTop), k);
    const bottom = (this.skyMat.uniforms.bottom.value as THREE.Color).lerp(C(target.skyBottom), k);
    const nightU = this.skyMat.uniforms.night;
    nightU.value += ((target.night ? 1 : 0) - nightU.value) * k;
    this.cityMat.map = nightU.value > 0.5 ? this.cityNight : this.cityDay;
    this.cityMat.color.setScalar(0.35 + 0.65 * (1 - nightU.value * 0.3)).multiply(bottom.clone().lerp(C('#ffffff'), 0.6));

    const el = (cur.elev * Math.PI) / 180, az = (cur.az * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.sun.position.copy(this.sunTarget.position).addScaledVector(dir, 14);
    this.sun.color.copy(this.sunCol);
    this.sun.intensity = cur.sunI;
    this.skyMat.uniforms.sunDir.value.copy(dir);
    this.skyMat.uniforms.sunCol.value.copy(this.sunCol);
    this.hemi.intensity = cur.hemi;
    this.hemi.color.copy(top).lerp(C('#ffffff'), 0.5);
    if (renderer) renderer.toneMappingExposure += (cur.exposure - renderer.toneMappingExposure) * k;
    if (scene) scene.environmentIntensity = 0.15 + cur.hemi * 0.6;

    // practical lights
    const candleMode = this.state.preset === 'candle';
    const lampKeys: [string, keyof WorldState][] = [['ceiling', 'ceiling'], ['floor_lamp', 'floor_lamp']];
    for (const key of Object.keys(this.lamps)) {
      const lk = key.startsWith('bedside') ? 'bedside_lamps' : (lampKeys.find(([a]) => a === key)?.[1] ?? key);
      const lamp = this.lamps[key];
      let want = this.lampTarget(lk as keyof WorldState, target);
      if (key === 'ceiling' && this.state.ceiling === undefined) want = target.night && !candleMode ? 0.6 : 0;
      if (candleMode && this.state[lk as keyof WorldState] === undefined) want = 0;
      lamp.on += (want - lamp.on) * (1 - Math.exp(-dt * 6));
      lamp.light.intensity = lamp.base * lamp.on;
      lamp.light.visible = lamp.on > 0.01;
      if (lamp.glow && 'emissiveIntensity' in lamp.glow) lamp.glow.emissiveIntensity = lamp.on * 1.6;
      ((lamp as any).bulb as THREE.Mesh).visible = lamp.on > 0.05;
    }
    // fireplace
    const fireWant = this.state.fireplace ?? (target.night || this.state.preset === 'winter' || this.state.preset === 'rain' || candleMode) ? 1 : 0;
    const fire = this.fire;
    fire.on += ((this.state.fireplace === undefined ? fireWant : this.state.fireplace ? 1 : 0) - fire.on) * (1 - Math.exp(-dt * 2));
    const flick = 0.82 + 0.1 * Math.sin(t * 13.1) + 0.08 * Math.sin(t * 23.7 + 1.3);
    fire.light.intensity = 5 * fire.on * flick;
    fire.light.visible = fire.on > 0.01;
    fire.embers.emissiveIntensity = fire.on * (1.2 + 0.3 * Math.sin(t * 3.1));
    fire.flames.forEach((fl, i) => {
      fl.visible = fire.on > 0.05;
      const ph = t * (6 + i * 0.7) + i * 1.7;
      const s = fire.on * (0.7 + 0.35 * Math.sin(ph) + 0.15 * Math.sin(ph * 2.3));
      fl.scale.set(0.9 + 0.2 * Math.sin(ph * 1.3), Math.max(0.05, s), 0.9);
      fl.position.copy(fl.userData.base).add(new THREE.Vector3(0, 0.15 * s - 0.15, 0.01 * Math.sin(ph * 0.7)));
    });
    // TV
    this.tvOn += ((this.state.tv ? 1 : 0) - this.tvOn) * (1 - Math.exp(-dt * 5));
    this.tvScreen.emissiveIntensity = this.tvOn * (1.0 + 0.15 * Math.sin(t * 2.3) * Math.sin(t * 0.7));
    this.tvScreen.emissive.setHSL(0.6 + 0.05 * Math.sin(t * 0.21), 0.25, 0.7);
    this.tvLight.intensity = 2.5 * this.tvOn * (0.85 + 0.15 * Math.sin(t * 3.7));
    this.tvLight.visible = this.tvOn > 0.01;
    // candles
    const c = this.candles;
    const candleWant = this.state.candles ?? (candleMode || this.state.preset === 'night');
    c.on += ((candleWant ? 1 : 0) - c.on) * (1 - Math.exp(-dt * 4));
    c.light.intensity = 1.6 * c.on * (0.9 + 0.1 * Math.sin(t * 17));
    c.light.visible = c.on > 0.01;
    ((c.flames as any).wax as THREE.MeshStandardMaterial).emissiveIntensity = 0.25 * c.on;
    c.flames.forEach((fl, i) => {
      fl.visible = c.on > 0.05;
      const w = Math.sin(t * (9 + i) + i) * 0.003;
      fl.position.copy(fl.userData.base).add(new THREE.Vector3(w, 0, -w));
      fl.scale.set(0.7, (1.6 + 0.4 * Math.sin(t * (11 + i * 2))) * c.on, 0.7);
    });
    // fairy lights twinkle
    const fz = this.fairy;
    const fairyWant = this.state.fairy_lights ?? (target.night || candleMode || this.state.preset === 'sunset');
    fz.on += ((fairyWant ? 1 : 0) - fz.on) * (1 - Math.exp(-dt * 4));
    fz.mat.color.setRGB(1 * (0.25 + 0.75 * fz.on), 0.85 * (0.25 + 0.75 * fz.on), 0.6 * (0.25 + 0.75 * fz.on));
    fz.lights.forEach((l) => { l.intensity = 0.9 * fz.on; l.visible = fz.on > 0.01; });
    // curtains
    const cw = this.state.curtains === 'closed' ? 0 : 1;
    this.curtains.open += (cw - this.curtains.open) * (1 - Math.exp(-dt * 2.5));
    const o = this.curtains.open;
    const width = 0.42 + (1 - o) * 1.25;
    this.curtains.l.scale.x = width;
    this.curtains.r.scale.x = width;
    this.curtains.l.position.x = WIN.x0 - 0.35;
    this.curtains.r.position.x = WIN.x1 + 0.35;
    // stove
    this.stove.on += ((this.state.stove ? 1 : 0) - this.stove.on) * (1 - Math.exp(-dt * 3));
    this.stove.mat.emissiveIntensity = this.stove.on * 1.4;
    // door
    this.door.open += ((this.state.door ? 1 : 0) - this.door.open) * (1 - Math.exp(-dt * 3));
    this.door.pivot.rotation.y = -this.door.open * 1.4;
    // weather
    const w = this.weather;
    w.rain.visible = target.weather === 'rain';
    w.snow.visible = target.weather === 'snow';
    if (w.rain.visible) {
      const p = w.rainPos;
      for (let i = 0; i < p.length; i += 6) {
        let y = p[i + 1] - dt * 7.5;
        if (y < 0) y += 4;
        p[i + 1] = y;
        p[i + 4] = y - 0.22;
      }
      (w.rain.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    if (w.snow.visible) {
      const p = w.snowPos;
      for (let i = 0; i < p.length; i += 3) {
        p[i + 1] -= dt * 0.55;
        p[i] += Math.sin(t + i) * dt * 0.12;
        if (p[i + 1] < 0) p[i + 1] += 4;
      }
      (w.snow.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    // dust: slow drift, brighter in daylight
    const dp = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    const arr = dp.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i] += Math.sin(t * 0.3 + i) * dt * 0.02;
      arr[i + 1] += Math.sin(t * 0.21 + i * 0.7) * dt * 0.015;
    }
    dp.needsUpdate = true;
    (this.dust.material as THREE.PointsMaterial).opacity = 0.08 + 0.3 * Math.min(1, cur.sunI / 3) * (1 - nightU.value);
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }
}

// ---------------------------------------------------------------- geometry
function rb(w: number, h: number, d: number, r: number, mat: THREE.Material) {
  const rr = Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.max(0.001, rr)), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function marbleMat() {
  return new THREE.MeshStandardMaterial({ map: marble().map, roughness: 0.22 });
}

function latheGeo(profile: [number, number][]) {
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 32);
}

/** Soft cushion: a subdivided box pushed toward a pillow shape. */
function pillowGeo(w: number, h: number, d: number) {
  const geo = new THREE.BoxGeometry(1, 1, 1, 12, 12, 6);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 2, y = p.getY(i) * 2, z = p.getZ(i) * 2;
    const puff = (1 - x * x) * (1 - y * y);
    const corner = 1 - 0.18 * (x * x * y * y);
    p.setXYZ(i, (x * w) / 2 * corner, (y * h) / 2 * corner, (z * d) / 2 * Math.max(0.15, puff));
  }
  geo.computeVertexNormals();
  return geo;
}

/** A blanket/duvet lying on a surface with soft wrinkles and a hanging edge. */
function drapeGeo(w: number, l: number, thick: number, hang = 0.18) {
  const geo = new THREE.BoxGeometry(w, thick, l, 28, 2, 28);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ex = Math.max(0, Math.abs(x) - (w / 2 - hang)) / hang;
    const wr = Math.sin(x * 23 + z * 7) * 0.006 + Math.sin(z * 17 - x * 5) * 0.005;
    const drop = ex > 0 ? -Math.sin(Math.min(1, ex) * Math.PI / 2) * hang * 1.1 : 0;
    const nx = ex > 0 ? Math.sign(x) * (w / 2 - hang + hang * 0.35 * Math.min(1, ex) + (y > 0 ? thick * 0.5 : 0)) : x;
    p.setXYZ(i, nx, y + drop + wr, z);
  }
  geo.computeVertexNormals();
  return geo;
}

export function mugMesh(color = '#e9b7a4') {
  const g = new THREE.Group();
  const mat = std(color, 0.35);
  const body = new THREE.Mesh(latheGeo([[0, 0], [0.036, 0], [0.04, 0.005], [0.04, 0.09], [0.036, 0.09], [0.034, 0.012], [0, 0.012]]), mat);
  g.add(body);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 8, 16, Math.PI * 1.3), mat);
  handle.rotation.z = -Math.PI * 0.65;
  handle.position.set(0.045, 0.048, 0);
  g.add(handle);
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.034, 20), std('#4a2c1d', 0.2));
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.y = 0.075;
  g.add(coffee);
  g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  return g;
}
