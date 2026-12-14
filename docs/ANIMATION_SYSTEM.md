# Animation system

All character motion is **procedural** and runs on a real skeleton. There are
no motion-capture or keyframed clips in this build; every interaction below is
a procedural program (a pure function of the shared session time). This is the
"procedural fallback" path the brief asks to label: it is what ships today.

## Skeleton and skinning

* One `THREE.Skeleton` per character with Unreal-Mannequin-style bone names
  (`pelvis`, `spine_01..03`, `neck_01`, `head`, `clavicle_*`, `upperarm_*`,
  `lowerarm_*`, `hand_*`, 15 finger bones per hand, `thigh_*`, `calf_*`,
  `foot_*`, `ball_*`, plus `hair_back` and facial helpers). Names match the
  mannequin convention so retargeted clips can be dropped in later.
* Meshes (body, head, hair, garments, shoes) are `SkinnedMesh`es bound to that
  skeleton; weights come from per-primitive distances in the SDF model, so
  joints blend smoothly (4 influences per vertex).
* Faces use procedural **morph targets**: blink L/R, smile, jaw open, brow
  raise/furrow, cheek raise, pucker, lid squint.

## Character controller (`engine/anim/Character.ts`)

Per frame, in order:

1. **Locomotion state**: speed -> idle / walk / run blend with a phase-locked
   gait (stride length scales with leg length), breathing, weight shift.
2. **Base layer**: standing gait, or seated / floor / lying posture with timed
   transitions (sit-down 1 s, lie-down sit-then-recline, side roll toward the
   partner when sleeping together).
3. **Action layer** from the interaction program (FK offsets: spine lean,
   pelvis offset, head turn, arm poses) with an envelope weight.
4. **IK**: two-bone leg IK with foot locking on the floor, seated feet planted,
   two-bone arm IK for reach/hand targets with pole vectors, finger grips
   (relaxed, fist, grip, flat, point, pinch), look-at with neck/head split.
5. **Face**: expression presets (happy, love, shy, excited, sleepy, curious,
   relaxed, playful...) damped toward targets, randomized blinking,
   eyes-closed for kisses/sleep, eye tracking of the look target.
6. **Inertialization**: posture changes and action starts blend from the
   previous pose instead of popping.

## Paired interactions (`engine/anim/actions.ts`)

Each program gets the shared time `t` since `actionAt`, the role
(initiator/receiver), both characters, both anchors and world anchors. Because
`t` comes from the server clock (offset-corrected), both devices evaluate the
same pose at the same instant: hugs close, hands meet and the kiss lands on
both screens together. Height differences are handled by IK targets computed
from the *partner's* actual bone positions (mouth, shoulders, back), not
constants.

36 interactions (34 in the wheel). "Consent" means the partner gets an offer
card and must accept within 12 s; every session can be cancelled by either
partner at any time.

| Category | Interactions |
|---|---|
| Affection | hug, long hug, side hug, kiss (consent), forehead kiss, cheek kiss, hold hands (consent), walk hand in hand (consent), cuddle on the sofa (consent), head on shoulder (consent) |
| Playful | high five, fist bump, wave, blow a kiss, send hearts, playful dance, dance together (consent), spin partner (consent), give flowers, exchange gifts (consent) |
| Daily life | sit together, sleep beside, watch TV, dinner, cook together, stargaze, by the fire, watch sunset, birthday cake (all consent); coffee, read, water plants, sit, lie down (solo); selfie, celebrate |

Props (bouquet, gifts, mug, book, phone, watering can, fork, spoon, cake) are
original procedural meshes attached to hand bones for the program's duration.

## Timing (server-scheduled)

```
request --> [offer <= 12 s, consent kinds only] --> startAt
  approach: both walk the server's A* paths (speed 1.15 m/s, 0.7-7 s)
actionAt: program t = 0, both clients
endAt:    program release (1.2 s blend out), seated characters stand up
```

## Tests

`tests/worldInteractions.test.ts` runs every program on two real rigs and checks
finite, normalized bone rotations; that hug hands reach the partner's back,
kiss mouths meet within 7 cm, high-five palms meet; seated pelvis height; lying
orientation (head on the pillows, chest toward the partner).
