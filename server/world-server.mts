// LoveVerse authoritative world server.
//
// One room per couple. The server owns: couple membership (max two people),
// interaction validation, anchor/slot reservation, approach paths, shared
// start timestamps, world state (lights, curtains, TV ...), activity
// statistics and persistence. Clients own their own avatar's movement, which
// the server sanity-checks (speed + walkability) and relays at 15-20 Hz.
//
// Run:  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON server/world-server.mts
// Env:  LV_WORLD_PORT (default 8787), LV_DATA_DIR, LV_PORT_FILE, SUPABASE_URL, SUPABASE_ANON_KEY

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import WS from 'ws';
import { FURNITURE, SLOTS, SPAWN, isWalkable, findPath, pathLength, approachPoint, slotById } from '../engine/shared/layout.ts';
import { INTERACTION_BY_ID, computeFormation, approachDurationMs, type InteractionMeta } from '../engine/shared/interactions.ts';
import type { ClientMsg, ServerMsg, NetPose, PeerInfo, InteractionSession } from '../engine/shared/protocol.ts';

const PROTOCOL_VERSION = 1;
const DATA_DIR = process.env.LV_DATA_DIR || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'data');
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON = process.env.SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
const SUPABASE_ON = SUPABASE_URL.startsWith('https://') && !!SUPABASE_ANON && !SUPABASE_URL.includes('YOUR_PROJECT');
const RELEASE_MS = 1200;
const OFFER_MS = 12000;
const MAX_SPEED = 4.2;

const WORLD_KEYS: Record<string, (v: unknown) => boolean> = {
  preset: (v) => ['morning', 'afternoon', 'golden', 'sunset', 'night', 'rain', 'candle', 'winter'].includes(String(v)),
  auto_time: (v) => typeof v === 'boolean',
  bedside_lamps: (v) => typeof v === 'boolean',
  floor_lamp: (v) => typeof v === 'boolean',
  ceiling: (v) => typeof v === 'boolean',
  fairy_lights: (v) => typeof v === 'boolean',
  curtains: (v) => v === 'open' || v === 'closed',
  tv: (v) => typeof v === 'boolean',
  fireplace: (v) => typeof v === 'boolean',
  candles: (v) => typeof v === 'boolean',
  music: (v) => typeof v === 'boolean',
  stove: (v) => typeof v === 'boolean',
  door: (v) => typeof v === 'boolean',
};

const DEFAULT_WORLD = {
  preset: 'golden', auto_time: false, bedside_lamps: true, floor_lamp: true, ceiling: false, fairy_lights: true,
  curtains: 'open', tv: false, fireplace: true, candles: false, music: false, stove: false, door: false,
};

interface Member {
  userId: string;
  displayName: string;
  role: PeerInfo['role'];
  avatar: Record<string, unknown>;
  pose?: NetPose;
  ws?: WS;
  lastSeq: number;
  lastAt: number;
  msgWindow: number[];
}

interface Persisted {
  world: Record<string, unknown>;
  members: Record<string, { displayName: string; role: PeerInfo['role']; avatar: Record<string, unknown>; pose?: NetPose }>;
  stats: Record<string, number>;
  history: { kind: string; at: number; result: string; by: string }[];
}

interface Pending {
  session: InteractionSession;
  meta: InteractionMeta;
  expires: number;
  timer: NodeJS.Timeout;
}

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

class CoupleRoom {
  members = new Map<string, Member>();
  data: Persisted;
  active: { session: InteractionSession; meta: InteractionMeta; timer?: NodeJS.Timeout } | null = null;
  pending: Pending | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  readonly coupleId: string;

  constructor(coupleId: string) {
    this.coupleId = coupleId;
    this.data = { world: { ...DEFAULT_WORLD }, members: {}, stats: {}, history: [] };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as Persisted;
      this.data = { ...this.data, ...raw, world: { ...DEFAULT_WORLD, ...raw.world } };
      for (const [userId, m] of Object.entries(this.data.members)) {
        this.members.set(userId, { userId, ...m, lastSeq: -1, lastAt: 0, msgWindow: [] });
      }
      log(`[room ${coupleId}] restored ${Object.keys(this.data.members).length} members from disk`);
    } catch {
      /* new room */
    }
  }

  file() {
    return path.join(DATA_DIR, `${this.coupleId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
  }

  save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      for (const m of this.members.values()) this.data.members[m.userId] = { displayName: m.displayName, role: m.role, avatar: m.avatar, pose: m.pose };
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = this.file() + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file());
    }, 400);
  }

  send(userId: string, msg: ServerMsg) {
    const m = this.members.get(userId);
    if (m?.ws && m.ws.readyState === WS.OPEN) m.ws.send(JSON.stringify(msg));
  }
  broadcast(msg: ServerMsg, except?: string) {
    for (const m of this.members.values()) if (m.userId !== except) this.send(m.userId, msg);
  }
  partnerOf(userId: string) {
    for (const m of this.members.values()) if (m.userId !== userId) return m;
    return undefined;
  }
  info(m: Member): PeerInfo {
    return { userId: m.userId, displayName: m.displayName, role: m.role, avatar: m.avatar, online: !!m.ws && m.ws.readyState === WS.OPEN, pose: m.pose };
  }

  join(ws: WS, hello: Extract<ClientMsg, { t: 'hello' }>): string | null {
    const existing = this.members.get(hello.userId);
    if (!existing && this.members.size >= 2) return 'This couple space already has two members.';
    const m: Member = existing || { userId: hello.userId, displayName: hello.displayName, role: hello.role, avatar: hello.avatar, lastSeq: -1, lastAt: 0, msgWindow: [] };
    if (existing?.ws && existing.ws !== ws) {
      try { existing.ws.close(4000, 'replaced by a newer connection'); } catch { /* ignore */ }
    }
    m.ws = ws;
    m.displayName = String(hello.displayName || 'Partner').slice(0, 40);
    m.role = hello.role;
    m.avatar = hello.avatar || m.avatar || {};
    m.lastSeq = -1;
    if (!m.pose) {
      const sp = SPAWN[m.role] || SPAWN.partner;
      m.pose = { x: sp.x, z: sp.z, yaw: sp.yaw, vx: 0, vz: 0, mode: 'free', expr: 'happy' };
    }
    // never restore someone into a seat/action they can no longer be in
    if (m.pose.mode === 'action') m.pose = { ...m.pose, mode: 'free', slot: null, emote: null };
    this.members.set(m.userId, m);
    this.save();
    ws.send(JSON.stringify({
      t: 'welcome', userId: m.userId, serverTime: Date.now(), world: this.data.world,
      peers: [...this.members.values()].filter((p) => p.userId !== m.userId).map((p) => this.info(p)),
      session: this.active?.session || null, stats: this.data.stats, you: { pose: m.pose },
    } satisfies ServerMsg));
    this.broadcast({ t: 'peer', peer: this.info(m) }, m.userId);
    log(`[room ${this.coupleId}] ${m.displayName} joined (${this.members.size} members)`);
    return null;
  }

  leave(ws: WS) {
    for (const m of this.members.values()) {
      if (m.ws !== ws) continue;
      m.ws = undefined;
      this.broadcast({ t: 'peer_left', userId: m.userId }, m.userId);
      if (this.active && (this.active.session.initiator === m.userId || this.active.session.receiver === m.userId)) this.finish('disconnect');
      if (this.pending && (this.pending.session.initiator === m.userId || this.pending.session.receiver === m.userId)) this.dropPending('disconnect');
      this.save();
      log(`[room ${this.coupleId}] ${m.displayName} left`);
    }
  }

  onState(m: Member, seq: number, pose: NetPose) {
    if (seq <= m.lastSeq) return; // duplicate / out of order
    const now = Date.now();
    const prev = m.pose;
    if (prev && pose.mode === 'free' && prev.mode === 'free' && m.lastAt) {
      const dt = Math.max(0.03, (now - m.lastAt) / 1000);
      const dist = Math.hypot(pose.x - prev.x, pose.z - prev.z);
      if (dist > MAX_SPEED * dt + 0.35 || !isWalkable(pose.x, pose.z, 0.12)) {
        this.send(m.userId, { t: 'correct', pose: prev, reason: dist > MAX_SPEED * dt + 0.35 ? 'speed' : 'blocked' });
        return;
      }
    }
    m.lastSeq = seq;
    m.lastAt = now;
    m.pose = { ...pose, x: +pose.x, z: +pose.z, yaw: +pose.yaw };
    this.broadcast({ t: 'peer_state', userId: m.userId, seq, s: now, pose: m.pose }, m.userId);
    this.save();
  }

  busy(userId: string) {
    const s = this.active?.session || this.pending?.session;
    return !!s && (s.initiator === userId || s.receiver === userId);
  }

  occupiedSlots(except: string[]) {
    const out = new Set<string>();
    for (const m of this.members.values()) if (!except.includes(m.userId) && m.pose?.slot) out.add(m.pose.slot);
    return out;
  }

  plan(meta: InteractionMeta, initiator: Member, receiver: Member | undefined): InteractionSession | string {
    const now = Date.now();
    const a = initiator.pose!;
    const starts: InteractionSession['starts'] = { [initiator.userId]: { x: a.x, z: a.z, yaw: a.yaw } };
    const anchors: InteractionSession['anchors'] = {};
    const paths: InteractionSession['paths'] = {};
    const route = (userId: string, from: NetPose, to: { x: number; z: number }) => {
      const p = from.mode === 'free' ? findPath(from.x, from.z, to.x, to.z) : [[from.x, from.z] as [number, number], [to.x, to.z] as [number, number]];
      paths[userId] = p.length ? p : [[from.x, from.z], [to.x, to.z]];
      return pathLength(paths[userId]);
    };
    let lenA = 0, lenB = 0;
    if (meta.formation === 'solo') {
      anchors[initiator.userId] = { x: a.x, z: a.z, yaw: a.yaw };
      paths[initiator.userId] = [[a.x, a.z]];
    } else if (meta.formation === 'slot') {
      const taken = this.occupiedSlots([initiator.userId]);
      const options = (meta.slots || []).map((s) => slotById(s[0])!).filter((s) => s && !taken.has(s.id));
      if (!options.length) return 'That spot is taken.';
      options.sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z));
      const slot = options[0];
      anchors[initiator.userId] = { x: slot.x, z: slot.z, yaw: slot.yaw, slot: slot.id };
      lenA = route(initiator.userId, a, approachPoint(slot));
    } else {
      if (!receiver?.pose) return 'Your partner is not here right now.';
      const b = receiver.pose;
      starts[receiver.userId] = { x: b.x, z: b.z, yaw: b.yaw };
      if (meta.formation === 'slots') {
        const taken = this.occupiedSlots([initiator.userId, receiver.userId]);
        let best: { cost: number; sa: string; sb: string } | null = null;
        for (const pair of meta.slots || []) {
          if (pair.some((s) => taken.has(s))) continue;
          const [s1, s2] = pair.map((s) => slotById(s)!);
          const c1 = Math.hypot(s1.x - a.x, s1.z - a.z) + Math.hypot(s2.x - b.x, s2.z - b.z);
          const c2 = Math.hypot(s2.x - a.x, s2.z - a.z) + Math.hypot(s1.x - b.x, s1.z - b.z);
          const cand = c1 <= c2 ? { cost: c1, sa: s1.id, sb: s2.id } : { cost: c2, sa: s2.id, sb: s1.id };
          if (!best || cand.cost < best.cost) best = cand;
        }
        if (!best) return 'Those seats are taken.';
        const sa = slotById(best.sa)!, sb = slotById(best.sb)!;
        anchors[initiator.userId] = { x: sa.x, z: sa.z, yaw: sa.yaw, slot: sa.id };
        anchors[receiver.userId] = { x: sb.x, z: sb.z, yaw: sb.yaw, slot: sb.id };
        lenA = route(initiator.userId, a, approachPoint(sa));
        lenB = route(receiver.userId, b, approachPoint(sb));
      } else {
        const f = computeFormation(meta, a, b, (x, z) => isWalkable(x, z, 0.18));
        if (!f) return 'There is not enough room here — try the open floor.';
        anchors[initiator.userId] = f.a;
        anchors[receiver.userId] = f.b;
        lenA = route(initiator.userId, a, f.a);
        lenB = route(receiver.userId, b, f.b);
      }
    }
    const startAt = now + 180;
    const approach = meta.formation === 'solo' ? 250 : approachDurationMs(lenA, lenB) + (meta.formation === 'slots' || meta.formation === 'slot' ? 900 : 0);
    const actionAt = startAt + approach;
    return {
      sessionId: crypto.randomUUID(), kind: meta.id, initiator: initiator.userId, receiver: receiver?.userId || null,
      startAt, actionAt, endAt: meta.duration > 0 ? actionAt + meta.duration * 1000 : null, anchors, paths, starts,
    };
  }

  request(m: Member, reqId: string, kind: string) {
    const meta = INTERACTION_BY_ID[kind];
    const deny = (reason: string) => this.send(m.userId, { t: 'denied', reqId, reason });
    if (!meta) return deny('Unknown interaction.');
    if (this.busy(m.userId)) {
      // replacing an own solo/slot action is allowed: cancel first
      if (this.active && !this.active.meta.paired && this.active.session.initiator === m.userId) this.finish('cancelled');
      else return deny('Finish the current interaction first.');
    }
    const partner = meta.paired ? this.partnerOf(m.userId) : undefined;
    if (meta.paired) {
      if (!partner || !partner.ws) return deny('Your partner is offline. Invite them to join you!');
      if (this.busy(partner.userId)) return deny('Your partner is busy right now.');
    }
    const plan = this.plan(meta, m, partner);
    if (typeof plan === 'string') return deny(plan);
    if (meta.paired && meta.accept) {
      const expires = Date.now() + OFFER_MS;
      const timer = setTimeout(() => this.dropPending('timeout'), OFFER_MS);
      this.pending = { session: plan, meta, expires, timer };
      this.send(partner!.userId, { t: 'offer', sessionId: plan.sessionId, kind, from: m.userId, expiresAt: expires });
      this.send(m.userId, { t: 'pending', sessionId: plan.sessionId, kind, to: partner!.userId, expiresAt: expires, reqId });
      return;
    }
    this.start(plan, meta);
  }

  respond(m: Member, sessionId: string, accept: boolean) {
    const p = this.pending;
    if (!p || p.session.sessionId !== sessionId || p.session.receiver !== m.userId) return;
    clearTimeout(p.timer);
    this.pending = null;
    if (!accept) {
      this.broadcast({ t: 'end', sessionId, reason: 'declined' });
      this.record(p.meta.id, 'declined', p.session.initiator);
      return;
    }
    // re-plan from current positions: partners may have moved while deciding
    const initiator = this.members.get(p.session.initiator);
    if (!initiator?.ws) return this.broadcast({ t: 'end', sessionId, reason: 'disconnect' });
    const plan = this.plan(p.meta, initiator, m);
    if (typeof plan === 'string') {
      this.broadcast({ t: 'end', sessionId, reason: 'cancelled' });
      this.send(initiator.userId, { t: 'denied', reqId: sessionId, reason: plan });
      return;
    }
    plan.sessionId = sessionId;
    this.start(plan, p.meta);
  }

  dropPending(reason: 'timeout' | 'disconnect' | 'cancelled') {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.broadcast({ t: 'end', sessionId: this.pending.session.sessionId, reason });
    this.pending = null;
  }

  start(session: InteractionSession, meta: InteractionMeta) {
    this.active = { session, meta };
    for (const [uid, an] of Object.entries(session.anchors)) {
      const mem = this.members.get(uid);
      if (mem?.pose) mem.pose = { ...mem.pose, mode: 'action', slot: an.slot || null };
    }
    if (meta.world) for (const [k, v] of Object.entries(meta.world)) this.setWorld(k, v, session.initiator);
    this.broadcast({ t: 'start', session });
    if (session.endAt) {
      this.active.timer = setTimeout(() => this.finish('completed'), session.endAt - Date.now() + RELEASE_MS);
    }
    log(`[room ${this.coupleId}] start ${meta.id} by ${session.initiator}`);
  }

  finish(reason: 'completed' | 'cancelled' | 'disconnect') {
    const a = this.active;
    if (!a) return;
    if (a.timer) clearTimeout(a.timer);
    this.active = null;
    const now = Date.now();
    const meaningful = reason === 'completed' || (a.session.endAt === null && now > a.session.actionAt + 2000);
    if (meaningful && a.meta.stat) {
      this.data.stats[a.meta.stat] = (this.data.stats[a.meta.stat] || 0) + 1;
      if (a.session.endAt === null) {
        const minutes = Math.round((now - a.session.actionAt) / 60000);
        this.data.stats.minutes_together = (this.data.stats.minutes_together || 0) + minutes;
      }
      this.broadcast({ t: 'stats', stats: this.data.stats });
    }
    for (const uid of Object.keys(a.session.anchors)) {
      const mem = this.members.get(uid);
      if (mem?.pose && mem.pose.mode === 'action') mem.pose = { ...mem.pose, mode: 'free' };
    }
    this.record(a.meta.id, reason, a.session.initiator);
    this.broadcast({ t: 'end', sessionId: a.session.sessionId, reason });
    this.save();
  }

  cancel(m: Member, sessionId: string) {
    if (this.pending?.session.sessionId === sessionId && (this.pending.session.initiator === m.userId || this.pending.session.receiver === m.userId)) {
      return this.dropPending('cancelled');
    }
    if (this.active?.session.sessionId === sessionId && (this.active.session.initiator === m.userId || this.active.session.receiver === m.userId)) {
      this.finish('cancelled');
    }
  }

  setWorld(key: string, value: unknown, by: string) {
    const ok = WORLD_KEYS[key];
    if (!ok || !ok(value)) return;
    this.data.world[key] = value;
    this.broadcast({ t: 'world', key, value, by });
    this.save();
  }

  record(kind: string, result: string, by: string) {
    this.data.history.push({ kind, at: Date.now(), result, by });
    if (this.data.history.length > 200) this.data.history.splice(0, this.data.history.length - 200);
  }
}

const rooms = new Map<string, CoupleRoom>();
const room = (id: string) => {
  let r = rooms.get(id);
  if (!r) rooms.set(id, (r = new CoupleRoom(id)));
  return r;
};

async function authorize(hello: Extract<ClientMsg, { t: 'hello' }>): Promise<string | null> {
  if (typeof hello.coupleId !== 'string' || typeof hello.userId !== 'string') return 'Malformed hello.';
  if (hello.demo || !hello.token) {
    // Demo spaces are isolated by prefix and never touch production rooms.
    if (!/^demo-[a-z0-9-]{3,40}$/i.test(hello.coupleId)) return 'Sign in to join this couple space.';
    if (!/^(user|demo)-[a-z0-9-]{2,40}$/i.test(hello.userId)) return 'Demo identities must be demo users.';
    return null;
  }
  if (!SUPABASE_ON) return 'This world server is not connected to Supabase; only demo spaces are available.';
  try {
    const headers = { apikey: SUPABASE_ANON, Authorization: `Bearer ${hello.token}` };
    const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers });
    if (!u.ok) return 'Your session expired. Please sign in again.';
    const user = (await u.json()) as { id: string };
    if (user.id !== hello.userId) return 'Identity mismatch.';
    const q = await fetch(`${SUPABASE_URL}/rest/v1/couple_members?select=user_id&couple_id=eq.${encodeURIComponent(hello.coupleId)}`, { headers });
    if (!q.ok) return 'Could not verify couple membership.';
    const rows = (await q.json()) as { user_id: string }[];
    if (!rows.some((r) => r.user_id === user.id)) return 'You are not a member of this couple space.';
    return null;
  } catch (e) {
    return `Authentication service unavailable: ${(e as Error).message}`;
  }
}

function handle(ws: WS) {
  let r: CoupleRoom | null = null;
  let me: Member | null = null;
  const window: number[] = [];
  ws.on('message', async (raw) => {
    const now = Date.now();
    window.push(now);
    while (window.length && window[0] < now - 1000) window.shift();
    if (window.length > 80) return; // rate limit
    let msg: ClientMsg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg.t === 'ping') return ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: Date.now() } satisfies ServerMsg));
    if (msg.t === 'hello') {
      if (msg.v !== PROTOCOL_VERSION) return ws.send(JSON.stringify({ t: 'error', message: 'Please update LoveVerse.' }));
      const err = await authorize(msg);
      if (err) {
        ws.send(JSON.stringify({ t: 'error', message: err } satisfies ServerMsg));
        return ws.close(4001, 'unauthorized');
      }
      r = room(msg.coupleId);
      const jerr = r.join(ws, msg);
      if (jerr) {
        ws.send(JSON.stringify({ t: 'error', message: jerr } satisfies ServerMsg));
        return ws.close(4003, 'full');
      }
      me = r.members.get(msg.userId) || null;
      return;
    }
    if (!r || !me || me.ws !== ws) return;
    switch (msg.t) {
      case 'state':
        if (msg.pose && Number.isFinite(msg.pose.x) && Number.isFinite(msg.pose.z)) r.onState(me, msg.seq, msg.pose);
        break;
      case 'avatar':
        me.avatar = msg.avatar || {};
        r.broadcast({ t: 'peer', peer: r.info(me) }, me.userId);
        r.save();
        break;
      case 'interact':
        r.request(me, String(msg.reqId), String(msg.kind));
        break;
      case 'respond':
        r.respond(me, msg.sessionId, !!msg.accept);
        break;
      case 'cancel':
        r.cancel(me, msg.sessionId);
        break;
      case 'world':
        r.setWorld(String(msg.key), msg.value, me.userId);
        break;
      case 'react':
        r.broadcast({ t: 'react', userId: me.userId, emoji: String(msg.emoji).slice(0, 8) });
        break;
    }
  });
  ws.on('close', () => r?.leave(ws));
  ws.on('error', () => r?.leave(ws));
}

export function startServer(port: number): Promise<{ server: http.Server; port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (req.url?.startsWith('/health')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, protocol: PROTOCOL_VERSION, rooms: rooms.size, supabase: SUPABASE_ON, uptime: process.uptime(), furniture: FURNITURE.length, slots: SLOTS.length }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const wss = new WS.Server({ server, path: '/world' });
    wss.on('connection', handle);
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      const actual = (server.address() as { port: number }).port;
      resolve({
        server,
        port: actual,
        close: () => new Promise<void>((done) => { wss.clients.forEach((c) => c.terminate()); wss.close(); server.close(() => done()); }),
      });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase();
if (isMain) {
  const base = Number(process.env.LV_WORLD_PORT || 8787);
  (async () => {
    for (let p = base; p < base + 20; p++) {
      try {
        const s = await startServer(p);
        log(`LoveVerse world server listening on ws://0.0.0.0:${s.port}/world  (health: http://localhost:${s.port}/health)`);
        log(`Supabase verification: ${SUPABASE_ON ? 'enabled' : 'disabled — demo spaces only'}; data: ${DATA_DIR}`);
        if (p !== base) log(`Port ${base} was busy; using ${p}.`);
        // the launcher reads the bound port from here
        const portFile = process.env.LV_PORT_FILE || path.join(process.cwd(), '.loveverse', 'world-port');
        fs.mkdirSync(path.dirname(portFile), { recursive: true });
        fs.writeFileSync(portFile, String(s.port));
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      }
    }
    console.error(`No free port between ${base} and ${base + 19}.`);
    process.exit(1);
  })();
}
