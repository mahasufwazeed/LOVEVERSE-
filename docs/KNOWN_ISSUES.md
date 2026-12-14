# Known issues and limitations

## Blocked / not started

* **Unreal Engine build**: BLOCKED. Unreal is not installed on the build
  machine. The existing Unreal launcher/pixel-streaming scaffolding is kept.
* **Android APK**: BLOCKED on the build machine (React Native codegen fails
  when the project is built through a `subst` drive; see
  DEVELOPMENT_PROGRESS.md for the error and how to build from a short path).
* **TRELLIS-Studio / live2d-forge integration**: NOT STARTED (licence review
  and consent flow for personal photos required first).
* **Motion-captured animation**: NOT STARTED. All interactions use procedural
  animation (clearly a fallback, documented in ANIMATION_SYSTEM.md).

## Partially verified

* **Supabase accounts on the world server**: code path implemented (token +
  `couple_members` check with the anon key, no service-role key) but not run
  against a real project. Real accounts need the world server deployed with
  `SUPABASE_URL` and `SUPABASE_ANON_KEY`, and a `couple_members` table readable
  by members under RLS.
* **Native (Android/iOS)**: the world view uses `expo-gl` on native; it was not
  run on a device or emulator in this pass. Sound effects (Web Audio) and
  photo saving (browser download) are implemented for web only.
* **Two physical devices**: only two browser tabs on one machine were tested.

## Visual

* Characters are procedural (signed-distance modelled) and stylized; hair is a
  sculpted shell, not strands; clothing does not simulate cloth.
* Hands are slightly small relative to the body; fingers are simple.
* Occasional minor clipping between partners in close interactions (hug arms
  can graze the partner's torso surface).
* No ambient occlusion or bloom yet.

## Performance

* ~500 draw calls and ~300 shadow casters; static geometry is not merged.
* Toggling lamps changes the light count and triggers shader recompiles.
* Avatar build takes 1.3-5 s in the browser; no caching of built meshes yet.
* No automatic quality selection on mobile.

## Tooling

* Jest prints "a worker process has failed to exit gracefully" after the full
  run (all tests pass). A pre-existing suite or a library timer keeps a handle
  open; not yet tracked down with `--detectOpenHandles`.
* The demo login is not persisted, so a full page reload (including Metro
  fast-refresh of engine modules) returns to the sign-in screen. The world
  itself is restored from the server/cache after signing in again.
* Logging out does not reset the demo world; the demo room's data lives in
  `server/data/demo-couple-456.json` (delete the file to reset).
