import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { AvatarConfig } from '../types';
import { buildAvatar, AvatarQuality } from './avatar/AvatarFactory';
import { Character, Posture } from './anim/Character';
import { PROGRAMS, postureForSlot, ActionCtx, ActionOutput } from './anim/actions';
import { Apartment, WorldState, Quality } from './world/Apartment';
import { CameraRig, CameraMode } from './world/CameraRig';
import { Fx, Sfx } from './world/Fx';
import { makeProp, makeCake } from './world/Props';
import { WorldClient, ConnState } from './net/WorldClient';
import { FURNITURE, SLOTS, SPAWN, isWalkable, slotById, samplePath, pathLength, approachPoint, findPath, zoneAt, Slot } from './shared/layout';
import { INTERACTION_BY_ID, InteractionMeta, APPROACH_SPEED, approachDurationMs } from './shared/interactions';
import type { InteractionSession, NetPose, PeerInfo, ServerMsg } from './shared/protocol';

// The LoveVerse world runtime: owns the renderer, the apartment, both
// characters, the camera, the network client and the paired-interaction
// timeline. UI lives in React (components/world/LoveWorldView.tsx) and talks
// to the runtime through the small imperative API below plus `onUi`.

export interface Participant {
  userId: string;
  displayName: string;
  role: 'him' | 'her' | 'partner';
  avatar: AvatarConfig;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null> | string | null;
  set(key: string, value: string): Promise<void> | void;
}

export interface RuntimeOptions {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  canvas?: HTMLCanvasElement;
  width: number;
  height: number;
  pixelRatio: number;
  endFrame?: () => void;
  me: Participant;
  partner: Participant | null;
  coupleId: string;
  serverUrl: string | null;
  token?: string;
  demo: boolean;
  quality: Quality;
  avatarQuality: AvatarQuality;
  storage?: KeyValueStore;
  onUi: (ui: UiState) => void;
  onPhoto?: (dataUrl: string) => void;
}

export interface UiState {
  loading: { stage: string; progress: number } | null;
  error: string | null;
  conn: ConnState | 'local';
  connDetail?: string;
  meName: string;
  partner: { name: string; online: boolean } | null;
  zone: string;
  context: { id: string; label: string; icon: string } | null;
  offer: { sessionId: string; kind: string; label: string; icon: string; fromName: string; expiresAt: number } | null;
  pending: { sessionId: string; label: string; icon: string; expiresAt: number } | null;
  session: { sessionId: string; kind: string; label: string; icon: string; phase: 'approach' | 'action' | 'release'; leader: boolean } | null;
  toast: { id: number; text: string } | null;
  world: WorldState;
  stats: Record<string, number>;
  perf: { fps: number; frameMs: number; drawCalls: number; triangles: number; avatarBuildMs: number[] };
  camera: CameraMode;
  partnerTag: { x: number; y: number; visible: boolean } | null;
  expression: string;
  sound: boolean;
  serverTimeOffset: number;
  rtt: number;
}

interface ActiveSession {
  s: InteractionSession;
  meta: InteractionMeta;
  endedAt: number | null;
  local: boolean;
  fired: Record<string, Set<string>>;
  arrived: Record<string, number>;
  seated: Record<string, boolean>;
  stood: Record<string, boolean>;
  sideSign: number;
}

const WALK = 1.45;
const RUN = 3.0;
const SEND_MS = 66;
const PARTNER_GAP = 0.44;

function defaultAvatar(role: Participant['role']): AvatarConfig {
  return role === 'her'
    ? { skinColor: '#F1C7A5', hairStyle: 'wavy', hairColor: '#6B3A1E', eyeColor: '#2E7D5B', shirtColor: '#E98AA5', pantsColor: '#5B4A7A', accessory: 'none' }
    : { skinColor: '#E3B08A', hairStyle: 'short', hairColor: '#3B2414', eyeColor: '#4E3424', shirtColor: '#4A78B8', pantsColor: '#2C3E50', accessory: 'none' };
}

function sanitizeAvatar(a: unknown, role: Participant['role']): AvatarConfig {
  const base = defaultAvatar(role);
  if (!a || typeof a !== 'object') return base;
  return { ...base, ...(a as AvatarConfig) };
}

/**
 * Distance from `from` toward `to` until the line passes through a piece of
 * furniture taller than the line at that point, or null when clear. Uses the
 * shared layout footprints, so it costs a few hundred box tests, not raycasts.
 */
function cameraOcclusion(from: THREE.Vector3, to: THREE.Vector3): number | null {
  const len = from.distanceTo(to);
  const steps = Math.max(4, Math.ceil(len / 0.12));
  for (let i = 2; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t, z = from.z + (to.z - from.z) * t;
    for (const f of FURNITURE) {
      if (y > f.h) continue;
      const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
      const dx = x - f.x, dz = z - f.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) < f.w / 2 && Math.abs(lz) < f.d / 2) return len * t;
    }
  }
  return null;
}

export class WorldRuntime {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly rig: CameraRig;
  readonly apartment: Apartment;
  readonly fx = new Fx();
  readonly sfx = new Sfx();
  private opts: RuntimeOptions;
  private client: WorldClient | null = null;
  me: Character | null = null;
  partner: Character | null = null;
  private partnerId: string | null;
  private partnerName: string;
  private partnerOnline = false;
  private partnerAvatarKey = '';
  private myAvatarKey = '';
  private session: ActiveSession | null = null;
  private offer: UiState['offer'] = null;
  private pending: UiState['pending'] = null;
  private toast: UiState['toast'] = null;
  private toastId = 0;
  private stats: Record<string, number> = {};
  private expression = 'happy';
  private loading: UiState['loading'] = { stage: 'Preparing your home…', progress: 0.05 };
  private error: string | null = null;
  private conn: UiState['conn'] = 'connecting';
  private connDetail = '';
  private disposed = false;
  private raf = 0;
  private last = 0;
  private move = new THREE.Vector2();
  private keys = new Set<string>();
  private running = false;
  private myVel = new THREE.Vector3();
  private lastSend = 0;
  private lastSentKey = '';
  private uiTimer = 0;
  private lastUiKey = '';
  private props: Record<string, Record<'l' | 'r', THREE.Object3D | null>> = {};
  private cake: THREE.Object3D | null = null;
  private frames = 0;
  private fpsT = 0;
  private fps = 0;
  private frameMs = 0;
  private buildMs: number[] = [];
  private photoQueued = false;
  private reqSeq = 0;
  private waterT = 0;
  private flash = 0;

  constructor(opts: RuntimeOptions) {
    this.opts = opts;
    this.partnerId = opts.partner?.userId || null;
    this.partnerName = opts.partner?.displayName || 'Partner';
    const canvas = opts.canvas || ({
      width: opts.width, height: opts.height, style: {}, addEventListener: () => {}, removeEventListener: () => {},
      clientWidth: opts.width, clientHeight: opts.height, getContext: () => opts.gl,
    } as unknown as HTMLCanvasElement);
    this.renderer = new THREE.WebGLRenderer({ canvas, context: opts.gl as WebGL2RenderingContext, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(opts.pixelRatio);
    this.renderer.setSize(opts.width, opts.height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = opts.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environmentIntensity = 0.35;
    this.scene.background = new THREE.Color('#1b1720');

    this.rig = new CameraRig(opts.width / Math.max(1, opts.height));
    this.rig.blocked = cameraOcclusion;
    this.apartment = new Apartment(opts.quality);
    this.scene.add(this.apartment.group, this.fx.group);
    this.apartment.applyWorld({ preset: 'golden' });
    this.start();
  }

  // ================================================================ startup
  private async start() {
    try {
      // restore the offline cache first so the room never flashes defaults
      const cached = await this.opts.storage?.get(`lv-world:${this.opts.coupleId}`);
      if (cached) {
        try {
          const c = JSON.parse(cached);
          if (c.world) this.apartment.applyWorld(c.world);
          if (c.stats) this.stats = c.stats;
        } catch {
          /* ignore corrupt cache */
        }
      }
      this.loop(); // render the empty apartment while avatars build
      this.setLoading('Sculpting your avatar…', 0.2);
      this.me = await this.makeCharacter(this.opts.me.avatar, this.opts.me.role);
      this.myAvatarKey = JSON.stringify(this.opts.me.avatar);
      const sp = SPAWN[this.opts.me.role] || SPAWN.partner;
      const cachedPose = await this.opts.storage?.get(`lv-pose:${this.opts.coupleId}:${this.opts.me.userId}`);
      let placed = false;
      if (cachedPose) {
        try {
          const p = JSON.parse(cachedPose) as NetPose;
          if (isWalkable(p.x, p.z)) {
            this.me.place(p.x, p.z, p.yaw);
            placed = true;
          }
        } catch {
          /* ignore */
        }
      }
      if (!placed) this.me.place(sp.x, sp.z, sp.yaw);
      this.scene.add(this.me.root);
      this.rig.snap(this.me);
      if (this.opts.partner) {
        this.setLoading(`Sculpting ${this.opts.partner.displayName}…`, 0.6);
        await this.ensurePartner(this.opts.partner.avatar, this.opts.partner.role);
      }
      this.setLoading('Connecting to your shared world…', 0.9);
      this.connect();
      this.loading = null;
      this.emitUi(true);
    } catch (e) {
      this.error = `Could not start the 3D world: ${(e as Error).message}`;
      this.loading = null;
      this.emitUi(true);
    }
  }

  private setLoading(stage: string, progress: number) {
    this.loading = { stage, progress };
    this.emitUi(true);
  }

  private async makeCharacter(cfg: AvatarConfig, role: Participant['role']) {
    const av = await buildAvatar(sanitizeAvatar(cfg, role), this.opts.avatarQuality);
    this.buildMs.push(Math.round(av.stats.buildMs));
    const ch = new Character(av);
    ch.expression = 'happy';
    return ch;
  }

  private async ensurePartner(cfg: unknown, role: Participant['role']) {
    const key = JSON.stringify(cfg || {});
    if (this.partner && key === this.partnerAvatarKey) return;
    this.partnerAvatarKey = key;
    const ch = await this.makeCharacter(cfg as AvatarConfig, role);
    if (this.disposed) return;
    if (this.partner) {
      ch.place(this.partner.pos.x, this.partner.pos.z, this.partner.yaw);
      this.scene.remove(this.partner.root);
      this.partner.avatar.dispose();
    } else {
      const sp = SPAWN[role] || SPAWN.partner;
      ch.place(sp.x, sp.z, sp.yaw);
    }
    this.partner = ch;
    this.scene.add(ch.root);
  }

  private connect() {
    const url = this.opts.serverUrl;
    if (!url) {
      this.conn = 'local';
      this.connDetail = 'No world server configured — this space runs on this device only.';
      return;
    }
    this.client = new WorldClient({
      url,
      coupleId: this.opts.coupleId,
      userId: this.opts.me.userId,
      displayName: this.opts.me.displayName,
      role: this.opts.me.role,
      avatar: this.opts.me.avatar as unknown as Record<string, unknown>,
      token: this.opts.token,
      demo: this.opts.demo,
      onMessage: (m) => this.onMessage(m),
      onState: (s, d) => {
        this.conn = s;
        this.connDetail = d || '';
        if (s !== 'online') this.partnerOnline = false;
        this.emitUi(true);
      },
    });
  }

  // ================================================================ network
  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'welcome': {
        this.apartment.applyWorld(m.world as unknown as WorldState);
        this.stats = m.stats || {};
        if (m.you.pose && this.me && isWalkable(m.you.pose.x, m.you.pose.z) && !this.session) this.me.place(m.you.pose.x, m.you.pose.z, m.you.pose.yaw);
        for (const p of m.peers) this.onPeer(p);
        if (m.session) this.beginSession(m.session, false);
        this.sfx.setMusic(!!(m.world as unknown as WorldState).music);
        this.cache();
        break;
      }
      case 'peer':
        this.onPeer(m.peer);
        break;
      case 'peer_left':
        if (m.userId === this.partnerId) {
          this.partnerOnline = false;
          this.say(`${this.partnerName} left the world`);
        }
        break;
      case 'peer_state':
        if (m.userId === this.partnerId && m.pose.expr && this.partner) this.partner.expression = m.pose.expr;
        break;
      case 'correct':
        if (this.me && !this.session) {
          this.me.place(m.pose.x, m.pose.z, m.pose.yaw);
          this.myVel.set(0, 0, 0);
        }
        break;
      case 'offer': {
        const meta = INTERACTION_BY_ID[m.kind];
        if (!meta) break;
        this.offer = { sessionId: m.sessionId, kind: m.kind, label: meta.label, icon: meta.icon, fromName: this.partnerName, expiresAt: m.expiresAt };
        this.sfx.play('chime');
        break;
      }
      case 'pending': {
        const meta = INTERACTION_BY_ID[m.kind];
        this.pending = { sessionId: m.sessionId, label: meta?.label || m.kind, icon: meta?.icon || '💞', expiresAt: m.expiresAt };
        break;
      }
      case 'start':
        if (this.offer?.sessionId === m.session.sessionId) this.offer = null;
        if (this.pending?.sessionId === m.session.sessionId) this.pending = null;
        this.beginSession(m.session, false);
        break;
      case 'end':
        if (this.offer?.sessionId === m.sessionId) this.offer = null;
        if (this.pending?.sessionId === m.sessionId) {
          this.pending = null;
          if (m.reason === 'declined') this.say(`${this.partnerName} said "maybe later" 💭`);
          else if (m.reason === 'timeout') this.say(`${this.partnerName} didn't answer in time`);
        }
        if (this.session && this.session.s.sessionId === m.sessionId) this.endSession();
        break;
      case 'denied':
        this.pending = null;
        this.say(m.reason);
        break;
      case 'world':
        this.apartment.applyWorld({ [m.key]: m.value } as Partial<WorldState> as WorldState);
        if (m.key === 'music') this.sfx.setMusic(!!m.value);
        this.cache();
        break;
      case 'react': {
        const ch = m.userId === this.opts.me.userId ? this.me : m.userId === this.partnerId ? this.partner : null;
        if (ch) this.fx.emit('hearts', ch.bonePos('head').add(new THREE.Vector3(0, 0.25, 0)));
        this.sfx.play('pop');
        break;
      }
      case 'stats':
        this.stats = m.stats;
        this.cache();
        break;
      case 'error':
        this.say(m.message);
        break;
    }
    this.emitUi(true);
  }

  private onPeer(p: PeerInfo) {
    if (p.userId === this.opts.me.userId) return;
    const wasOnline = this.partnerOnline;
    this.partnerId = p.userId;
    this.partnerName = p.displayName || this.partnerName;
    this.partnerOnline = p.online;
    if (p.online && !wasOnline) {
      this.say(`${this.partnerName} is here 💞`);
      this.sfx.play('soft');
    }
    const cfg = p.avatar && Object.keys(p.avatar).length ? p.avatar : this.opts.partner?.avatar || defaultAvatar(p.role);
    this.ensurePartner(cfg, p.role).then(() => {
      if (this.partner && p.pose && !this.session) this.partner.place(p.pose.x, p.pose.z, p.pose.yaw);
    });
  }

  private now() {
    return this.client && this.client.state === 'online' ? this.client.now() : Date.now();
  }

  private online() {
    return !!this.client && this.client.state === 'online';
  }

  private cache() {
    this.opts.storage?.set(`lv-world:${this.opts.coupleId}`, JSON.stringify({ world: this.apartment.state, stats: this.stats }));
  }

  // ============================================================ public API
  setMove(x: number, y: number) {
    this.move.set(x, y);
  }
  setKey(code: string, down: boolean) {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
    this.running = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }
  orbit(dx: number, dy: number) {
    this.rig.orbit(dx, dy);
  }
  zoom(d: number) {
    this.rig.zoom(d);
  }
  setCameraMode(m: CameraMode) {
    this.rig.mode = m;
    this.emitUi(true);
  }
  setSound(on: boolean) {
    this.sfx.enabled = on;
    if (!on) this.sfx.setMusic(false);
    else this.sfx.setMusic(!!this.apartment.state.music);
    this.emitUi(true);
  }
  unlockAudio() {
    this.sfx.unlock();
  }
  setExpression(e: string) {
    this.expression = e;
    if (this.me) this.me.expression = e;
    this.emitUi(true);
  }
  react(emoji: string) {
    if (this.online()) this.client!.send({ t: 'react', emoji });
    else if (this.me) {
      this.fx.emit('hearts', this.me.bonePos('head').add(new THREE.Vector3(0, 0.25, 0)));
      this.sfx.play('pop');
    }
  }

  setWorld(key: keyof WorldState, value: unknown) {
    if (this.online()) {
      this.client!.send({ t: 'world', key, value });
    } else {
      this.apartment.applyWorld({ [key]: value } as unknown as WorldState);
      if (key === 'music') this.sfx.setMusic(!!value);
      this.cache();
      this.emitUi(true);
    }
    this.sfx.play('tick');
  }

  interact(kind: string) {
    const meta = INTERACTION_BY_ID[kind];
    if (!meta || !this.me) return;
    this.sfx.unlock();
    if (this.session && !this.session.local && this.session.meta.paired) {
      this.say('Finish the current moment first');
      return;
    }
    if (this.online()) {
      this.client!.send({ t: 'interact', reqId: `r${++this.reqSeq}`, kind });
      return;
    }
    if (meta.paired) {
      this.say(this.conn === 'local' ? 'Couple interactions need the world server — start it with start-loveverse.cmd' : `${this.partnerName} isn't connected right now`);
      return;
    }
    const plan = this.planLocal(meta);
    if (typeof plan === 'string') this.say(plan);
    else this.beginSession(plan, true);
  }

  respond(accept: boolean) {
    if (!this.offer || !this.client) return;
    this.client.send({ t: 'respond', sessionId: this.offer.sessionId, accept });
    this.offer = null;
    this.emitUi(true);
  }

  cancel() {
    if (this.pending && this.client) {
      this.client.send({ t: 'cancel', sessionId: this.pending.sessionId });
      this.pending = null;
    }
    if (!this.session) return;
    if (this.session.local) this.endSession();
    else this.client?.send({ t: 'cancel', sessionId: this.session.s.sessionId });
    this.emitUi(true);
  }

  contextAction() {
    const c = this.contextOf();
    if (c) c.run();
  }

  async updateAvatar(cfg: AvatarConfig) {
    const key = JSON.stringify(cfg);
    if (key === this.myAvatarKey || !this.me) return;
    this.myAvatarKey = key;
    this.opts.me.avatar = cfg;
    this.setLoading('Updating your look…', 0.5);
    const ch = await this.makeCharacter(cfg, this.opts.me.role);
    ch.place(this.me.pos.x, this.me.pos.z, this.me.yaw);
    ch.expression = this.expression;
    this.scene.remove(this.me.root);
    this.me.avatar.dispose();
    this.me = ch;
    this.scene.add(ch.root);
    this.loading = null;
    this.client?.send({ t: 'avatar', avatar: cfg as unknown as Record<string, unknown> });
    this.emitUi(true);
  }

  takePhoto() {
    this.photoQueued = true;
  }

  resize(width: number, height: number, pixelRatio?: number) {
    if (pixelRatio) this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.rig.camera.aspect = width / Math.max(1, height);
    this.rig.camera.updateProjectionMatrix();
    this.opts.width = width;
    this.opts.height = height;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.client?.close();
    this.sfx.setMusic(false);
    this.me?.avatar.dispose();
    this.partner?.avatar.dispose();
    this.apartment.dispose();
    this.renderer.dispose();
  }

  // ============================================================== sessions
  private planLocal(meta: InteractionMeta): InteractionSession | string {
    const me = this.me!;
    const now = Date.now();
    const uid = this.opts.me.userId;
    const a = { x: me.pos.x, z: me.pos.z, yaw: me.yaw };
    let anchor = { ...a } as { x: number; z: number; yaw: number; slot?: string };
    let path: [number, number][] = [[a.x, a.z]];
    if (meta.formation === 'slot') {
      const taken = new Set<string>();
      const opts = (meta.slots || []).map((s) => slotById(s[0])!).filter((s) => s && !taken.has(s.id));
      if (!opts.length) return 'That spot is taken.';
      opts.sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z));
      const slot = opts[0];
      anchor = { x: slot.x, z: slot.z, yaw: slot.yaw, slot: slot.id };
      const ap = approachPoint(slot);
      path = findPath(a.x, a.z, ap.x, ap.z);
      if (!path.length) path = [[a.x, a.z], [ap.x, ap.z]];
    }
    const startAt = now + 50;
    const approach = meta.formation === 'solo' ? 250 : approachDurationMs(pathLength(path), 0) + 900;
    const actionAt = startAt + approach;
    return {
      sessionId: `local-${now}`, kind: meta.id, initiator: uid, receiver: null, startAt, actionAt,
      endAt: meta.duration > 0 ? actionAt + meta.duration * 1000 : null,
      anchors: { [uid]: anchor }, paths: { [uid]: path }, starts: { [uid]: a },
    };
  }

  private beginSession(s: InteractionSession, local: boolean) {
    const meta = INTERACTION_BY_ID[s.kind];
    if (!meta) return;
    if (this.session) this.finishChars(); // replaced (server cancels the old one first)
    // which side of the leader the follower walks on (hand in hand)
    let sideSign = 1;
    if (s.receiver && s.anchors[s.initiator] && s.anchors[s.receiver]) {
      const A = s.anchors[s.initiator], B = s.anchors[s.receiver];
      const rx = -Math.cos(A.yaw), rz = Math.sin(A.yaw);
      sideSign = (B.x - A.x) * rx + (B.z - A.z) * rz >= 0 ? 1 : -1;
    }
    this.session = { s, meta, endedAt: null, local, fired: {}, arrived: {}, seated: {}, stood: {}, sideSign };
    this.myVel.set(0, 0, 0);
    this.rig.setShot(meta.camera === 'follow' ? null : meta.camera);
    if (meta.id === 'cut_cake' && !this.cake) {
      this.cake = makeCake();
      this.cake.position.copy(this.apartment.anchors.table).setY(0.765);
      this.scene.add(this.cake);
    }
    if (local && meta.world) for (const [k, v] of Object.entries(meta.world)) this.apartment.applyWorld({ [k]: v } as unknown as WorldState);
    this.emitUi(true);
  }

  private endSession() {
    if (!this.session || this.session.endedAt !== null) return;
    this.session.endedAt = this.now();
    if (this.session.meta.stat && this.session.local) {
      // local-only sessions are not counted: stats are server-authoritative
    }
    this.emitUi(true);
  }

  /** Immediately clears session state from both characters. */
  private finishChars() {
    const sess = this.session;
    if (!sess) return;
    for (const [uid, ch] of this.participants()) {
      if (!sess.s.anchors[uid]) continue;
      ch.action = null;
      if (ch.posture !== 'stand') {
        ch.setPosture('stand', null, 0.9);
        const slot = sess.s.anchors[uid].slot ? slotById(sess.s.anchors[uid].slot!) : null;
        if (slot) {
          const ap = approachPoint(slot);
          ch.place(ap.x, ap.z, slot.yaw);
        }
      }
      ch.lieSide = 0;
      this.setProps(uid, ch, {});
    }
    if (this.cake) {
      this.scene.remove(this.cake);
      this.cake = null;
    }
    this.session = null;
    this.rig.setShot(null);
  }

  private participants(): [string, Character][] {
    const out: [string, Character][] = [];
    if (this.me) out.push([this.opts.me.userId, this.me]);
    if (this.partner && this.partnerId) out.push([this.partnerId, this.partner]);
    return out;
  }

  /** Drives one character from the shared session timeline. Returns true if it controlled the character. */
  private driveSession(uid: string, ch: Character, now: number, dt: number): boolean {
    const sess = this.session!;
    const s = sess.s;
    const anchor = s.anchors[uid];
    if (!anchor) return false;
    const meta = sess.meta;
    const role: 'initiator' | 'receiver' = s.initiator === uid ? 'initiator' : 'receiver';
    const path = s.paths[uid] && s.paths[uid].length ? s.paths[uid] : [[anchor.x, anchor.z] as [number, number]];
    const L = pathLength(path);
    const t = now - s.startAt;
    const slot: Slot | undefined = anchor.slot ? slotById(anchor.slot) : undefined;
    const walkMs = (L / APPROACH_SPEED) * 1000;
    const rel = sess.endedAt !== null ? Math.min(1, (now - sess.endedAt) / 1000) : 0;
    const partnerUid = role === 'initiator' ? s.receiver : s.initiator;
    const partnerCh = partnerUid ? this.participants().find(([u]) => u === partnerUid)?.[1] || null : null;

    // ---- release: stand up / walk out of the seat
    if (sess.endedAt !== null) {
      if (sess.seated[uid] && !sess.stood[uid]) {
        sess.stood[uid] = true;
        ch.setPosture('stand', null, 0.9);
        ch.lieSide = 0;
      }
      if (sess.seated[uid] && slot) {
        const ap = approachPoint(slot);
        ch.pos.x += (ap.x - ch.pos.x) * Math.min(1, dt * 3);
        ch.pos.z += (ap.z - ch.pos.z) * Math.min(1, dt * 3);
      }
    } else if (t < 0) {
      return true;
    } else if (t < walkMs && L > 0.02 && !sess.seated[uid]) {
      // ---- approach along the server path
      const [x, z, h] = samplePath(path, (APPROACH_SPEED * t) / 1000);
      const k = t < 350 ? Math.min(1, dt * 8) : 1;
      ch.pos.x += (x - ch.pos.x) * k;
      ch.pos.z += (z - ch.pos.z) * k;
      ch.turnToward(h, dt, 10);
    } else {
      if (sess.arrived[uid] === undefined) sess.arrived[uid] = now;
      const since = now - sess.arrived[uid];
      if (slot && slot.pose !== 'stand') {
        const posture: Posture = postureForSlot(slot.pose, slot.surface);
        const faceYaw = slot.pose === 'lie' ? slot.yaw + Math.PI : slot.yaw;
        if (!sess.seated[uid]) {
          ch.turnToward(faceYaw, dt, 9);
          if (since > 280) {
            sess.seated[uid] = true;
            // roll onto the side that faces the partner's slot. With the body
            // tipped back, a positive roll turns the chest toward the root's
            // local +X, i.e. world (cos yaw, -sin yaw).
            let side = 0;
            if (slot.pose === 'lie' && meta.paired) {
              const other = Object.entries(sess.s.anchors).find(([id]) => id !== uid)?.[1];
              const os = other?.slot ? slotById(other.slot) : null;
              if (os) {
                const d = Math.cos(faceYaw) * (os.x - slot.x) - Math.sin(faceYaw) * (os.z - slot.z);
                side = d >= 0 ? 1 : -1;
              }
            }
            ch.lieSide = side;
            ch.setPosture(posture, { x: slot.x, z: slot.z, yaw: slot.yaw, surface: slot.surface }, 1.0);
          }
        } else {
          ch.pos.x += (slot.x - ch.pos.x) * Math.min(1, dt * 2.5);
          ch.pos.z += (slot.z - ch.pos.z) * Math.min(1, dt * 2.5);
          ch.turnToward(faceYaw, dt, 9);
        }
      } else if (meta.formation !== 'solo') {
        ch.pos.x += (anchor.x - ch.pos.x) * Math.min(1, dt * 4);
        ch.pos.z += (anchor.z - ch.pos.z) * Math.min(1, dt * 4);
        ch.turnToward(anchor.yaw, dt, 8);
      }
    }

    // ---- the action itself (shared clock: both clients compute the same t)
    if (now >= s.actionAt) {
      const at = (now - s.actionAt) / 1000;
      const program = PROGRAMS[meta.id];
      // walking hand in hand: the initiator leads, the follower keeps formation
      if (meta.mobile && sess.endedAt === null && role === 'receiver' && partnerCh) {
        const lr = partnerCh.right();
        const tx = partnerCh.pos.x + lr.x * sess.sideSign * (meta.distance || 0.5);
        const tz = partnerCh.pos.z + lr.z * sess.sideSign * (meta.distance || 0.5);
        if (isWalkable(tx, tz, 0.15)) {
          ch.pos.x += (tx - ch.pos.x) * Math.min(1, dt * 8);
          ch.pos.z += (tz - ch.pos.z) * Math.min(1, dt * 8);
        }
        ch.turnToward(partnerCh.yaw, dt, 8);
      }
      if (program) {
        const pAnchor = partnerUid ? s.anchors[partnerUid] || null : null;
        const ctx: ActionCtx = {
          meta, role, t: at, dur: meta.duration, release: rel, self: ch, partner: partnerCh, anchor, partnerAnchor: pAnchor,
          world: {
            tv: this.apartment.anchors.tv, window: this.apartment.anchors.window, table: this.apartment.anchors.table,
            counter: this.apartment.anchors.counter,
            plant: slot?.id === 'plant_bed' ? this.apartment.anchors.plantBed : this.apartment.anchors.plant,
            fire: this.apartment.anchors.fire,
          },
        };
        let out: ActionOutput | null = null;
        try {
          if (!meta.paired || partnerCh || meta.formation === 'slot' || meta.formation === 'solo') out = program(ctx);
        } catch {
          out = null; // a missing partner bone mid-rebuild should never crash the frame
        }
        if (out) {
          ch.action = out;
          if (out.root && sess.endedAt === null) {
            ch.pos.x += (out.root.x - ch.pos.x) * Math.min(1, dt * 10);
            ch.pos.z += (out.root.z - ch.pos.z) * Math.min(1, dt * 10);
            ch.turnToward(out.root.yaw, dt, 14);
          }
          this.setProps(uid, ch, out.props || {});
          this.fireEvents(uid, ch, partnerCh, out.events || [], meta, at);
        }
      }
      // paired "contact" moments (one-shot)
      if (sess.endedAt === null && role === 'initiator') this.contactMoments(uid, ch, partnerCh, meta, at);
    } else {
      ch.action = null;
    }

    if (sess.endedAt !== null && rel >= 1) return false;
    return true;
  }

  private fireEvents(uid: string, ch: Character, partner: Character | null, events: string[], meta: InteractionMeta, t: number) {
    const fired = (this.session!.fired[uid] ||= new Set());
    for (const e of events) {
      if (e === 'water') {
        this.waterT += 1 / 60;
        if (this.waterT > 0.08) {
          this.waterT = 0;
          const can = this.props[uid]?.r;
          if (can) this.fx.emit('water', can.getWorldPosition(new THREE.Vector3()).add(ch.forward().multiplyScalar(0.18)));
        }
        continue;
      }
      if (fired.has(e)) continue;
      fired.add(e);
      const head = ch.bonePos('head');
      if (e === 'impact' || e === 'bump') {
        const p = ch.bonePos('hand_r');
        this.fx.emit('sparkle', p);
        this.sfx.play(e === 'impact' ? 'clap' : 'pop');
        this.rig.kick(0.6);
      } else if (e === 'heart') {
        const dir = partner ? partner.bonePos('head').sub(head).normalize() : ch.forward();
        this.fx.emit('heart', ch.mouthPos().addScaledVector(ch.forward(), 0.2), dir);
        this.sfx.play('kiss');
      } else if (e === 'hearts' || e === 'receive') {
        this.fx.emit('hearts', head.add(new THREE.Vector3(0, 0.15, 0)));
        this.sfx.play('chime');
      } else if (e === 'confetti') {
        this.fx.emit('confetti', head.add(new THREE.Vector3(0, 0.3, 0)));
        this.sfx.play('chime');
      } else if (e === 'shutter') {
        if (uid === this.opts.me.userId) this.photoQueued = true;
        this.flash = 1;
        this.sfx.play('shutter');
      } else if (e === 'swap' || e === 'cut') {
        this.fx.emit('sparkle', ch.bonePos('hand_r'));
        this.sfx.play('pop');
      }
    }
    void meta;
    void t;
  }

  private contactMoments(uid: string, ch: Character, partner: Character | null, meta: InteractionMeta, t: number) {
    const fired = (this.session!.fired[`${uid}:contact`] ||= new Set());
    const once = (key: string, at: number, fn: () => void) => {
      if (t >= at && !fired.has(key)) {
        fired.add(key);
        fn();
      }
    };
    if (meta.stat === 'kisses' && meta.paired) {
      once('kiss', 1.3, () => {
        const p = partner ? ch.mouthPos().lerp(partner.mouthPos(), 0.5) : ch.mouthPos();
        this.fx.emit('hearts', p.add(new THREE.Vector3(0, 0.12, 0)));
        this.sfx.play('kiss');
      });
    }
    if (meta.stat === 'hugs') once('hug', 1.0, () => this.sfx.play('soft'));
    if (meta.id === 'couple_dance' || meta.id === 'spin_partner') once('dance', 0.2, () => this.sfx.play('whoosh'));
  }

  private setProps(uid: string, ch: Character, want: Partial<Record<'l' | 'r', string | null>>) {
    const cur = (this.props[uid] ||= { l: null, r: null });
    for (const side of ['l', 'r'] as const) {
      const id = want[side] ?? null;
      const have = cur[side];
      if ((have?.name || null) !== (id ? `prop_${id}` : null)) {
        if (have) this.scene.remove(have);
        cur[side] = id ? makeProp(id) : null;
        if (cur[side]) this.scene.add(cur[side]!);
      }
      const prop = cur[side];
      if (prop) {
        // palm centre: along the hand bone's finger direction, slightly off the palm
        const hand = ch.b(`hand_${side}`);
        const rig = ch.avatar.rig;
        const dir = new THREE.Vector3(...(rig.armDir[side] as [number, number, number]));
        const n = new THREE.Vector3(...(rig.palmNormal[side] as [number, number, number]));
        const local = dir.multiplyScalar(0.075 * ch.avatar.spec.s).addScaledVector(n, 0.03);
        prop.position.copy(local.applyMatrix4(hand.matrixWorld));
        prop.rotation.set(0, ch.yaw, 0);
      }
    }
  }

  // ================================================================ context
  private contextOf(): { id: string; label: string; icon: string; run: () => void } | null {
    const me = this.me;
    if (!me) return null;
    const sess = this.session;
    const myId = this.opts.me.userId;
    if (sess && sess.endedAt === null && sess.s.anchors[myId]) {
      const meta = sess.meta;
      const verb = meta.formation === 'slot' || meta.formation === 'slots' ? (meta.id === 'lie_down' || meta.id === 'sleep_beside' ? 'Get up' : 'Stand up') : 'Stop';
      return { id: 'stop', label: verb, icon: '✋', run: () => this.cancel() };
    }
    const p = me.pos;
    const near = (x: number, z: number, r: number) => Math.hypot(p.x - x, p.z - z) < r;
    const st = this.apartment.state;
    // partner first: the most important thing in the room
    if (this.partner && this.partnerOnline && this.partner.pos.distanceTo(p) < 1.6) {
      return { id: 'hug', label: `Hug ${this.partnerName.replace(/[^\p{L}\s]/gu, '').trim() || 'partner'}`, icon: '🤗', run: () => this.interact('hug') };
    }
    const cands: { d: number; id: string; label: string; icon: string; run: () => void }[] = [];
    const add = (d: number, id: string, label: string, icon: string, run: () => void) => cands.push({ d, id, label, icon, run });
    for (const slot of SLOTS) {
      if (slot.pose === 'stand') continue;
      const ap = approachPoint(slot);
      const d = Math.hypot(p.x - ap.x, p.z - ap.z);
      if (d < 0.9) {
        if (slot.pose === 'lie') add(d + 0.05, 'lie_down', 'Lie down', '🛏️', () => this.interact('lie_down'));
        else if (slot.surface > 0.1) add(d, 'sit', 'Sit', '🪑', () => this.interact('sit'));
      }
    }
    const f = (id: string) => FURNITURE.find((x) => x.id === id)!;
    const fl = f('floor_lamp');
    if (near(fl.x, fl.z, 1.0)) add(0.5, 'floor_lamp', st.floor_lamp ? 'Lamp off' : 'Lamp on', '💡', () => this.setWorld('floor_lamp', !st.floor_lamp));
    for (const ns of ['nightstand_l', 'nightstand_r']) {
      const n = f(ns);
      if (near(n.x, n.z, 1.1)) add(0.55, 'bedside', st.bedside_lamps ? 'Bedside lamps off' : 'Bedside lamps on', '🛋️', () => this.setWorld('bedside_lamps', !st.bedside_lamps));
    }
    const fp = f('fireplace');
    if (near(fp.x, fp.z, 1.5)) add(0.6, 'fireplace', st.fireplace ? 'Put out the fire' : 'Light the fire', '🔥', () => this.setWorld('fireplace', !st.fireplace));
    if (near(-2.3, -0.1, 1.6)) add(0.9, 'tv', st.tv ? 'TV off' : 'TV on', '📺', () => this.setWorld('tv', !st.tv));
    if (near(-0.75, -2.9, 1.2)) add(0.7, 'curtains', st.curtains === 'closed' ? 'Open curtains' : 'Close curtains', '🪟', () => this.setWorld('curtains', st.curtains === 'closed' ? 'open' : 'closed'));
    if (near(0.25, 3.1, 1.1)) add(0.6, 'door', st.door ? 'Close the door' : 'Open the door', '🚪', () => this.setWorld('door', !st.door));
    if (near(-2.95, 2.7, 1.3)) add(0.8, 'stove', st.stove ? 'Stove off' : 'Make tea', '🫖', () => this.setWorld('stove', !st.stove));
    for (const pid of ['plant_big', 'plant_bed']) {
      const pl = f(pid);
      if (near(pl.x, pl.z, 1.2)) add(0.65, 'water_plants', 'Water the plant', '🪴', () => this.interact('water_plants'));
    }
    const bs = f('bookshelf');
    if (near(bs.x, bs.z + 0.6, 1.0)) add(0.7, 'read_book', 'Read a book', '📖', () => this.interact('read_book'));
    if (!cands.length) return null;
    cands.sort((a, b) => a.d - b.d);
    return cands[0];
  }

  // ================================================================== frame
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const t0 = (globalThis.performance || Date).now();
    const dt = this.last ? Math.min(0.05, (t0 - this.last) / 1000) : 1 / 60;
    this.last = t0;
    try {
      this.step(dt);
      this.renderer.render(this.scene, this.rig.camera);
      if (this.photoQueued) this.capturePhoto();
      this.opts.endFrame?.();
    } catch (e) {
      if (!this.error) {
        this.error = `Rendering error: ${(e as Error).message}`;
        this.emitUi(true);
        // keep the stack for the developer console
        console.error(e);
      }
    }
    const t1 = (globalThis.performance || Date).now();
    this.frameMs = this.frameMs * 0.95 + (t1 - t0) * 0.05;
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 1) {
      this.fps = Math.round(this.frames / this.fpsT);
      this.frames = 0;
      this.fpsT = 0;
    }
  };

  private step(dt: number) {
    const now = this.now();
    const myId = this.opts.me.userId;
    let meDriven = false;
    let partnerDriven = false;
    const sess = this.session;
    if (sess) {
      // local sessions end on their own clock; server sessions wait for 'end'
      if (sess.local && sess.s.endAt && now > sess.s.endAt && sess.endedAt === null) this.endSession();
      if (this.me && sess.s.anchors[myId]) meDriven = this.driveSession(myId, this.me, now, dt);
      if (this.partner && this.partnerId && sess.s.anchors[this.partnerId]) partnerDriven = this.driveSession(this.partnerId, this.partner, now, dt);
      const anyone = Object.keys(sess.s.anchors).some((u) => (u === myId ? meDriven : u === this.partnerId ? partnerDriven : false));
      if (sess.endedAt !== null && !anyone) this.finishChars();
    }

    // ---- local movement
    const me = this.me;
    if (me) {
      const input = this.readInput();
      const mobileLeader = sess && sess.meta.mobile && sess.s.initiator === myId && now >= sess.s.actionAt && sess.endedAt === null;
      if (!meDriven || mobileLeader) this.moveMe(dt, input);
      else if (input.length() > 0.6 && sess && sess.endedAt === null) {
        // walking away ends the moment (receiver of a hand-hold follows instead)
        const follower = sess.meta.mobile && sess.s.receiver === myId;
        if (!follower && now > sess.s.actionAt) this.cancel();
      }
      if (!meDriven) me.action = null;
      me.lookTarget = this.partner && this.partner.pos.distanceTo(me.pos) < 3.2 ? this.partner.eyePos() : null;
      me.expression = me.action ? me.expression : this.expression;
      me.update(dt);
    }

    // ---- partner from snapshots
    const partner = this.partner;
    if (partner) {
      if (!partnerDriven) {
        partner.action = null;
        const snap = this.partnerId && this.client ? this.client.sample(this.partnerId) : null;
        if (snap && this.partnerOnline) {
          const dx = snap.x - partner.pos.x, dz = snap.z - partner.pos.z;
          if (Math.hypot(dx, dz) > 2.5) partner.place(snap.x, snap.z, snap.yaw);
          else {
            partner.pos.x = snap.x;
            partner.pos.z = snap.z;
            partner.turnToward(snap.yaw, dt, 14);
          }
        }
      }
      partner.lookTarget = me && me.pos.distanceTo(partner.pos) < 3.2 ? me.eyePos() : null;
      partner.update(dt);
    }

    // ---- world, fx, camera
    this.apartment.update(dt, this.renderer, this.scene);
    this.fx.update(dt);
    if (me) this.rig.update(dt, me, this.partner ? { pos: this.partner.pos, yaw: this.partner.yaw, height: this.partner.height } : null);
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 3);
      this.renderer.toneMappingExposure += this.flash * 0.8;
    }

    // ---- network + cache
    if (me && this.online() && now - this.lastSend > SEND_MS) {
      const mode: NetPose['mode'] = meDriven ? 'action' : 'free';
      const pose: NetPose = {
        x: +me.pos.x.toFixed(3), z: +me.pos.z.toFixed(3), yaw: +me.yaw.toFixed(3), vx: +me.vel.x.toFixed(2), vz: +me.vel.z.toFixed(2),
        mode, slot: sess?.s.anchors[myId]?.slot || null, expr: this.expression,
      };
      const key = `${pose.x},${pose.z},${pose.yaw},${pose.mode},${pose.expr}`;
      if (key !== this.lastSentKey || now - this.lastSend > 500) {
        this.client!.sendState(pose);
        this.lastSentKey = key;
        this.lastSend = now;
      }
    }
    this.uiTimer += dt;
    if (this.uiTimer > 0.25) {
      this.uiTimer = 0;
      if (me && !meDriven) this.opts.storage?.set(`lv-pose:${this.opts.coupleId}:${myId}`, JSON.stringify({ x: me.pos.x, z: me.pos.z, yaw: me.yaw }));
      this.emitUi(false);
    }
  }

  private readInput() {
    const v = new THREE.Vector2(this.move.x, this.move.y);
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) v.y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) v.y -= 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) v.x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) v.x += 1;
    if (v.length() > 1) v.normalize();
    return v;
  }

  private moveMe(dt: number, input: THREE.Vector2) {
    const me = this.me!;
    const cam = this.rig.camera;
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const mag = input.length();
    const speed = (this.running || mag > 0.95 && this.move.length() > 0.95 ? RUN : WALK) * mag;
    const want = fwd.multiplyScalar(input.y).add(right.multiplyScalar(input.x));
    if (want.lengthSq() > 0) want.normalize().multiplyScalar(speed);
    this.myVel.lerp(want, 1 - Math.exp(-(want.lengthSq() > 0 ? 7 : 10) * dt));
    if (this.myVel.lengthSq() < 1e-4) this.myVel.set(0, 0, 0);
    const nx = me.pos.x + this.myVel.x * dt, nz = me.pos.z + this.myVel.z * dt;
    const blockedByPartner = (x: number, z: number) => {
      const p = this.partner;
      if (!p || !this.partnerOnline || (this.session && this.session.s.anchors[this.partnerId || ''])) return false;
      return Math.hypot(x - p.pos.x, z - p.pos.z) < PARTNER_GAP;
    };
    const ok = (x: number, z: number) => isWalkable(x, z) && !blockedByPartner(x, z);
    if (ok(nx, nz)) {
      me.pos.x = nx;
      me.pos.z = nz;
    } else if (ok(nx, me.pos.z)) {
      me.pos.x = nx;
      this.myVel.z *= 0.5;
    } else if (ok(me.pos.x, nz)) {
      me.pos.z = nz;
      this.myVel.x *= 0.5;
    } else {
      this.myVel.multiplyScalar(0.3);
    }
    if (this.myVel.length() > 0.15) me.turnToward(Math.atan2(this.myVel.x, this.myVel.z), dt, 10);
  }

  private capturePhoto() {
    this.photoQueued = false;
    const c = this.opts.canvas;
    if (!c || typeof c.toDataURL !== 'function') {
      this.say('Photos are saved from the web build in this version');
      return;
    }
    try {
      const url = c.toDataURL('image/png');
      this.opts.onPhoto?.(url);
      this.sfx.play('shutter');
    } catch (e) {
      this.say(`Could not capture photo: ${(e as Error).message}`);
    }
  }

  private say(text: string) {
    this.toast = { id: ++this.toastId, text };
    this.emitUi(true);
  }

  private emitUi(force: boolean) {
    const me = this.me;
    const sess = this.session;
    const myId = this.opts.me.userId;
    let partnerTag: UiState['partnerTag'] = null;
    if (this.partner && me) {
      const p = this.partner.bonePos('head').add(new THREE.Vector3(0, 0.28, 0)).project(this.rig.camera);
      partnerTag = { x: (p.x * 0.5 + 0.5) * this.opts.width, y: (-p.y * 0.5 + 0.5) * this.opts.height, visible: p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1 };
    }
    const ctx = this.contextOf();
    const now = this.now();
    const info = this.renderer.info.render;
    const ui: UiState = {
      loading: this.loading,
      error: this.error,
      conn: this.conn,
      connDetail: this.connDetail,
      meName: this.opts.me.displayName,
      partner: this.partnerId || this.opts.partner ? { name: this.partnerName, online: this.partnerOnline } : null,
      zone: me ? zoneAt(me.pos.x, me.pos.z) : '',
      context: ctx ? { id: ctx.id, label: ctx.label, icon: ctx.icon } : null,
      offer: this.offer,
      pending: this.pending,
      session: sess && sess.endedAt === null && sess.s.anchors[myId]
        ? { sessionId: sess.s.sessionId, kind: sess.meta.id, label: sess.meta.label, icon: sess.meta.icon, phase: now < sess.s.actionAt ? 'approach' : 'action', leader: sess.s.initiator === myId }
        : null,
      toast: this.toast,
      world: this.apartment.state,
      stats: this.stats,
      perf: { fps: this.fps, frameMs: +this.frameMs.toFixed(1), drawCalls: info.calls, triangles: info.triangles, avatarBuildMs: this.buildMs },
      camera: this.rig.mode,
      partnerTag,
      expression: this.expression,
      sound: this.sfx.enabled,
      serverTimeOffset: this.client?.offset || 0,
      rtt: this.client?.rtt || 0,
    };
    const key = JSON.stringify({ ...ui, partnerTag: null, perf: null });
    if (!force && key === this.lastUiKey && !partnerTag) return;
    this.lastUiKey = key;
    this.opts.onUi(ui);
  }
}
