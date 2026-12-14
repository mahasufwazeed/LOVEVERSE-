# Test report (2026-12-14)

## Automated: `npx jest`

**17 suites, 114 tests, all passing** (full run on Windows, Node 26).
Jest prints a "worker process has failed to exit gracefully" warning at the
end of the full run; see KNOWN_ISSUES.

New suites for the 3D world:

| Suite | Tests | What it covers |
|---|---|---|
| `tests/skinnedAvatar.test.ts` | 4 | Avatars are skinned meshes on one skeleton with UE-style bone names, normalized 4-influence weights, face morph targets, feet on the floor, build time ceiling |
| `tests/worldInteractions.test.ts` | 15 | Path finding around furniture, determinism, every slot reachable; face/side formations incl. near walls; catalogue of 30+ interactions, each with a program and valid slots; two-bone IK accuracy; every interaction program yields finite normalized rotations on real rigs; hug hands reach partner's back; kiss mouths meet; high-five palms meet; seated pelvis height; lying orientation |
| `tests/worldServer.test.ts` | 8 | Real server process and real WebSocket clients: health; two partners join and a third is refused; room isolation; real couple ids require sign-in; duplicate sequence numbers ignored; teleport/furniture movement corrected; shared timeline for a paired action and stats on completion; consent offer/decline/accept/cancel; busy partner protection; seat reservations never collide; world state validation, broadcast and disk persistence |

Pre-existing suites (14) still pass unchanged.

Type-checks: `npx tsc --noEmit` (whole app) and `npm run typecheck:engine`
(engine + world server, strict): no errors.

## Manual: two clients in a browser (localhost:8081 + world server :8787)

Two tabs on one machine, signed in as Alex and Emma (demo room), started via
`start-loveverse.cmd`:

| Scenario | Result |
|---|---|
| Both avatars render as skinned, animated characters in the apartment | PASS |
| Presence: "Together now", partner name tag, join toast | PASS |
| Hug (initiated in one tab) plays in both tabs, stats +1 on both | PASS |
| Kiss: offer card in the partner's tab, accept, synchronized kiss | PASS |
| Sit together on the sofa (consent), holding hands, camera frames from the front | PASS (after camera fix) |
| Sleep beside: both lie on the bed, heads on pillows, facing each other, eyes closed | PASS (after orientation fix) |
| Lighting preset change propagates and persists | PASS |
| Avatar change (hair/colours) in one tab rebuilds the character in the other | PASS |
| Persistence: world, stats and avatars restored after page reload and server restart | PASS |
| Positions agree between tabs after a session | PASS |

Bugs found and fixed during this pass: close-up camera too tight on portrait
screens; furniture occluding the camera; wide shot showing backs of seated
couples; tops shrink-wrapping the seat ("diaper" silhouette) and hem gaps;
bowl-shaped short hair; lying partners rolled away from each other and heads
short of the pillows; high-five palm contact; server test port file clobbering
the dev launcher's port file.

## Not tested

* Two physical devices / different networks.
* Real Supabase accounts on the world server (no test project credentials).
* Native iOS/Android rendering of the 3D world through expo-gl.
* Sustained FPS in a foreground browser and on phones.
* Every one of the 36 interactions visually in two clients (all are covered by
  the automated program tests; hug, kiss, sit together and sleep beside were
  checked visually).
