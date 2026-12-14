# Asset pipeline and licensing

## What ships in this build

Every visual and audio asset in the 3D world is **generated at runtime by
LoveVerse code**. No third-party models, textures, animations, fonts or audio
files are bundled by the world feature.

| Asset | Source | Licence |
|---|---|---|
| Characters (body, head, hair, garments, shoes) | `engine/avatar/anatomy.ts` signed-distance models → Surface Nets mesh (`engine/core/sdf.ts`) | Original, part of this repo |
| Skin/fabric/hair detail | Procedural noise in `engine/core/noise.ts` / `textures.ts` | Original |
| Apartment, furniture, art, city backdrop, sky | `engine/world/Apartment.ts` (three.js primitives + generated canvases/shaders) | Original |
| Props | `engine/world/Props.ts` | Original |
| Particles (hearts, sparkles, confetti, notes) | Canvas-generated sprites in `engine/world/Fx.ts` | Original |
| Sound cues and music pad | Web Audio synthesis in `engine/world/Fx.ts` | Original |
| Environment lighting | three.js `RoomEnvironment` (MIT, part of the three package) | MIT |

## Avatar build pipeline

```
AvatarConfig (app) ─► AvatarSpec (proportions, styles, colours)
  ─► rig (bone rest positions from height/build)
  ─► SDF models per part (body, head, hair, top, bottom, shoes, beard)
  ─► Surface Nets polygonization (quality: low/medium/high grid size)
  ─► normals, skin weights (4 per vertex), morph targets (face)
  ─► SkinnedMesh per part, one shared Skeleton
```

Measured build time and size: see `PERFORMANCE_REPORT.md`.

## Reference repositories from the brief

* **TRELLIS-Studio** (image → 3D) and **live2d-forge**: NOT STARTED. Neither is
  integrated or vendored. Before any integration their licences (and the
  licences of the model weights they download) must be reviewed, and personal
  photos must only be processed with explicit consent, never uploaded
  silently to a third party.
* **Unreal Engine**: the repo's existing Unreal launcher/pixel-streaming
  scaffolding is preserved (Settings → Unreal). Unreal is not installed on the
  build machine, so no Unreal build was produced (BLOCKED).

## Replacing procedural assets later

Bone names follow the UE5 Mannequin convention, so GLTF characters with that
skeleton can replace the procedural meshes, and retargeted animation clips can
be layered under the procedural IK/face layers. Any imported asset must be
added to this table with its licence and redistribution terms.
