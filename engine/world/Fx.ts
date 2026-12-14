import * as THREE from 'three';
import { makeTexture } from '../core/textures';

// Lightweight particle effects (hearts, sparkles, confetti, water) and
// synthesized sound cues. Sounds use the Web Audio API where available (web);
// on native builds they are silently skipped (documented in KNOWN_ISSUES.md).

interface Particle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  max: number;
  spin: number;
  grav: number;
  size: number;
}

function heartTexture() {
  return makeTexture('fx-heart', 64, (u, v) => {
    const x = (u - 0.5) * 2.6, y = (0.55 - v) * 2.6;
    const f = (x * x + y * y - 1) ** 3 - x * x * y * y * y;
    const a = f < 0 ? 1 : Math.max(0, 1 - f * 30);
    return [1, 1, 1, a];
  }, { clampEdges: true });
}
function dotTexture() {
  return makeTexture('fx-dot', 32, (u, v) => {
    const d = Math.hypot(u - 0.5, v - 0.5) * 2;
    const a = Math.max(0, 1 - d) ** 2;
    return [1, 1, 1, a];
  }, { clampEdges: true });
}

export class Fx {
  readonly group = new THREE.Group();
  private parts: Particle[] = [];
  private heart = heartTexture();
  private dot = dotTexture();

  emit(kind: 'hearts' | 'heart' | 'sparkle' | 'confetti' | 'water' | 'notes', at: THREE.Vector3, dir?: THREE.Vector3) {
    const n = { hearts: 14, heart: 1, sparkle: 18, confetti: 60, water: 24, notes: 3 }[kind];
    for (let i = 0; i < n; i++) {
      const isHeart = kind === 'hearts' || kind === 'heart';
      const color = isHeart
        ? new THREE.Color().setHSL(0.95 + Math.random() * 0.05, 0.75, 0.6 + Math.random() * 0.15)
        : kind === 'confetti'
          ? new THREE.Color().setHSL(Math.random(), 0.75, 0.6)
          : kind === 'water'
            ? new THREE.Color('#9fd3ff')
            : new THREE.Color('#fff1c1');
      const mat = new THREE.SpriteMaterial({ map: isHeart ? this.heart : this.dot, color, transparent: true, depthWrite: false, blending: kind === 'sparkle' ? THREE.AdditiveBlending : THREE.NormalBlending });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(at);
      const size = isHeart ? (kind === 'heart' ? 0.16 : 0.06 + Math.random() * 0.06) : kind === 'confetti' ? 0.035 : kind === 'water' ? 0.02 : 0.03;
      sprite.scale.setScalar(size);
      const vel = new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 0.6);
      if (dir) vel.addScaledVector(dir, 1.2);
      if (kind === 'confetti') vel.set((Math.random() - 0.5) * 2.2, 2 + Math.random() * 1.5, (Math.random() - 0.5) * 2.2);
      if (kind === 'water') vel.set((Math.random() - 0.5) * 0.15, -0.2, (Math.random() - 0.5) * 0.15);
      if (kind === 'heart') vel.set(0, 0.35, 0).addScaledVector(dir || new THREE.Vector3(), 0.9);
      this.group.add(sprite);
      this.parts.push({ sprite, vel, life: 0, max: kind === 'confetti' ? 2.6 : kind === 'heart' ? 2.2 : 1.8, spin: (Math.random() - 0.5) * 4, grav: kind === 'confetti' ? -3.5 : kind === 'water' ? -6 : 0.15, size });
    }
  }

  update(dt: number) {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life += dt;
      p.vel.y += p.grav * dt;
      p.vel.multiplyScalar(1 - dt * 0.8);
      p.sprite.position.addScaledVector(p.vel, dt);
      if (p.sprite.position.y < 0.01) p.sprite.position.y = 0.01;
      const k = p.life / p.max;
      (p.sprite.material as THREE.SpriteMaterial).opacity = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.6) / 0.4);
      (p.sprite.material as THREE.SpriteMaterial).rotation += p.spin * dt;
      p.sprite.scale.setScalar(p.size * (1 + 0.3 * Math.sin(p.life * 6)));
      if (p.life >= p.max) {
        this.group.remove(p.sprite);
        (p.sprite.material as THREE.Material).dispose();
        this.parts.splice(i, 1);
      }
    }
  }
}

type Cue = 'chime' | 'pop' | 'clap' | 'shutter' | 'whoosh' | 'kiss' | 'soft' | 'tick';

export class Sfx {
  enabled = true;
  private ctx: AudioContext | null = null;
  private music: { gain: GainNode; stop: () => void } | null = null;

  private ac() {
    if (this.ctx) return this.ctx;
    const AC = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
    if (!AC) return null;
    try {
      this.ctx = new AC();
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  /** Browsers require a user gesture before audio can start. */
  unlock() {
    const c = this.ac();
    if (c && c.state === 'suspended') c.resume().catch(() => undefined);
  }

  play(cue: Cue) {
    if (!this.enabled) return;
    const c = this.ac();
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const out = c.createGain();
    out.connect(c.destination);
    const tone = (freq: number, start: number, dur: number, type: OscillatorType = 'sine', vol = 0.12) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t + start);
      g.gain.setValueAtTime(0, t + start);
      g.gain.linearRampToValueAtTime(vol, t + start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      o.connect(g).connect(out);
      o.start(t + start);
      o.stop(t + start + dur + 0.05);
    };
    const noise = (start: number, dur: number, vol: number, hp = 1000) => {
      const len = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
      const s = c.createBufferSource();
      s.buffer = buf;
      const f = c.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = hp;
      const g = c.createGain();
      g.gain.value = vol;
      s.connect(f).connect(g).connect(out);
      s.start(t + start);
    };
    switch (cue) {
      case 'chime': tone(880, 0, 0.6, 'sine', 0.08); tone(1318.5, 0.08, 0.7, 'sine', 0.06); tone(1760, 0.16, 0.8, 'sine', 0.04); break;
      case 'pop': tone(520, 0, 0.12, 'triangle', 0.1); break;
      case 'clap': noise(0, 0.12, 0.5, 1200); break;
      case 'shutter': noise(0, 0.05, 0.35, 3000); noise(0.07, 0.05, 0.25, 3000); break;
      case 'whoosh': noise(0, 0.4, 0.15, 400); break;
      case 'kiss': tone(1200, 0, 0.08, 'sine', 0.05); noise(0.02, 0.05, 0.08, 4000); break;
      case 'soft': tone(659.3, 0, 0.5, 'sine', 0.05); break;
      case 'tick': tone(1500, 0, 0.04, 'square', 0.02); break;
    }
  }

  /** A gentle generative pad (original), used when the couple turns music on. */
  setMusic(on: boolean) {
    const c = this.ac();
    if (!c) return;
    if (!on || !this.enabled) {
      this.music?.stop();
      this.music = null;
      return;
    }
    if (this.music) return;
    const gain = c.createGain();
    gain.gain.value = 0;
    gain.gain.linearRampToValueAtTime(0.05, c.currentTime + 2);
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1400;
    gain.connect(filter).connect(c.destination);
    const chords = [[261.6, 329.6, 392.0, 493.9], [220.0, 277.2, 329.6, 415.3], [174.6, 220.0, 261.6, 329.6], [196.0, 246.9, 293.7, 370.0]];
    let step = 0;
    let oscs: OscillatorNode[] = [];
    const next = () => {
      const now = c.currentTime;
      oscs.forEach((o) => o.stop(now + 1.6));
      oscs = chords[step % chords.length].map((f, i) => {
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = i === 0 ? 'triangle' : 'sine';
        o.frequency.value = f / (i === 0 ? 2 : 1);
        g.gain.setValueAtTime(0, now);
        g.gain.linearRampToValueAtTime(0.25, now + 1.5);
        g.gain.linearRampToValueAtTime(0.18, now + 3.5);
        o.connect(g).connect(gain);
        o.start(now);
        return o;
      });
      step++;
    };
    next();
    const iv = setInterval(next, 4000);
    this.music = {
      gain,
      stop: () => {
        clearInterval(iv);
        const now = c.currentTime;
        gain.gain.linearRampToValueAtTime(0, now + 1);
        oscs.forEach((o) => o.stop(now + 1.1));
      },
    };
  }
}
