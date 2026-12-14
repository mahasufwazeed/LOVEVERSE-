# Changelog

## 2026-12-14: 3D world vertical slice (`feature/vertical-slice`)

### Added
* `engine/`: new 3D world engine.
  * Procedural skinned humanoid generator (SDF anatomy → Surface Nets mesh,
    UE-Mannequin-style skeleton, skin weights, face morph targets).
  * Character controller: gait with foot locking, postures (stand, sit,
    floor, lie), two-bone IK for legs/arms, finger grips, look-at,
    expressions, blinking, inertialized transitions.
  * 36 couple/solo interactions as procedural programs on a shared timeline.
  * Original procedural apartment with interactive furniture, 8 lighting
    presets, rain/snow, fireplace, TV, curtains, lamps, candles, fairy lights.
  * Cinematic camera rig (follow, overview, faces/wide/selfie shots,
    furniture occlusion avoidance, portrait-aware framing).
  * Particle FX and synthesized sound cues and music (web).
  * WebSocket client with clock sync, interpolation, reconnect.
* `server/world-server.mts`: authoritative per-couple world server (two-member
  rooms, demo isolation, Supabase token + membership verification with the
  anon key, consent offers, seat reservations, validation, rate limiting,
  JSON persistence).
* `components/world/LoveWorldView.tsx`: full-screen world view with the
  cinematic HUD (status card, settings/camera/sound/photo, joystick, context
  action, interaction wheel, offer card, photo modal).
* Demo second identity: "Join the demo as Emma (second device or tab)" on the
  sign-in screen (demo mode only).
* Windows launchers: `setup.cmd`, `start-loveverse.cmd`, `stop-loveverse.cmd`
  (`scripts/loveverse.ps1`).
* Tests: `skinnedAvatar`, `worldInteractions`, `worldServer`.
* npm scripts: `world-server`, `typecheck:engine`.
* Docs in `docs/`.

### Changed
* `app/(tabs)/world.tsx` renders the new world (old room designer kept under
  Settings → "Room designer (classic)"; avatar customizer and Unreal launcher
  kept).
* `types/index.ts`: more expressions and optional avatar fields (height,
  build, eye shape, lips, facial hair, makeup, footwear, jewelry).
* `stores/coupleStore.ts`: `setDemoCouple(viewer)` supports viewing as Emma.
* `app/index.tsx`: World tab uses the full screen width.
* `.env.example`: world server settings. `.gitignore`: world saves, launcher
  state.

### Not changed
* Auth, partner connection, chat, games, watch, timeline, database schema and
  existing user data.
