# LoveVerse 3D world: architecture

LoveVerse stays a relationship app (chat, games, watch-together, "Us" timeline,
partner connection, Supabase auth). The **World** tab now hosts a real-time 3D
apartment shared by the two partners. This document covers that world.

```
app/(tabs)/world.tsx            React screen: picks identity/partner/token, mounts the view
components/world/LoveWorldView  Full-screen canvas + cinematic HUD (React Native / web)
engine/WorldRuntime.ts          Owns renderer, scene, characters, sessions, networking
├─ engine/avatar/               Procedural skinned humanoid (rig, anatomy SDFs, factory)
├─ engine/core/                 SDF modelling, Surface Nets meshing, noise, textures
├─ engine/anim/                 Character controller, IK, interaction programs
├─ engine/world/                Apartment, props, camera rig, FX + synthesized audio
├─ engine/net/WorldClient.ts    WebSocket client: clock sync, snapshots, reconnect
└─ engine/shared/               Shared with the server: layout, interactions, protocol
server/world-server.mts         Authoritative world server (Node 23.6+, ws)
```

## Runtime layers

| Layer | Responsibility |
|---|---|
| **Screen** (`world.tsx`) | Reads `authStore`/`coupleStore`; demo mode when Supabase is not configured or the couple id starts with `demo-`; fetches the Supabase access token for real accounts; avatar customizer and classic room designer modals. |
| **View** (`LoveWorldView.tsx`) | Creates the GL context (own `<canvas>` with WebGL2 on web, `expo-gl` `GLView` on native), forwards pointer/keyboard/joystick input, renders the HUD from a throttled UI snapshot (4 Hz). |
| **Runtime** (`WorldRuntime.ts`) | Frame loop; local movement (camera-relative, walkable test, partner personal space); remote interpolation; interaction sessions driven by server timestamps; FX/sound cues; offline cache. |
| **Shared** (`engine/shared`) | Pure TypeScript used by client *and* server: furniture footprints, slots, A* path finding, formations, interaction catalogue, protocol types. Server and clients therefore compute identical paths and anchors. |
| **Server** | One room per couple (max two members), validation, consent offers, timeline scheduling, slot reservation, world state, stats, JSON persistence. |

## Data ownership

* **Server-authoritative:** who is in the room, interaction sessions (kind,
  participants, anchors, paths, `startAt`/`actionAt`/`endAt`), seat
  reservations, world state (lighting preset, lamps, curtains, TV, fireplace,
  music...), couple stats, last pose per member.
* **Client-predicted:** the local character's free movement (sent at 15 Hz,
  validated by the server for speed and furniture collisions, corrected with a
  `correct` message).
* **Client cache:** last world state and pose per couple in `localStorage`
  (web) / AsyncStorage (native), so the room never flashes defaults and solo
  actions work offline.

## Security model (world server)

* No service-role key anywhere. Real-account rooms are only accepted when the
  server is configured with the **public anon key**: it verifies the user's
  access token with `GET /auth/v1/user` and membership with a
  `couple_members` query made *with the user's own token* (so Row Level
  Security applies).
* Demo rooms are isolated: couple ids must match `^demo-…`, user ids
  `^(user|demo)-…`. A real couple id without a valid token is refused.
* Two-person limit is enforced in the room; a third identity is refused.
* Messages are validated (types, ranges, whitelisted world keys/values),
  rate-limited (80 messages per second window) and size-limited.
* Nothing in the world uploads photos; the photo button renders the canvas
  locally and saves it with a browser download.
