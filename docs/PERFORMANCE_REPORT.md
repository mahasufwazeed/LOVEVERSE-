# Performance report

Only measured numbers are listed. Anything not measured is marked as such.

## Test machine

* Windows 11 Pro, AMD Radeon integrated graphics
  (`ANGLE (AMD, AMD Radeon(TM) Graphics, Direct3D11)`), Node 26.14.
* Browser: the Chromium-based preview pane of the Claude desktop app,
  viewport 592x748 CSS px at devicePixelRatio 1.25.
* Build: Expo web development bundle (not minified, React dev mode).

## Rendering (web, 2026-12-14)

Measured with `renderer.render()` + `gl.finish()` over 20 frames, apartment
with two characters, "golden"/"night" presets, shadows on (medium quality):

| Metric | Value |
|---|---|
| Frame render time, median | **7.6 ms** |
| Frame render time, 90th percentile | 9.3 ms |
| Earlier run (different camera view) | 11.9 ms with shadows, 10.0 ms without |
| Draw calls | 494-575 (depends on view) |
| Triangles drawn | ~592,000 |
| Meshes in scene / shadow casters | 411 / 301 |
| Visible lights | 6-8 (sun with soft shadows + point lights) |
| Both characters' animation update (gait, IK, face) | 0.22-0.30 ms |
| Whole simulation step (`step()`) | ~1.4 ms |

**Frames per second were not measured reliably.** The preview pane throttles
`requestAnimationFrame` when it is not in the foreground (3.8 rAF/s measured),
so the in-app FPS counter (20-28) reflects throttling, not the GPU. The render
cost above (7.6-11.9 ms) implies the GPU work fits in a 60 fps budget on this
machine, but that is an inference, not a measurement. A real FPS measurement
in a foreground browser window, and on phones, is still to do.

## Avatar generation

| Where | Alex | Emma |
|---|---|---|
| Browser, medium quality (measured 4 runs) | 1.3-2.6 s | 2.6-5.2 s |
| Node/Jest, medium quality, alone | ~9.8 s | ~10.4 s |
| Triangles per character (medium) | ~106-112k | ~111-118k |

Avatars are built asynchronously after the room appears; a loading indicator
is shown in the meantime. The Node/Jest figure is slower because ts-jest runs
unoptimized TypeScript.

## Network

Same-machine, two tabs: RTT 1 ms, clock offset -0.5 ms. Pose updates are
sent at 15 Hz (only when changed). No WAN or mobile-network measurement yet.

## Known costs / next optimizations

* Draw calls: static furniture is many small meshes; merging static geometry
  per material would cut draw calls substantially.
* Shadow casters: 301 casters is high; small props should not cast.
* Toggling lamps changes the visible light count, which makes three.js
  recompile shaders (a visible hitch on first toggle). Keeping lights visible
  with intensity 0 would avoid that.
* Avatar triangle count (~110k each) is high for phones; the `low` quality
  level exists but automatic quality selection on mobile is not implemented.
