import type { ClientMsg, ServerMsg, NetPose, PeerInfo } from '../shared/protocol';
import { PROTOCOL_VERSION } from '../shared/protocol';

// WebSocket client for the authoritative world server: connection lifecycle,
// reconnect with exponential backoff, clock synchronisation (NTP-style, best
// of the last pings), sequence-numbered state updates and snapshot buffers for
// interpolating the partner.

export type ConnState = 'connecting' | 'online' | 'offline' | 'denied';

export interface Snapshot {
  t: number; // server ms
  pose: NetPose;
}

export interface WorldClientOptions {
  url: string;
  coupleId: string;
  userId: string;
  displayName: string;
  role: PeerInfo['role'];
  avatar: Record<string, unknown>;
  token?: string;
  demo: boolean;
  onMessage: (m: ServerMsg) => void;
  onState: (s: ConnState, detail?: string) => void;
}

export class WorldClient {
  state: ConnState = 'connecting';
  /** serverTime ≈ Date.now() + offset */
  offset = 0;
  rtt = 0;
  private ws: WebSocket | null = null;
  private seq = 0;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private samples: { offset: number; rtt: number }[] = [];
  private closed = false;
  readonly snapshots = new Map<string, Snapshot[]>();

  constructor(private opts: WorldClientOptions) {
    this.connect();
  }

  now() {
    return Date.now() + this.offset;
  }

  private setState(s: ConnState, detail?: string) {
    this.state = s;
    this.opts.onState(s, detail);
  }

  private connect() {
    if (this.closed) return;
    this.setState('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.opts.url);
    } catch (e) {
      this.scheduleReconnect(String((e as Error).message || e));
      return;
    }
    this.ws = ws;
    let welcomed = false;
    ws.onopen = () => {
      this.retry = 0;
      const hello: ClientMsg = {
        t: 'hello', v: PROTOCOL_VERSION, coupleId: this.opts.coupleId, userId: this.opts.userId,
        displayName: this.opts.displayName, role: this.opts.role, avatar: this.opts.avatar,
        token: this.opts.token, demo: this.opts.demo,
      };
      ws.send(JSON.stringify(hello));
      this.ping();
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.ping(), 2000);
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.t === 'pong') {
        const now = Date.now();
        const rtt = now - m.c;
        this.samples.push({ rtt, offset: m.s - (m.c + rtt / 2) });
        if (this.samples.length > 8) this.samples.shift();
        const best = [...this.samples].sort((a, b) => a.rtt - b.rtt)[0];
        this.offset = best.offset;
        this.rtt = best.rtt;
        return;
      }
      if (m.t === 'welcome') {
        welcomed = true;
        // first estimate before pings return
        if (!this.samples.length) this.offset = m.serverTime - Date.now();
        this.setState('online');
      }
      if (m.t === 'error' && !welcomed) {
        this.setState('denied', m.message);
        this.closed = true;
      }
      if (m.t === 'peer_state') {
        const buf = this.snapshots.get(m.userId) || [];
        buf.push({ t: m.s, pose: m.pose });
        if (buf.length > 40) buf.shift();
        this.snapshots.set(m.userId, buf);
      }
      this.opts.onMessage(m);
    };
    ws.onclose = (ev) => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.ws = null;
      if (this.closed || ev.code === 4001 || ev.code === 4003) {
        if (this.state !== 'denied') this.setState('denied', ev.reason || 'Connection refused');
        return;
      }
      this.scheduleReconnect(welcomed ? 'Connection lost' : 'World server unreachable');
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleReconnect(reason: string) {
    if (this.closed) return;
    this.setState('offline', reason);
    const delay = Math.min(15000, 500 * 2 ** this.retry++) * (0.8 + Math.random() * 0.4);
    this.timer = setTimeout(() => this.connect(), delay);
  }

  private ping() {
    this.send({ t: 'ping', c: Date.now() });
  }

  send(m: ClientMsg) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(m));
      return true;
    }
    return false;
  }

  sendState(pose: NetPose) {
    return this.send({ t: 'state', seq: ++this.seq, pose });
  }

  /** Interpolated partner pose `delay` ms in the past (server clock). */
  sample(userId: string, delay = 120): NetPose | null {
    const buf = this.snapshots.get(userId);
    if (!buf || !buf.length) return null;
    const t = this.now() - delay;
    if (t <= buf[0].t) return buf[0].pose;
    for (let i = buf.length - 1; i > 0; i--) {
      const a = buf[i - 1], b = buf[i];
      if (t >= a.t && t <= b.t) {
        const k = (t - a.t) / Math.max(1, b.t - a.t);
        let dy = b.pose.yaw - a.pose.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        return { ...b.pose, x: a.pose.x + (b.pose.x - a.pose.x) * k, z: a.pose.z + (b.pose.z - a.pose.z) * k, yaw: a.pose.yaw + dy * k };
      }
    }
    // extrapolate briefly (max 250 ms) from the newest snapshot
    const last = buf[buf.length - 1];
    const ex = Math.min(0.25, (t - last.t) / 1000);
    return { ...last.pose, x: last.pose.x + last.pose.vx * ex, z: last.pose.z + last.pose.vz * ex };
  }

  close() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}
