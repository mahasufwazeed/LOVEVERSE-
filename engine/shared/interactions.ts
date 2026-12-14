// Couple interaction catalogue shared by clients and the world server.
// Self-contained (no imports) so the Node server can load it directly.

export type Formation = 'face' | 'side' | 'slots' | 'slot' | 'solo';
export type InteractionCategory = 'affection' | 'playful' | 'daily';

export interface InteractionMeta {
  id: string;
  label: string;
  icon: string;
  category: InteractionCategory;
  paired: boolean;
  /** receiver must accept before it starts */
  accept: boolean;
  formation: Formation;
  /** face: pelvis-to-pelvis distance; side: lateral spacing */
  distance?: number;
  /** candidate slot pairs (slots) or single slots (slot) */
  slots?: string[][];
  /** action length in seconds; 0 = loops until cancelled */
  duration: number;
  /** [initiator, receiver] expressions */
  expression: [string, string];
  camera: 'faces' | 'wide' | 'selfie' | 'follow';
  /** optional world change while active */
  world?: Record<string, string | boolean>;
  /** statistic incremented on completion */
  stat?: string;
  /** both partners can keep walking (hand in hand) */
  mobile?: boolean;
}

const SOFA_PAIRS = [['sofa_1', 'sofa_2'], ['sofa_2', 'sofa_3']];

export const INTERACTIONS: InteractionMeta[] = [
  // ---------------- affection
  { id: 'hug', label: 'Hug', icon: '🤗', category: 'affection', paired: true, accept: false, formation: 'face', distance: 0.27, duration: 6, expression: ['loving', 'loving'], camera: 'faces', stat: 'hugs' },
  { id: 'long_hug', label: 'Long hug', icon: '🫂', category: 'affection', paired: true, accept: false, formation: 'face', distance: 0.26, duration: 0, expression: ['relaxed', 'loving'], camera: 'faces', stat: 'hugs' },
  { id: 'side_hug', label: 'Side hug', icon: '🤭', category: 'affection', paired: true, accept: false, formation: 'side', distance: 0.36, duration: 5, expression: ['happy', 'happy'], camera: 'faces', stat: 'hugs' },
  { id: 'kiss', label: 'Kiss', icon: '💋', category: 'affection', paired: true, accept: true, formation: 'face', distance: 0.31, duration: 5, expression: ['loving', 'blushing'], camera: 'faces', stat: 'kisses' },
  { id: 'forehead_kiss', label: 'Forehead kiss', icon: '😚', category: 'affection', paired: true, accept: false, formation: 'face', distance: 0.3, duration: 4.5, expression: ['loving', 'relaxed'], camera: 'faces', stat: 'kisses' },
  { id: 'cheek_kiss', label: 'Cheek kiss', icon: '😙', category: 'affection', paired: true, accept: false, formation: 'face', distance: 0.34, duration: 3.5, expression: ['playful', 'blushing'], camera: 'faces', stat: 'kisses' },
  { id: 'hold_hands', label: 'Hold hands', icon: '🤝', category: 'affection', paired: true, accept: true, formation: 'side', distance: 0.5, duration: 0, expression: ['happy', 'happy'], camera: 'follow', mobile: true, stat: 'hand_holds' },
  { id: 'walk_together', label: 'Walk hand in hand', icon: '👫', category: 'affection', paired: true, accept: true, formation: 'side', distance: 0.5, duration: 0, expression: ['happy', 'relaxed'], camera: 'follow', mobile: true, stat: 'hand_holds' },
  { id: 'cuddle', label: 'Cuddle', icon: '🥰', category: 'affection', paired: true, accept: true, formation: 'slots', slots: SOFA_PAIRS, duration: 0, expression: ['relaxed', 'loving'], camera: 'wide', stat: 'cuddles' },
  { id: 'head_on_shoulder', label: 'Head on shoulder', icon: '😌', category: 'affection', paired: true, accept: true, formation: 'slots', slots: SOFA_PAIRS, duration: 0, expression: ['relaxed', 'loving'], camera: 'wide', stat: 'cuddles' },
  // ---------------- playful
  { id: 'high_five', label: 'High five', icon: '🙌', category: 'playful', paired: true, accept: false, formation: 'face', distance: 0.74, duration: 2.6, expression: ['excited', 'excited'], camera: 'wide', stat: 'high_fives' },
  { id: 'fist_bump', label: 'Fist bump', icon: '🤜', category: 'playful', paired: true, accept: false, formation: 'face', distance: 0.7, duration: 2.4, expression: ['playful', 'happy'], camera: 'wide', stat: 'high_fives' },
  { id: 'wave', label: 'Wave', icon: '👋', category: 'playful', paired: false, accept: false, formation: 'solo', duration: 2.6, expression: ['happy', 'happy'], camera: 'follow' },
  { id: 'blow_kiss', label: 'Blow a kiss', icon: '😘', category: 'playful', paired: false, accept: false, formation: 'solo', duration: 3, expression: ['playful', 'blushing'], camera: 'follow', stat: 'kisses' },
  { id: 'flying_hearts', label: 'Send hearts', icon: '💕', category: 'playful', paired: false, accept: false, formation: 'solo', duration: 3.2, expression: ['excited', 'loving'], camera: 'follow' },
  { id: 'playful_dance', label: 'Playful dance', icon: '🕺', category: 'playful', paired: false, accept: false, formation: 'solo', duration: 0, expression: ['laughing', 'happy'], camera: 'wide' },
  { id: 'couple_dance', label: 'Dance together', icon: '💃', category: 'playful', paired: true, accept: true, formation: 'face', distance: 0.36, duration: 0, expression: ['happy', 'loving'], camera: 'wide', world: { music: true }, stat: 'dances' },
  { id: 'spin_partner', label: 'Spin partner', icon: '🌀', category: 'playful', paired: true, accept: true, formation: 'face', distance: 0.55, duration: 4.2, expression: ['laughing', 'excited'], camera: 'wide', stat: 'dances' },
  { id: 'give_flowers', label: 'Give flowers', icon: '💐', category: 'playful', paired: true, accept: false, formation: 'face', distance: 0.62, duration: 5.5, expression: ['shy', 'surprised'], camera: 'faces', stat: 'gifts' },
  { id: 'exchange_gifts', label: 'Exchange gifts', icon: '🎁', category: 'playful', paired: true, accept: true, formation: 'face', distance: 0.62, duration: 6, expression: ['excited', 'excited'], camera: 'faces', stat: 'gifts' },
  // ---------------- daily life
  { id: 'sit_together', label: 'Sit together', icon: '🛋️', category: 'daily', paired: true, accept: true, formation: 'slots', slots: SOFA_PAIRS, duration: 0, expression: ['relaxed', 'happy'], camera: 'wide' },
  { id: 'sleep_beside', label: 'Sleep beside', icon: '😴', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['bed_1', 'bed_2']], duration: 0, expression: ['sleepy', 'sleepy'], camera: 'wide', world: { bedside_lamps: false }, stat: 'nights' },
  { id: 'watch_tv', label: 'Watch TV', icon: '📺', category: 'daily', paired: true, accept: true, formation: 'slots', slots: SOFA_PAIRS, duration: 0, expression: ['relaxed', 'happy'], camera: 'wide', world: { tv: true }, stat: 'movie_nights' },
  { id: 'eat_dinner', label: 'Dinner', icon: '🍝', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['chair_a', 'chair_b']], duration: 0, expression: ['happy', 'happy'], camera: 'wide', world: { candles: true }, stat: 'dinners' },
  { id: 'drink_coffee', label: 'Coffee', icon: '☕', category: 'daily', paired: false, accept: false, formation: 'solo', duration: 0, expression: ['relaxed', 'relaxed'], camera: 'follow' },
  { id: 'cook_together', label: 'Cook together', icon: '🍳', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['kitchen_1', 'kitchen_2']], duration: 0, expression: ['happy', 'playful'], camera: 'wide', world: { stove: true }, stat: 'meals_cooked' },
  { id: 'read_book', label: 'Read', icon: '📖', category: 'daily', paired: false, accept: false, formation: 'slot', slots: [['armchair'], ['sofa_1'], ['sofa_3'], ['bed_edge_1']], duration: 0, expression: ['curious', 'curious'], camera: 'follow' },
  { id: 'take_selfie', label: 'Selfie', icon: '🤳', category: 'daily', paired: true, accept: false, formation: 'side', distance: 0.42, duration: 5, expression: ['happy', 'playful'], camera: 'selfie', stat: 'selfies' },
  { id: 'look_at_stars', label: 'Stargaze', icon: '✨', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['window_1', 'window_2']], duration: 0, expression: ['curious', 'loving'], camera: 'wide', world: { preset: 'night', curtains: 'open' }, stat: 'stargazing' },
  { id: 'water_plants', label: 'Water plants', icon: '🪴', category: 'daily', paired: false, accept: false, formation: 'slot', slots: [['plant_big'], ['plant_bed']], duration: 5, expression: ['happy', 'happy'], camera: 'follow', stat: 'plants_watered' },
  { id: 'anniversary', label: 'Celebrate', icon: '🎉', category: 'daily', paired: true, accept: false, formation: 'face', distance: 0.85, duration: 6, expression: ['excited', 'excited'], camera: 'wide', stat: 'celebrations' },
  { id: 'cut_cake', label: 'Birthday cake', icon: '🎂', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['chair_a', 'chair_b']], duration: 7, expression: ['excited', 'happy'], camera: 'wide', world: { candles: true }, stat: 'celebrations' },
  { id: 'fireplace', label: 'By the fire', icon: '🔥', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['fire_1', 'fire_2']], duration: 0, expression: ['relaxed', 'relaxed'], camera: 'wide', world: { fireplace: true }, stat: 'cozy_evenings' },
  { id: 'watch_sunset', label: 'Watch sunset', icon: '🌅', category: 'daily', paired: true, accept: true, formation: 'slots', slots: [['window_1', 'window_2']], duration: 0, expression: ['relaxed', 'loving'], camera: 'wide', world: { preset: 'golden', curtains: 'open' }, stat: 'sunsets' },
  // ---------------- solo furniture use (context actions)
  { id: 'sit', label: 'Sit', icon: '🪑', category: 'daily', paired: false, accept: false, formation: 'slot', slots: [['sofa_1'], ['sofa_2'], ['sofa_3'], ['armchair'], ['chair_a'], ['chair_b'], ['bed_edge_1'], ['bed_edge_2']], duration: 0, expression: ['relaxed', 'relaxed'], camera: 'follow' },
  { id: 'lie_down', label: 'Lie down', icon: '🛏️', category: 'daily', paired: false, accept: false, formation: 'slot', slots: [['bed_1'], ['bed_2']], duration: 0, expression: ['sleepy', 'sleepy'], camera: 'wide' },
];

export const INTERACTION_BY_ID: Record<string, InteractionMeta> = Object.fromEntries(INTERACTIONS.map((i) => [i.id, i]));

/** Interactions shown in the couple wheel (excludes plain furniture use). */
export const WHEEL = INTERACTIONS.filter((i) => i.id !== 'sit' && i.id !== 'lie_down');

export interface Pose2 {
  x: number;
  z: number;
  yaw: number;
}

export const APPROACH_SPEED = 1.15; // m/s
export const ALIGN_MS = 650;

/**
 * Face/side formations: place both partners around their current midpoint,
 * rotating the formation axis until both anchors are walkable.
 */
export function computeFormation(
  meta: InteractionMeta,
  a: Pose2,
  b: Pose2,
  walkable: (x: number, z: number) => boolean
): { a: Pose2; b: Pose2 } | null {
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
  const base = Math.atan2(b.x - a.x, b.z - a.z);
  const half = (meta.distance || 0.4) / 2;
  const centres: [number, number][] = [[mx, mz], [a.x, a.z], [b.x, b.z]];
  for (const [cx, cz] of centres) {
    for (let k = 0; k < 16; k++) {
      const ang = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      const dx = Math.sin(ang), dz = Math.cos(ang);
      let pa: Pose2, pb: Pose2;
      if (meta.formation === 'side') {
        // stand shoulder to shoulder, both facing the same way
        const face = ang + Math.PI / 2;
        pa = { x: cx - dx * half, z: cz - dz * half, yaw: face };
        pb = { x: cx + dx * half, z: cz + dz * half, yaw: face };
      } else {
        pa = { x: cx - dx * half, z: cz - dz * half, yaw: ang };
        pb = { x: cx + dx * half, z: cz + dz * half, yaw: ang + Math.PI };
      }
      // both bodies + a little elbow room need to fit
      const ok = [0, 0.5, 1].every((t) => walkable(pa.x + (pb.x - pa.x) * t, pa.z + (pb.z - pa.z) * t));
      if (ok) return { a: pa, b: pb };
    }
  }
  return null;
}

export function approachDurationMs(lenA: number, lenB: number): number {
  return Math.round(Math.min(7000, Math.max(700, (Math.max(lenA, lenB) / APPROACH_SPEED) * 1000 + ALIGN_MS)));
}
