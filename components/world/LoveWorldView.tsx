import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Platform, PanResponder, ScrollView, Modal, Image, LayoutChangeEvent } from 'react-native';
import { GLView } from 'expo-gl';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AvatarConfig } from '../../types';
import type { WorldRuntime as WorldRuntimeT, UiState, Participant, KeyValueStore } from '../../engine/WorldRuntime';
import { WHEEL, InteractionMeta } from '../../engine/shared/interactions';
import { PRESETS } from '../../engine/world/Apartment';

// Full-screen 3D couple world with a minimal cinematic HUD.
//   top-left: partner + connection + location     top-right: settings, camera, sound, photo
//   bottom-left: joystick                           bottom-centre: context action + couple wheel

export interface LoveWorldViewProps {
  me: Participant;
  partner: Participant | null;
  coupleId: string;
  token?: string;
  demo: boolean;
  onOpenAvatarStudio: () => void;
  onOpenDecorator?: () => void;
  extraSettings?: React.ReactNode;
  avatarConfig: AvatarConfig;
  onExpression?: (e: string) => void;
}

const isWeb = Platform.OS === 'web';

function resolveServerUrl(): string | null {
  const env = process.env.EXPO_PUBLIC_WORLD_SERVER_URL;
  if (env) return env;
  // the launcher sets the port it actually bound; the host stays whatever the
  // page/bundle was loaded from, so other devices on the LAN work too
  const port = process.env.EXPO_PUBLIC_WORLD_SERVER_PORT || '8787';
  if (isWeb && typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${window.location.hostname || 'localhost'}:${port}/world`;
  }
  const host = (Constants.expoConfig as any)?.hostUri?.split(':')[0];
  return host ? `ws://${host}:${port}/world` : null;
}

const storage: KeyValueStore = isWeb
  ? {
      get: (k) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null),
      set: (k, v) => {
        try {
          localStorage.setItem(k, v);
        } catch {
          /* quota */
        }
      },
    }
  : { get: (k) => AsyncStorage.getItem(k), set: (k, v) => AsyncStorage.setItem(k, v).catch(() => undefined) };

const MOODS = [
  { id: 'happy', icon: '😊' }, { id: 'loving', icon: '🥰' }, { id: 'blushing', icon: '☺️' }, { id: 'excited', icon: '🤩' },
  { id: 'laughing', icon: '😂' }, { id: 'shy', icon: '🙈' }, { id: 'surprised', icon: '😮' }, { id: 'sad', icon: '🥺' },
  { id: 'sleepy', icon: '😴' }, { id: 'curious', icon: '🤔' }, { id: 'relaxed', icon: '😌' }, { id: 'playful', icon: '😜' },
];

const PRESET_LABELS: Record<string, string> = {
  morning: '🌤 Morning', afternoon: '☀️ Afternoon', golden: '🌇 Golden hour', sunset: '🌆 Sunset', night: '🌙 Night',
  rain: '🌧 Rainy', candle: '🕯 Candlelight', winter: '❄️ Winter',
};

export function LoveWorldView(props: LoveWorldViewProps) {
  const rt = useRef<WorldRuntimeT | null>(null);
  const [ui, setUi] = useState<UiState | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [wheel, setWheel] = useState(false);
  const [settings, setSettings] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showPerf, setShowPerf] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastToast = useRef(0);
  const serverUrl = useMemo(resolveServerUrl, []);

  // --------------------------------------------------------------- runtime
  const boot = useCallback(
    async (gl: any, canvas: HTMLCanvasElement | undefined, w: number, h: number, pr: number, endFrame?: () => void) => {
      const { WorldRuntime } = await import('../../engine/WorldRuntime');
      rt.current?.dispose();
      rt.current = new WorldRuntime({
        gl, canvas, width: w, height: h, pixelRatio: pr, endFrame,
        me: props.me, partner: props.partner, coupleId: props.coupleId, serverUrl, token: props.token, demo: props.demo,
        quality: isWeb ? 'high' : 'medium',
        avatarQuality: isWeb ? 'medium' : 'low',
        storage,
        onUi: setUi,
        onPhoto: setPhoto,
      });
      (globalThis as any).__loveverse = rt.current; // dev/testing hook (inspect FPS, state)
    },
    // the runtime is rebuilt only when identity or couple changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.me.userId, props.partner?.userId, props.coupleId]
  );

  useEffect(() => () => rt.current?.dispose(), []);

  // web: own canvas so we control context attributes, input and photo capture
  useEffect(() => {
    if (!isWeb || !size.w || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const pr = Math.min(2, window.devicePixelRatio || 1);
    if (!rt.current) {
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) {
        setUi((u) => ({ ...(u || ({} as UiState)), error: 'WebGL2 is not available in this browser.' } as UiState));
        return;
      }
      boot(gl, canvas, size.w, size.h, pr);
    } else {
      rt.current.resize(size.w, size.h, pr);
    }
  }, [size.w, size.h, boot]);

  // keep the avatar in sync with the studio
  useEffect(() => {
    rt.current?.updateAvatar(props.avatarConfig);
  }, [props.avatarConfig]);

  // keyboard + mouse (web)
  useEffect(() => {
    if (!isWeb) return;
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (typing()) return;
      rt.current?.unlockAudio();
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        rt.current?.setKey(e.code, true);
        e.preventDefault();
      }
      if (e.code === 'KeyE' || e.code === 'Space') {
        rt.current?.contextAction();
        e.preventDefault();
      }
      if (e.code === 'KeyQ') setWheel((w) => !w);
      if (e.code === 'Escape') {
        setWheel(false);
        setSettings(false);
      }
    };
    const up = (e: KeyboardEvent) => rt.current?.setKey(e.code, false);
    const blur = () => ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].forEach((k) => rt.current?.setKey(k, false));
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    if (!isWeb || !canvasRef.current) return;
    const c = canvasRef.current;
    let drag: { x: number; y: number; id: number } | null = null;
    const pd = (e: PointerEvent) => {
      rt.current?.unlockAudio();
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      c.setPointerCapture(e.pointerId);
    };
    const pm = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      rt.current?.orbit(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const pu = () => (drag = null);
    const wheelEv = (e: WheelEvent) => {
      rt.current?.zoom(Math.sign(e.deltaY) * 0.08);
      e.preventDefault();
    };
    c.addEventListener('pointerdown', pd);
    c.addEventListener('pointermove', pm);
    c.addEventListener('pointerup', pu);
    c.addEventListener('pointercancel', pu);
    c.addEventListener('wheel', wheelEv, { passive: false });
    return () => {
      c.removeEventListener('pointerdown', pd);
      c.removeEventListener('pointermove', pm);
      c.removeEventListener('pointerup', pu);
      c.removeEventListener('pointercancel', pu);
      c.removeEventListener('wheel', wheelEv);
    };
  }, [size.w > 0]);

  // native: orbit with a one-finger drag outside the joystick
  const orbitResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !isWeb,
        onMoveShouldSetPanResponder: () => !isWeb,
        onPanResponderMove: (_e, g) => {
          rt.current?.orbit(g.dx - ((orbitResponder as any)._lx || 0), g.dy - ((orbitResponder as any)._ly || 0));
          (orbitResponder as any)._lx = g.dx;
          (orbitResponder as any)._ly = g.dy;
        },
        onPanResponderRelease: () => {
          (orbitResponder as any)._lx = 0;
          (orbitResponder as any)._ly = 0;
        },
      }),
    []
  );

  // toast lifecycle
  useEffect(() => {
    if (ui?.toast && ui.toast.id !== lastToast.current) {
      lastToast.current = ui.toast.id;
      setToast(ui.toast.text);
      const t = setTimeout(() => setToast(null), 3200);
      return () => clearTimeout(t);
    }
  }, [ui?.toast?.id]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ w: Math.round(width), h: Math.round(height) });
  };

  const act = (meta: InteractionMeta) => {
    setWheel(false);
    rt.current?.interact(meta.id);
  };

  const conn = ui?.conn;
  const connLabel =
    conn === 'online' ? (ui?.partner?.online ? 'Together now' : 'Online · waiting for partner') : conn === 'connecting' ? 'Connecting…' : conn === 'local' ? 'This device only' : conn === 'denied' ? 'Not connected' : 'Offline · reconnecting';
  const connColor = conn === 'online' ? (ui?.partner?.online ? '#7CE3A1' : '#FFD27A') : conn === 'connecting' ? '#FFD27A' : '#FF8E8E';
  const world = ui?.world;
  const offerLeft = ui?.offer ? Math.max(0, Math.ceil((ui.offer.expiresAt - Date.now() - (ui.serverTimeOffset || 0)) / 1000)) : 0;

  return (
    <View style={styles.root} onLayout={onLayout}>
      {isWeb ? (
        size.w > 0 &&
        React.createElement('canvas', {
          ref: canvasRef,
          width: Math.round(size.w * Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1)),
          height: Math.round(size.h * Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1)),
          style: { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', touchAction: 'none', outline: 'none', cursor: 'grab' },
          'data-testid': 'loveverse-world-canvas',
        })
      ) : (
        <View style={StyleSheet.absoluteFill} {...orbitResponder.panHandlers}>
          {size.w > 0 && (
            <GLView
              style={StyleSheet.absoluteFill}
              onContextCreate={(gl) => boot(gl, undefined, gl.drawingBufferWidth, gl.drawingBufferHeight, 1, () => (gl as any).endFrameEXP())}
            />
          )}
        </View>
      )}

      {/* partner name tag */}
      {ui?.partnerTag?.visible && ui.partner && (
        <View pointerEvents="none" style={[styles.nameTag, { left: ui.partnerTag.x - 60, top: ui.partnerTag.y - 26 }]}>
          <Text style={styles.nameTagText} numberOfLines={1}>
            {ui.partner.name}
            {ui.partner.online ? '' : ' · away'}
          </Text>
        </View>
      )}

      {/* ---------------------------------------------------- top-left */}
      <View style={styles.topLeft} pointerEvents="box-none">
        <View style={styles.glass}>
          <View style={[styles.dot, { backgroundColor: connColor }]} />
          <View>
            <Text style={styles.title} numberOfLines={1}>
              {ui?.partner ? `${ui.meName} & ${ui.partner.name}` : ui?.meName || ''}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {connLabel}
              {ui?.zone ? ` · ${ui.zone}` : ''}
            </Text>
          </View>
        </View>
        {(conn === 'denied' || conn === 'offline' || conn === 'local') && ui?.connDetail ? (
          <Text style={styles.connDetail} numberOfLines={2}>
            {ui.connDetail}
          </Text>
        ) : null}
        {showPerf && ui && (
          <Text style={styles.perf}>
            {ui.perf.fps} fps · {ui.perf.frameMs} ms · {ui.perf.drawCalls} draws · {(ui.perf.triangles / 1000).toFixed(0)}k tris
            {ui.perf.avatarBuildMs.length ? ` · avatars ${ui.perf.avatarBuildMs.join('/')} ms` : ''}
            {ui.rtt ? ` · rtt ${Math.round(ui.rtt)} ms` : ''}
          </Text>
        )}
      </View>

      {/* ---------------------------------------------------- top-right */}
      <View style={styles.topRight} pointerEvents="box-none">
        <RoundBtn icon="⚙️" label="Settings" onPress={() => setSettings(true)} />
        <RoundBtn icon={ui?.camera === 'overview' ? '🏠' : '🎥'} label="Camera view" onPress={() => rt.current?.setCameraMode(ui?.camera === 'overview' ? 'follow' : 'overview')} />
        <RoundBtn icon={ui?.sound === false ? '🔇' : '🔊'} label="Sound" onPress={() => rt.current?.setSound(!(ui?.sound ?? true))} />
        <RoundBtn icon="📸" label="Take photo" onPress={() => rt.current?.takePhoto()} />
      </View>

      {/* ---------------------------------------------------- offers & sessions */}
      {ui?.offer && (
        <View style={styles.offer}>
          <Text style={styles.offerIcon}>{ui.offer.icon}</Text>
          <Text style={styles.offerText}>
            {ui.offer.fromName} would like to {ui.offer.label.toLowerCase()}
          </Text>
          <Text style={styles.offerTimer}>{offerLeft}s</Text>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" style={[styles.pill, styles.pillPrimary]} onPress={() => rt.current?.respond(true)}>
              <Text style={styles.pillTextDark}>Yes 💞</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.pill} onPress={() => rt.current?.respond(false)}>
              <Text style={styles.pillText}>Maybe later</Text>
            </Pressable>
          </View>
        </View>
      )}
      {ui?.pending && !ui.offer && (
        <View style={styles.statusPill}>
          <Text style={styles.statusText}>
            {ui.pending.icon} Asking {ui.partner?.name || 'your partner'} to {ui.pending.label.toLowerCase()}…
          </Text>
          <Pressable accessibilityRole="button" onPress={() => rt.current?.cancel()}>
            <Text style={styles.statusAction}>Cancel</Text>
          </Pressable>
        </View>
      )}
      {toast && (
        <View pointerEvents="none" style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* ---------------------------------------------------- bottom */}
      <Joystick onMove={(x, y) => rt.current?.setMove(x, y)} />
      <View style={styles.bottomCenter} pointerEvents="box-none">
        {ui?.session ? (
          <Pressable accessibilityRole="button" style={[styles.context, styles.contextSession]} onPress={() => rt.current?.cancel()}>
            <Text style={styles.contextIcon}>{ui.session.icon}</Text>
            <Text style={styles.contextText}>
              {ui.session.label}
              {ui.session.phase === 'approach' ? ' · getting close…' : ''} — {ui.context?.label || 'Stop'}
            </Text>
          </Pressable>
        ) : ui?.context ? (
          <Pressable accessibilityRole="button" style={styles.context} onPress={() => rt.current?.contextAction()}>
            <Text style={styles.contextIcon}>{ui.context.icon}</Text>
            <Text style={styles.contextText}>{ui.context.label}</Text>
            {isWeb && <Text style={styles.kbd}>E</Text>}
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Couple moments" style={styles.wheelBtn} onPress={() => setWheel(true)}>
          <Text style={styles.wheelIcon}>💞</Text>
        </Pressable>
      </View>

      {/* ---------------------------------------------------- loading / error */}
      {ui?.loading && (
        <View style={styles.loading} pointerEvents="none">
          <Text style={styles.loadingTitle}>{ui.loading.stage}</Text>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${Math.round(ui.loading.progress * 100)}%` }]} />
          </View>
        </View>
      )}
      {!ui && (
        <View style={styles.loading} pointerEvents="none">
          <Text style={styles.loadingTitle}>Opening your home…</Text>
        </View>
      )}
      {ui?.error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{ui.error}</Text>
        </View>
      )}

      {/* ---------------------------------------------------- interaction wheel */}
      <Modal visible={wheel} transparent animationType="fade" onRequestClose={() => setWheel(false)}>
        <Pressable style={styles.scrim} onPress={() => setWheel(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <Text style={styles.sheetTitle}>Couple moments</Text>
            <Text style={styles.sheetSub}>
              {ui?.partner?.online ? `Moments marked 💌 ask ${ui.partner.name} first.` : 'Your partner is away — solo moments still work.'}
            </Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {(['affection', 'playful', 'daily'] as const).map((cat) => (
                <View key={cat}>
                  <Text style={styles.cat}>{cat === 'affection' ? 'Affection' : cat === 'playful' ? 'Playful' : 'Everyday life'}</Text>
                  <View style={styles.grid}>
                    {WHEEL.filter((m) => m.category === cat).map((m) => {
                      const disabled = m.paired && !ui?.partner?.online;
                      return (
                        <Pressable
                          key={m.id}
                          accessibilityRole="button"
                          accessibilityLabel={m.label}
                          disabled={disabled}
                          onPress={() => act(m)}
                          style={({ pressed }) => [styles.cell, disabled && styles.cellDisabled, pressed && { transform: [{ scale: 0.95 }] }]}
                        >
                          <Text style={styles.cellIcon}>{m.icon}</Text>
                          <Text style={styles.cellLabel} numberOfLines={1}>
                            {m.label}
                            {m.accept ? ' 💌' : ''}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
              <Text style={styles.cat}>Mood</Text>
              <View style={styles.grid}>
                {MOODS.map((m) => (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Mood ${m.id}`}
                    onPress={() => {
                      rt.current?.setExpression(m.id);
                      props.onExpression?.(m.id);
                    }}
                    style={[styles.mood, ui?.expression === m.id && styles.moodActive]}
                  >
                    <Text style={styles.cellIcon}>{m.icon}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.cat}>Send a reaction</Text>
              <View style={styles.grid}>
                {['❤️', '😘', '🥰', '😂', '🔥'].map((e) => (
                  <Pressable key={e} accessibilityRole="button" accessibilityLabel={`React ${e}`} style={styles.mood} onPress={() => rt.current?.react(e)}>
                    <Text style={styles.cellIcon}>{e}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ---------------------------------------------------- settings */}
      <Modal visible={settings} transparent animationType="fade" onRequestClose={() => setSettings(false)}>
        <Pressable style={styles.scrim} onPress={() => setSettings(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <Text style={styles.sheetTitle}>Our home</Text>
            <ScrollView style={{ maxHeight: 460 }}>
              <Text style={styles.cat}>Light & weather {world?.preset ? `· ${PRESET_LABELS[world.preset] || world.preset}` : ''}</Text>
              <View style={styles.grid}>
                {Object.keys(PRESETS).map((p) => (
                  <Pressable key={p} accessibilityRole="button" style={[styles.chip, world?.preset === p && styles.chipActive]} onPress={() => rt.current?.setWorld('preset', p)}>
                    <Text style={styles.chipText}>{PRESET_LABELS[p]}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.cat}>Lights & things</Text>
              <View style={styles.grid}>
                {(
                  [
                    ['floor_lamp', '💡 Floor lamp'], ['bedside_lamps', '🛏 Bedside lamps'], ['ceiling', '🔆 Ceiling light'], ['fairy_lights', '✨ Fairy lights'],
                    ['fireplace', '🔥 Fireplace'], ['candles', '🕯 Candles'], ['tv', '📺 TV'], ['music', '🎶 Music'], ['stove', '🫖 Stove'], ['door', '🚪 Door'],
                  ] as const
                ).map(([k, label]) => {
                  const on = !!(world as any)?.[k];
                  return (
                    <Pressable key={k} accessibilityRole="switch" accessibilityState={{ checked: on }} style={[styles.chip, on && styles.chipActive]} onPress={() => rt.current?.setWorld(k as any, !on)}>
                      <Text style={styles.chipText}>{label}</Text>
                    </Pressable>
                  );
                })}
                <Pressable accessibilityRole="switch" style={[styles.chip, world?.curtains === 'closed' && styles.chipActive]} onPress={() => rt.current?.setWorld('curtains', world?.curtains === 'closed' ? 'open' : 'closed')}>
                  <Text style={styles.chipText}>🪟 Curtains {world?.curtains === 'closed' ? 'closed' : 'open'}</Text>
                </Pressable>
              </View>
              <Text style={styles.cat}>You</Text>
              <View style={styles.grid}>
                <Pressable accessibilityRole="button" style={styles.chip} onPress={() => { setSettings(false); props.onOpenAvatarStudio(); }}>
                  <Text style={styles.chipText}>✨ Avatar studio</Text>
                </Pressable>
                {props.onOpenDecorator && (
                  <Pressable accessibilityRole="button" style={styles.chip} onPress={() => { setSettings(false); props.onOpenDecorator!(); }}>
                    <Text style={styles.chipText}>🛋 Room designer (classic)</Text>
                  </Pressable>
                )}
                <Pressable accessibilityRole="switch" style={[styles.chip, showPerf && styles.chipActive]} onPress={() => setShowPerf((v) => !v)}>
                  <Text style={styles.chipText}>📈 Performance overlay</Text>
                </Pressable>
              </View>
              {ui?.stats && Object.keys(ui.stats).length > 0 && (
                <>
                  <Text style={styles.cat}>Our moments</Text>
                  <Text style={styles.statsText}>
                    {Object.entries(ui.stats)
                      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
                      .join('  ·  ')}
                  </Text>
                </>
              )}
              <Text style={styles.help}>
                {isWeb ? 'Move: WASD / arrows (Shift to run) · Look: drag · Zoom: wheel · Interact: E · Moments: Q' : 'Move with the joystick · drag to look around'}
              </Text>
              {props.extraSettings}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ---------------------------------------------------- photo */}
      <Modal visible={!!photo} transparent animationType="fade" onRequestClose={() => setPhoto(null)}>
        <Pressable style={styles.scrim} onPress={() => setPhoto(null)}>
          <View style={styles.photoBox}>
            {photo && <Image source={{ uri: photo }} style={styles.photo} resizeMode="contain" />}
            <View style={styles.row}>
              {isWeb && photo && (
                <Pressable
                  accessibilityRole="button"
                  style={[styles.pill, styles.pillPrimary]}
                  onPress={() => {
                    const a = document.createElement('a');
                    a.href = photo;
                    a.download = `loveverse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
                    a.click();
                  }}
                >
                  <Text style={styles.pillTextDark}>Save photo</Text>
                </Pressable>
              )}
              <Pressable accessibilityRole="button" style={styles.pill} onPress={() => setPhoto(null)}>
                <Text style={styles.pillText}>Close</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function RoundBtn({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.round, pressed && { transform: [{ scale: 0.92 }] }]}>
      <Text style={styles.roundIcon}>{icon}</Text>
    </Pressable>
  );
}

function Joystick({ onMove }: { onMove: (x: number, y: number) => void }) {
  const R = 52;
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const origin = useRef({ x: 0, y: 0 });
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          origin.current = { x: 0, y: 0 };
        },
        onPanResponderMove: (_e, g) => {
          let x = g.dx, y = g.dy;
          const l = Math.hypot(x, y);
          if (l > R) {
            x = (x / l) * R;
            y = (y / l) * R;
          }
          setKnob({ x, y });
          onMove(x / R, -y / R);
        },
        onPanResponderRelease: () => {
          setKnob({ x: 0, y: 0 });
          onMove(0, 0);
        },
        onPanResponderTerminate: () => {
          setKnob({ x: 0, y: 0 });
          onMove(0, 0);
        },
      }),
    [onMove]
  );
  return (
    <View style={styles.joyBase} {...responder.panHandlers} accessibilityLabel="Movement joystick">
      <View style={[styles.joyKnob, { transform: [{ translateX: knob.x }, { translateY: knob.y }] }]} />
    </View>
  );
}

const glass = {
  backgroundColor: 'rgba(28, 20, 34, 0.42)',
  borderColor: 'rgba(255,255,255,0.18)',
  borderWidth: 1,
  ...(isWeb ? ({ backdropFilter: 'blur(14px)' } as any) : {}),
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#17121c', overflow: 'hidden' },
  topLeft: { position: 'absolute', top: 14, left: 14, maxWidth: 360 },
  glass: { ...glass, flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16 },
  dot: { width: 9, height: 9, borderRadius: 5, marginRight: 10 },
  title: { color: '#fff', fontWeight: '800', fontSize: 14 },
  sub: { color: 'rgba(255,255,255,0.78)', fontSize: 11, marginTop: 1 },
  connDetail: { color: 'rgba(255,230,230,0.92)', fontSize: 11, marginTop: 6, ...glass, padding: 6, borderRadius: 10 },
  perf: { color: '#d9ffe4', fontSize: 10.5, marginTop: 6, ...glass, padding: 6, borderRadius: 10, fontFamily: isWeb ? 'monospace' : undefined },
  topRight: { position: 'absolute', top: 14, right: 14, flexDirection: 'row', gap: 8 },
  round: { ...glass, width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  roundIcon: { fontSize: 18 },
  nameTag: { position: 'absolute', width: 120, alignItems: 'center' },
  nameTagText: { color: '#fff', fontWeight: '800', fontSize: 12, ...glass, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  offer: { position: 'absolute', top: 76, alignSelf: 'center', ...glass, backgroundColor: 'rgba(48, 22, 46, 0.72)', borderRadius: 20, padding: 16, alignItems: 'center', minWidth: 260 },
  offerIcon: { fontSize: 34 },
  offerText: { color: '#fff', fontWeight: '800', fontSize: 15, marginTop: 4, textAlign: 'center' },
  offerTimer: { color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 2 },
  row: { flexDirection: 'row', gap: 10, marginTop: 10, justifyContent: 'center' },
  pill: { paddingVertical: 9, paddingHorizontal: 16, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.14)' },
  pillPrimary: { backgroundColor: '#FFB3C7' },
  pillText: { color: '#fff', fontWeight: '700' },
  pillTextDark: { color: '#3a1027', fontWeight: '800' },
  statusPill: { position: 'absolute', top: 76, alignSelf: 'center', ...glass, borderRadius: 18, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  statusText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  statusAction: { color: '#FFB3C7', fontWeight: '800', fontSize: 13 },
  toast: { position: 'absolute', top: 130, alignSelf: 'center', ...glass, borderRadius: 16, paddingVertical: 8, paddingHorizontal: 14, maxWidth: 420 },
  toastText: { color: '#fff', fontWeight: '600', fontSize: 13, textAlign: 'center' },
  bottomCenter: { position: 'absolute', bottom: 22, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 12 },
  context: { ...glass, flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 18, borderRadius: 26, backgroundColor: 'rgba(255, 245, 250, 0.2)' },
  contextSession: { backgroundColor: 'rgba(255, 179, 199, 0.28)' },
  contextIcon: { fontSize: 20, marginRight: 8 },
  contextText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  kbd: { color: 'rgba(255,255,255,0.75)', fontSize: 10, marginLeft: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  wheelBtn: { width: 58, height: 58, borderRadius: 29, backgroundColor: 'rgba(255, 140, 175, 0.85)', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.6)' },
  wheelIcon: { fontSize: 26 },
  joyBase: { position: 'absolute', left: 22, bottom: 22, width: 120, height: 120, borderRadius: 60, ...glass, alignItems: 'center', justifyContent: 'center' },
  joyKnob: { width: 50, height: 50, borderRadius: 25, backgroundColor: 'rgba(255,255,255,0.75)' },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(23,18,28,0.35)' },
  loadingTitle: { color: '#fff', fontWeight: '800', fontSize: 16, marginBottom: 12 },
  bar: { width: 220, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: '#FFB3C7' },
  errorBox: { position: 'absolute', bottom: 100, alignSelf: 'center', backgroundColor: 'rgba(120,20,40,0.85)', padding: 12, borderRadius: 12, maxWidth: 480 },
  errorText: { color: '#fff', fontWeight: '700' },
  scrim: { flex: 1, backgroundColor: 'rgba(10,6,14,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  sheet: { width: '100%', maxWidth: 560, borderRadius: 22, padding: 18, backgroundColor: 'rgba(36, 24, 42, 0.94)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  sheetTitle: { color: '#fff', fontWeight: '900', fontSize: 20 },
  sheetSub: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 2, marginBottom: 6 },
  cat: { color: '#FFB3C7', fontWeight: '800', fontSize: 12, marginTop: 14, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { width: 118, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center' },
  cellDisabled: { opacity: 0.35 },
  cellIcon: { fontSize: 22 },
  cellLabel: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4 },
  mood: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  moodActive: { backgroundColor: 'rgba(255,179,199,0.45)' },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.08)' },
  chipActive: { backgroundColor: 'rgba(255,179,199,0.42)' },
  chipText: { color: '#fff', fontWeight: '700', fontSize: 12.5 },
  statsText: { color: 'rgba(255,255,255,0.85)', fontSize: 12, lineHeight: 18 },
  help: { color: 'rgba(255,255,255,0.55)', fontSize: 11, marginTop: 16 },
  photoBox: { width: '100%', maxWidth: 820, alignItems: 'center' },
  photo: { width: '100%', height: 460, borderRadius: 14 },
});

export default LoveWorldView;
