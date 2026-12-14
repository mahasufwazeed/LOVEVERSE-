// LoveVerse world protocol v1 (JSON over WebSocket). Types only.

export const PROTOCOL_VERSION = 1;

export interface NetPose {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  /** locomotion / posture */
  mode: 'free' | 'seated' | 'lying' | 'action';
  slot?: string | null;
  expr: string;
  jump?: number; // jump start (server ms) if airborne
  emote?: string | null; // solo emote id currently playing
  emoteAt?: number;
}

export interface PeerInfo {
  userId: string;
  displayName: string;
  role: 'him' | 'her' | 'partner';
  avatar: Record<string, unknown>;
  online: boolean;
  pose?: NetPose;
}

export interface InteractionSession {
  sessionId: string;
  kind: string;
  initiator: string;
  receiver: string | null;
  startAt: number;
  actionAt: number;
  endAt: number | null;
  anchors: Record<string, { x: number; z: number; yaw: number; slot?: string }>;
  paths: Record<string, [number, number][]>;
  starts: Record<string, { x: number; z: number; yaw: number }>;
}

export type ClientMsg =
  | { t: 'hello'; v: number; coupleId: string; userId: string; displayName: string; role: PeerInfo['role']; avatar: Record<string, unknown>; token?: string; demo?: boolean }
  | { t: 'ping'; c: number }
  | { t: 'state'; seq: number; pose: NetPose }
  | { t: 'avatar'; avatar: Record<string, unknown> }
  | { t: 'interact'; reqId: string; kind: string }
  | { t: 'respond'; sessionId: string; accept: boolean }
  | { t: 'cancel'; sessionId: string }
  | { t: 'world'; key: string; value: unknown }
  | { t: 'react'; emoji: string };

export type ServerMsg =
  | { t: 'welcome'; userId: string; serverTime: number; world: Record<string, unknown>; peers: PeerInfo[]; session: InteractionSession | null; stats: Record<string, number>; you: { pose?: NetPose } }
  | { t: 'pong'; c: number; s: number }
  | { t: 'peer'; peer: PeerInfo }
  | { t: 'peer_left'; userId: string }
  | { t: 'peer_state'; userId: string; seq: number; s: number; pose: NetPose }
  | { t: 'correct'; pose: NetPose; reason: string }
  | { t: 'offer'; sessionId: string; kind: string; from: string; expiresAt: number }
  | { t: 'pending'; sessionId: string; kind: string; to: string; expiresAt: number; reqId: string }
  | { t: 'start'; session: InteractionSession }
  | { t: 'end'; sessionId: string; reason: 'completed' | 'cancelled' | 'declined' | 'timeout' | 'disconnect'; finals?: Record<string, { x: number; z: number; yaw: number }> }
  | { t: 'denied'; reqId: string; reason: string }
  | { t: 'world'; key: string; value: unknown; by: string }
  | { t: 'react'; userId: string; emoji: string }
  | { t: 'stats'; stats: Record<string, number> }
  | { t: 'error'; message: string };
