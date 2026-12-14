# Development progress: 3D world vertical slice

Branch: `feature/vertical-slice` (from `feature/avatar-studio`).
Status keys: IMPLEMENTED (code exists), VERIFIED (exercised and checked),
PARTIALLY VERIFIED, BLOCKED, NOT STARTED.

## Why the old avatars looked primitive

`components/avatars/AvatarRenderer.ts` (`createBitmojiAvatar`) assembled each
character from about 40 separate, unskinned primitive meshes (spheres,
cylinders, boxes) parented to groups. With no skeleton, skin weights or morph
targets, limbs could only rotate as rigid blocks, joints showed seams, faces
could not express anything, and any two-person contact (hug, hand-hold) was
impossible to pose believably. That renderer is still in the repo for the
avatar studio; the World tab now uses the new engine.

## Vertical slice checklist

| Item | Status |
|---|---|
| Open app, sign in or isolated demo | VERIFIED (web) |
| Connect partner (existing partner-ID system, demo pair Alex/Emma) | VERIFIED (demo); real accounts PARTIALLY VERIFIED |
| Detailed apartment (living room, kitchen, dining, bedroom, window/city view, 8 lighting presets, weather) | VERIFIED (web) |
| Two skinned, animated characters (one skeleton each, morph-target faces) | VERIFIED |
| Independent movement (WASD/joystick, run, collision with furniture) | VERIFIED (web) |
| Camera rotation/zoom, follow/overview, cinematic shots with occlusion avoidance | VERIFIED (web) |
| Synchronized hug | VERIFIED (two tabs) |
| Kiss with consent | VERIFIED (two tabs) |
| Hold hands / walk together | IMPLEMENTED, covered by automated tests; hand-holding seen while seated |
| Dance together | IMPLEMENTED, automated program test |
| Sit together on sofa | VERIFIED (two tabs) |
| Bed interaction (sleep beside / lie down) | VERIFIED (two tabs, after fix) |
| Lighting change synced | VERIFIED (two tabs) |
| Avatar customization synced | VERIFIED (two tabs) |
| Save/restore persistent world | VERIFIED (reload + server restart) |
| Demonstrated on two clients | VERIFIED (two browser tabs, one machine) |
| 30+ interactions with initiator/receiver, acceptance, cancellation, shared timing, height adaptation | IMPLEMENTED (36), automated tests VERIFIED |
| Facial expressions, blinking, eye tracking | IMPLEMENTED, visible in browser |
| Interactive furniture with anchors (sofa, bed, chairs, lamps, TV, fireplace, curtains, stove, plants, books, door) | IMPLEMENTED; sofa/bed VERIFIED |
| Sounds | IMPLEMENTED (web, synthesized); not checked by ear |
| Server-authoritative multiplayer | VERIFIED (automated + manual) |
| Minimal cinematic HUD per layout spec | IMPLEMENTED, visible in browser |
| Performance measurement | PARTIALLY VERIFIED (render cost measured; FPS not) |
| Automated tests | VERIFIED: 114/114 |
| Localhost web run | VERIFIED: http://localhost:8081 via start-loveverse.cmd |
| Windows launchers (`setup.cmd`, `start-loveverse.cmd`, `stop-loveverse.cmd`) | VERIFIED: start brought up both servers and the app; stop freed ports 8081 and 8787. `setup.cmd` not tested on a clean machine |
| Android build | BLOCKED on this machine: attempted, failed for a path reason (see below). No APK exists. |
| Unreal Engine | BLOCKED (not installed) |
| TRELLIS / Live2D | NOT STARTED |

## Android

Toolchain found: Android SDK (platforms 35/37, build-tools), JDK 21, Gradle;
NDK 27.1 was installed by the build. `expo prebuild --platform android`
succeeded, then `gradlew assembleRelease` (arm64-v8a) **failed after 13 min**:

```
Execution failed for task ':react-native-gesture-handler:generateCodegenSchemaFromJavaScript'.
> this and base files have different roots: L:\loveverse\node_modules\... and C:\Users\...\loveverse\node_modules\...
```

Cause: the checkout lives in a very deep folder, so it was built through a
`subst` drive (`L:`) to stay under Windows' 260-character path limit. React
Native codegen resolves some files through the drive alias and some to the
real `C:\` path and cannot relate the two. Long-path support is disabled on
this machine (`LongPathsEnabled=0`), so building from the real path is not an
option either.

To build: clone the repository into a short real path (for example
`C:\dev\loveverse`), then `npm install`, `npx expo prebuild --platform android`
and `cd android && gradlew assembleRelease`, or use `eas build -p android`
(already described in the README). Not done here, so no APK was produced and
none is claimed.
