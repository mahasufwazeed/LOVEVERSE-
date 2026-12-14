/**
 * End-to-end tests of the authoritative world server: a real Node process and
 * real WebSocket clients (no mocks). Covers membership, isolation, relay,
 * movement validation, paired-interaction timing, consent, world state and
 * persistence.
 */
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import WebSocket from 'ws';

const PORT = 18000 + Math.floor(Math.random() * 1500);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-world-'));
let proc: ChildProcess;
let actualPort = PORT;

jest.setTimeout(40000);

type Msg = { t: string; [k: string]: any };

class Client {
  ws: WebSocket;
  inbox: Msg[] = [];
  waiters: { pred: (m: Msg) => boolean; res: (m: Msg) => void }[] = [];
  closed = false;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${actualPort}/world`);
    this.ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as Msg;
      const w = this.waiters.findIndex((x) => x.pred(m));
      if (w >= 0) this.waiters.splice(w, 1)[0].res(m);
      else this.inbox.push(m);
    });
    this.ws.on('close', () => (this.closed = true));
  }
  open() {
    return new Promise<void>((res, rej) => {
      this.ws.once('open', () => res());
      this.ws.once('error', rej);
    });
  }
  send(m: Msg) {
    this.ws.send(JSON.stringify(m));
  }
  next(pred: (m: Msg) => boolean, ms = 8000) {
    const i = this.inbox.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    return new Promise<Msg>((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout waiting for message; inbox: ' + JSON.stringify(this.inbox.map((x) => x.t)))), ms);
      this.waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
    });
  }
  type(t: string, ms?: number) {
    return this.next((m) => m.t === t, ms);
  }
  close() {
    this.ws.close();
  }
}

async function join(coupleId: string, userId: string, role: 'him' | 'her', name: string) {
  const c = new Client();
  await c.open();
  c.send({ t: 'hello', v: 1, coupleId, userId, displayName: name, role, avatar: { hairStyle: role === 'her' ? 'wavy' : 'short' }, demo: true });
  return c;
}

beforeAll(async () => {
  proc = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'server/world-server.mts'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, LV_WORLD_PORT: String(PORT), LV_DATA_DIR: DATA, LV_PORT_FILE: path.join(DATA, 'world-port'),SUPABASE_URL: '', EXPO_PUBLIC_SUPABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 15000);
    proc.stdout!.on('data', (d) => {
      const m = /listening on ws:\/\/0\.0\.0\.0:(\d+)/.exec(String(d));
      if (m) {
        actualPort = Number(m[1]);
        clearTimeout(t);
        resolve();
      }
    });
    proc.stderr!.on('data', (d) => process.stderr.write(d));
  });
});

afterAll(async () => {
  if (proc && proc.exitCode === null) {
    const exited = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await exited;
  }
});

test('health endpoint reports protocol and layout', async () => {
  const res = await fetch(`http://127.0.0.1:${actualPort}/health`, { headers: { connection: 'close' } });
  const j = await res.json();
  expect(j.ok).toBe(true);
  expect(j.protocol).toBe(1);
  expect(j.supabase).toBe(false);
  expect(j.slots).toBeGreaterThan(10);
});

test('two partners join, see each other, and a third person is refused', async () => {
  const room = `demo-t1-${Date.now()}`;
  const a = await join(room, 'user-a1', 'him', 'Alex');
  const wa = await a.type('welcome');
  expect(wa.peers).toHaveLength(0);
  const b = await join(room, 'user-b1', 'her', 'Emma');
  const wb = await b.type('welcome');
  expect(wb.peers.map((p: any) => p.userId)).toEqual(['user-a1']);
  const peer = await a.next((m) => m.t === 'peer' && m.peer.userId === 'user-b1');
  expect(peer.peer.online).toBe(true);

  const c = await join(room, 'user-c1', 'him', 'Intruder');
  const err = await c.type('error');
  expect(err.message).toMatch(/two members/);
  a.close(); b.close(); c.close();
});

test('rooms are isolated and production rooms require authentication', async () => {
  const a = await join(`demo-iso-a-${Date.now()}`, 'user-a2', 'him', 'A');
  await a.type('welcome');
  const x = await join(`demo-iso-b-${Date.now()}`, 'user-x2', 'her', 'X');
  await x.type('welcome');
  a.send({ t: 'react', emoji: '❤️' });
  await a.type('react');
  await new Promise((r) => setTimeout(r, 300));
  expect(x.inbox.find((m) => m.t === 'react')).toBeUndefined();

  const p = new Client();
  await p.open();
  p.send({ t: 'hello', v: 1, coupleId: '7f0c1b9e-real-couple', userId: '1b2c', displayName: 'P', role: 'him', avatar: {} });
  const err = await p.type('error');
  expect(err.message).toMatch(/Sign in/);
  a.close(); x.close(); p.close();
});

test('state relay ignores duplicates and corrects impossible movement', async () => {
  const room = `demo-t3-${Date.now()}`;
  const a = await join(room, 'user-a3', 'him', 'A');
  const wa = await a.type('welcome');
  const b = await join(room, 'user-b3', 'her', 'B');
  await b.type('welcome');
  const start = wa.you.pose;
  const pose = { ...start, x: start.x + 0.05, mode: 'free', expr: 'happy' };
  a.send({ t: 'state', seq: 1, pose });
  const rel = await b.next((m) => m.t === 'peer_state' && m.userId === 'user-a3');
  expect(rel.pose.x).toBeCloseTo(pose.x, 3);
  a.send({ t: 'state', seq: 1, pose: { ...pose, x: pose.x + 0.05 } }); // duplicate seq
  await new Promise((r) => setTimeout(r, 250));
  expect(b.inbox.filter((m) => m.t === 'peer_state')).toHaveLength(0);
  // teleport across the room in one update -> corrected
  a.send({ t: 'state', seq: 2, pose: { ...pose, x: 3.6, z: 2.6 } });
  const cor = await a.type('correct');
  expect(cor.reason).toBe('speed');
  // walking into the sofa -> corrected
  await new Promise((r) => setTimeout(r, 400));
  a.send({ t: 'state', seq: 3, pose: { ...pose, x: -1.55, z: -0.1 } });
  const cor2 = await a.type('correct');
  expect(['blocked', 'speed']).toContain(cor2.reason);
  a.close(); b.close();
});

test('paired interaction: shared timeline, formation and completion stats', async () => {
  const room = `demo-t4-${Date.now()}`;
  const a = await join(room, 'user-a4', 'him', 'A');
  await a.type('welcome');
  const b = await join(room, 'user-b4', 'her', 'B');
  await b.type('welcome');
  a.send({ t: 'interact', reqId: 'r1', kind: 'high_five' });
  const sa = await a.type('start');
  const sb = await b.type('start');
  // both clients receive the identical session (same clock, anchors, paths)
  expect(sb.session).toEqual(sa.session);
  const s = sa.session;
  expect(s.actionAt).toBeGreaterThan(s.startAt);
  expect(s.endAt - s.actionAt).toBe(2600);
  const A = s.anchors['user-a4'], B = s.anchors['user-b4'];
  expect(Math.hypot(A.x - B.x, A.z - B.z)).toBeCloseTo(0.74, 2);
  // facing each other
  const facing = Math.cos(A.yaw - (B.yaw - Math.PI));
  expect(facing).toBeGreaterThan(0.99);
  const end = await a.next((m) => m.t === 'end', 15000);
  expect(end.reason).toBe('completed');
  const st = await a.type('stats');
  expect(st.stats.high_fives).toBe(1);
  a.close(); b.close();
});

test('consent: kiss needs acceptance; declining cancels for both; busy partners are protected', async () => {
  const room = `demo-t5-${Date.now()}`;
  const a = await join(room, 'user-a5', 'him', 'A');
  await a.type('welcome');
  const b = await join(room, 'user-b5', 'her', 'B');
  await b.type('welcome');
  a.send({ t: 'interact', reqId: 'k1', kind: 'kiss' });
  const offer = await b.type('offer');
  const pending = await a.type('pending');
  expect(pending.sessionId).toBe(offer.sessionId);
  expect(offer.from).toBe('user-a5');
  // while pending, a second request from the partner is refused
  b.send({ t: 'interact', reqId: 'x', kind: 'hug' });
  const denied = await b.type('denied');
  expect(denied.reason).toMatch(/Finish/);
  b.send({ t: 'respond', sessionId: offer.sessionId, accept: false });
  const ea = await a.type('end');
  const eb = await b.type('end');
  expect(ea.reason).toBe('declined');
  expect(eb.reason).toBe('declined');

  // accepted -> start for both; cancel by the receiver ends it for both
  a.send({ t: 'interact', reqId: 'k2', kind: 'kiss' });
  const offer2 = await b.type('offer');
  b.send({ t: 'respond', sessionId: offer2.sessionId, accept: true });
  const st = await a.type('start');
  await b.type('start');
  b.send({ t: 'cancel', sessionId: st.session.sessionId });
  expect((await a.type('end')).reason).toBe('cancelled');
  a.close(); b.close();
});

test('seat reservations: two people never get the same slot', async () => {
  const room = `demo-t6-${Date.now()}`;
  const a = await join(room, 'user-a6', 'him', 'A');
  await a.type('welcome');
  const b = await join(room, 'user-b6', 'her', 'B');
  await b.type('welcome');
  a.send({ t: 'interact', reqId: 's1', kind: 'sit_together' });
  const offer = await b.type('offer');
  b.send({ t: 'respond', sessionId: offer.sessionId, accept: true });
  const st = (await a.type('start')).session;
  const sa = st.anchors['user-a6'].slot, sb = st.anchors['user-b6'].slot;
  expect(sa).toMatch(/^sofa_/);
  expect(sb).toMatch(/^sofa_/);
  expect(sa).not.toBe(sb);
  a.close(); b.close();
});

test('world state is validated, broadcast and persisted', async () => {
  const room = `demo-t7-${Date.now()}`;
  const a = await join(room, 'user-a7', 'him', 'A');
  await a.type('welcome');
  const b = await join(room, 'user-b7', 'her', 'B');
  await b.type('welcome');
  a.send({ t: 'world', key: 'preset', value: 'night' });
  const w = await b.type('world');
  expect(w).toMatchObject({ key: 'preset', value: 'night', by: 'user-a7' });
  a.send({ t: 'world', key: 'preset', value: 'disco' });
  a.send({ t: 'world', key: 'admin', value: true });
  await new Promise((r) => setTimeout(r, 300));
  expect(b.inbox.filter((m) => m.t === 'world')).toHaveLength(0);
  a.close(); b.close();
  await new Promise((r) => setTimeout(r, 900));
  const file = path.join(DATA, `${room}.json`);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(saved.world.preset).toBe('night');
  expect(Object.keys(saved.members).sort()).toEqual(['user-a7', 'user-b7']);
  // a returning member gets the persisted world
  const again = await join(room, 'user-a7', 'him', 'A');
  const welcome = await again.type('welcome');
  expect(welcome.world.preset).toBe('night');
  again.close();
});
