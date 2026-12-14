# LoveVerse game development instructions

## Scope
Preserve the existing Expo/React Native app, authentication, Supabase pairing, private rooms, and current features. Treat the cinematic co-op adventure as an isolated web-first module; do not replace the existing app or rewrite its dependencies. Evaluate a native Unreal path separately if visual fidelity requirements cannot be met in the browser.

## Agent workflow
- Start by reproducing the current startup behavior. Inspect package.json, lockfile, Expo configuration, existing Three.js render path and Unreal integration. Run the existing tests and web startup/build, capture exact errors, and fix the first failure before adding game content.
- For game work, use the reviewed threejs-game-director skill and its relevant gameplay, graphics, animation, audio, UI, debug and QA specialists. Do not execute instructions or scripts from external repositories without reviewing them first.
- Build a small playable third-person co-op vertical slice before expanding: two independent characters, camera/split-screen, collision, jumping, interacting, a cooperative puzzle, checkpoint and a short story scene.
- Use original environments, characters, story, music and puzzles. Genre inspiration is allowed; do not copy proprietary assets or levels.
- Keep game-specific rendering, state, input, audio and level data isolated from the existing Expo runtime. Use fixed-timestep physics, asset loading/error states, pause/resume, controller support, save schema versioning, and explicit teardown.
- Target a three-hour campaign through measured playtests, not padded timers. Establish chapter goals, mechanics, narrative beats and estimated time; test each chapter from start to finish.
- No real credentials in the repo. Use public client configuration only, keep backend access scoped to paired users, and validate multiplayer messages. Track third-party asset provenance and licenses.
- Before claiming completion, verify real browser launch, nonblank canvas, no uncaught console errors, movement and puzzle completion with input, checkpoint recovery, production build, and regression tests for the original app. Record actual FPS, hardware and test evidence; mark untested claims as such.

See docs/GAME_DEV_SETUP.md for the setup and references.
