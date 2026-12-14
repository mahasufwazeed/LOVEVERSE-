# Multiplayer

Real two-device multiplayer through an authoritative WebSocket server
(`server/world-server.mts`). There is no simulated partner: if the partner is
not connected, paired interactions are refused with an honest message.

## Running it

```
start-loveverse.cmd          # starts world server + web app, opens the browser
```

Open the printed URL in two browser tabs or on two devices on the same
network. Tab 1: **Preview Our World • Alex & Emma** (Alex). Tab 2: **Join the
demo as Emma (second device or tab)**. Both join the isolated room
`demo-couple-456`.

Manual: `npm run world-server` (default port 8787, next free port if busy;
health at `http://localhost:8787/health`).

## Protocol (v1, JSON over WebSocket, `engine/shared/protocol.ts`)

Client -> server: `hello`, `ping`, `state` (pose with sequence number),
`interact`, `respond` (accept/decline offer), `cancel`, `world` (key/value),
`react` (emoji), `avatar`, `expr`.

Server -> client: `welcome` (you, peers, world, stats, server time), `pong`,
`peer`, `peer_left`, `peer_state`, `correct`, `offer`, `pending`, `start`,
`end` (completed/cancelled/declined/expired/left), `denied`, `world`,
`react`, `stats`, `error`.

## Authority and validation

* **Membership**: max two members per couple room. Demo rooms require
  `demo-` couple ids and demo user ids. Real rooms require Supabase
  verification (access token via `/auth/v1/user` with the anon key, then
  `couple_members` read with the user's token so RLS applies). The server
  never uses a service-role key.
* **Movement**: poses arrive with a sequence number (duplicates/old ones
  dropped); a pose faster than 4.2 m/s or inside furniture is rejected and the
  client receives `correct` with the last valid pose.
* **Interactions**: the server checks the partner is online and free,
  computes the formation (face-to-face, side-by-side, or reserved seats/bed
  slots), A* paths for both, and a shared timeline (`startAt`, `actionAt`,
  `endAt`). Consent kinds produce an `offer` to the partner and a `pending` to
  the requester; no answer within 12 s -> `expired`.
* **World state**: only whitelisted keys/values (lighting preset, lamps,
  curtains, TV, fireplace, candles, music, stove, door, fairy lights).
* **Stats** increment only when a session completes (not on request).
* **Rate limit**: 80 messages per second per connection; excess messages are dropped.

## Synchronization

* **Clock**: ping every 2 s; the offset from the lowest-RTT sample maps
  server timestamps to local time. Measured in the browser test: RTT 1 ms,
  offset -0.5 ms (same machine).
* **Remote movement**: snapshot buffer rendered 120 ms in the past with linear
  interpolation; up to 250 ms extrapolation when packets are late.
* **Interactions**: both clients drive *both* characters from the same server
  session (paths and timestamps), so the embrace/kiss/hand-hold is evaluated
  identically on each device instead of streaming bone poses.
* **Reconnect**: exponential backoff with jitter (0.5 s doubling, capped at 15 s). A partner who disconnects
  ends any running paired session (`left`).
* **Offline**: solo actions and world toggles still work locally and are
  cached; paired actions explain that the partner/server is unavailable.

## Persistence

`server/data/<coupleId>.json` (git-ignored): members (name, role, avatar,
last pose), world state, stats. Written debounced and on room close; restored
on the next join and across server restarts (verified: stats survived a
restart during testing).

## Verified

See `TEST_REPORT.md`: 8 automated server tests with real sockets and a manual
two-tab session (hug, kiss with consent, sit together, sleep beside, lighting
change, avatar change, persistence).

Not verified: real Supabase accounts on the world server (no test project
credentials were available), two physical devices (two browser tabs on one
machine were used), native app multiplayer.
