# Game development setup

## Decision
Use Three.js for a browser-first vertical slice integrated into the existing LoveVerse app only after the game runs independently. The existing app already uses Expo and Three.js, so do not install a new renderer into the root without checking compatibility. The existing optional Unreal Pixel Streaming path remains available for a separately evaluated native/high-fidelity build.

## Windows / PowerShell
Install Git and a supported Node.js LTS (22.20+ for the skills CLI). In the repository root:

```powershell
node --version
git --version
npm ci --legacy-peer-deps
npm test -- --runInBand
npm run web
```

Use the URL printed by Expo. If the browser fails to open, inspect the terminal first and check the actual port. The web pre-script prepares vendor dependencies and requires Git/network access. Configure the public Supabase variables as documented in README.md if testing paired online features; never commit credentials. In a separate terminal, use `npm run build:web` to check production export. If installation fails, inspect the lockfile and Expo SDK compatibility before changing dependency versions.

## Install coding-agent skills
The recommended community skill pack is https://github.com/majidmanzarpour/threejs-game-skills (MIT). Review its SKILL.md files, helper scripts and installer; then, from the repo root, preview and install project-scoped skills for Codex:

```powershell
npx skills add majidmanzarpour/threejs-game-skills --list
npx skills add majidmanzarpour/threejs-game-skills --skill '*' -a codex
```

Select the project scope if prompted. For Claude Code, replace `-a codex` with `-a claude-code`. Restart/reopen the coding agent and invoke `$threejs-game-director` in Codex. External skills are instructions/tools, not a guarantee of game quality. Review upstream revisions and record the revision installed before use.

Optional broader skill library: https://github.com/gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0). Avoid installing overlapping packs by default.

## Reference repositories
- https://github.com/mrdoob/three.js — rendering, cameras, animation, loaders and official examples (MIT).
- https://github.com/dimforge/rapier/tree/master/typescript — physics bindings; evaluate @dimforge/rapier3d-compat in the isolated browser module.
- https://github.com/pmndrs/ecctrl — character controller reference if React Three Fiber is selected for the isolated module. Do not assume compatibility with the existing Expo React version.
- https://github.com/gdquest-demos/godot-4-3d-third-person-controller — alternate Godot reference, not a dependency of the current Three.js build.

Use original or appropriately licensed assets; record attribution and license terms in an asset manifest. No paid API keys are needed for the core setup.

## Kickoff prompt for the coding agent
Use threejs-game-director and AGENTS.md. First get the current LoveVerse app running and document exact failures. Then design and implement an independent, original cinematic 3D co-op adventure vertical slice: two animated characters, third-person cameras, controller and keyboard input, physical interactions, one cooperative puzzle, one emotional story sequence, checkpoints and an accessible pause menu. Use real 3D assets, lighting, spatial audio and smooth motion. Keep the existing app intact. Test in a real browser with Playwright or equivalent, capture screenshots, inspect errors, verify completion with input and record performance. Expand toward a measured three-hour campaign only after the vertical slice passes. Do not claim the game runs until verified.

## Setup status
This branch contains instructions only. Dependencies, external skills, runtime builds and browser tests still need to be executed on a development machine. No application source or package versions have been changed by this setup.
