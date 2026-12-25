# WAR OF KINGS — Submission Pack

Everything a judge needs: what was built, how to run it, how it was tested, which assets were
generated with Tripo3D and GMI Cloud, and what is honestly not finished.

## 1. The pitch

**WAR OF KINGS — Every Move Is a Battle. Every Piece Is a Warrior.**
A browser-based 3D medieval-war chess game. The rules are pure chess (`chess.js`); the presentation
turns every move into a battlefield event on a ruined castle board, with real Tripo3D-generated
warriors for all six unit classes, cinematic capture combat, a royal-defeat checkmate sequence,
three camera systems, a premium stone-and-gold interface, and 100 % original procedural audio.

## 2. How to run

```bash
npm install        # (already installed in this workspace)
npm run build      # esbuild bundle -> dist/ (app.js + engine.worker.js)
npm run preview    # http://127.0.0.1:4321
```

Add `?noadapt=1` to disable the adaptive-quality governor (not needed for normal play).

**Deploying to Vercel:** the game is a static site (no server code). From the project root run
`vercel` (or `vercel --prod`). `vercel.json` sets `buildCommand: "npm run build"`,
`outputDirectory: "dist"`, `framework: null`, and `no-cache` headers for `/index.html` and
`/assets/engine.worker.js`. The online Lobby needs no backend on Vercel: both browsers connect to
public MQTT-over-WebSocket brokers (`wss://broker.emqx.io:8084/mqtt`,
`wss://broker.hivemq.com:8884/mqtt`), so the deployment only serves static files over HTTPS.
Assets are referenced from the site root (`/assets/app.js`, `/assets/app.css`,
`/assets/models/…`), which is what Vercel serves for a project's root domain; hosting the game under
a sub-path instead of a root domain would need those paths prefix-adjusted.

## 3. What is implemented

### Chess (authoritative: chess.js 1.4.0)
- 8×8 board, two-player local play, click-to-move and drag-and-drop.
- Selection, legal-move markers, last-move / check / hover highlights, board coordinates.
- Full legal movement for all six classes; check; checkmate; stalemate.
- Castling both sides (rook animates with the king), en passant, promotion to all four pieces
  (chooser modal).
- Draws: stalemate, insufficient material, threefold repetition, fifty-move rule.
- Move history (SAN pairs), captured-piece display per side, material advantage chip, turn medallion.
- Undo (normal moves, captures, castling, en passant, promotion; from the victory/draw overlay too),
  restart, return to menu, keyboard shortcuts (U, R, M, 1/2/3, Esc).

### Game modes (main menu: Play · Solo · Lobby · How to Play · Settings)
- **Play** — local pass-and-play on one device (the original two-player mode).
- **Solo vs the computer** — choose **Low**, **Medium** or **Expert** and play White or Black. A
  self-contained negamax engine (`src/engine/chessBot.ts`: alpha-beta, move ordering, quiescence
  search, piece-square evaluation) searches in a **Web Worker** (`src/engine/botWorker.ts` bundled
  to `dist/assets/engine.worker.js`; main-thread fallback), waits for the human's cinematic, then
  moves through `applyBotMove` (chess.js validates it) and plays the full battle animation. Low:
  depth 1, no quiescence, ~30 % randomised blunders, noisy scores. Medium: depth 2 + quiescence.
  Expert: depth 5 + quiescence, ≈1.6 s search. The HUD shows a Solo chip ("vs Medium bot", "You are
  White", "thinking…"), Undo rewinds the human move together with the bot reply, the bot opens when
  it is White, and the victory overlay reads VICTORY / DEFEAT from the human's side against the
  named difficulty.
- **Lobby (online by code)** — a player clicks **Create lobby** and gets a 6-character code (an
  unambiguous alphabet, look-alike tolerant typing) plus a share link `?lobby=CODE`; the other
  player types the code or opens the link and joins. Host = White, guest = Black. Transport is a
  from-scratch MQTT 3.1.1-over-WebSocket client (`src/net/mqttCodec.ts`, `mqttClient.ts`) to public
  brokers — **no server to deploy**, which is what makes the Vercel static deploy work. The host is
  mirrored on both default brokers (`MultiBrokerClient`: `broker.emqx.io:8084`,
  `broker.hivemq.com:8884`) so the guest meets it on whichever broker answered; the host is
  authoritative and publishes a retained room document (`wok/v1/lobby/<CODE>/room`), events travel
  on `/ev` (`join`, `welcome`, `move`, `rematch`, `resync`, `leave`, `ping`). Every remote move is
  validated by chess.js and applied through the same cinematic path (queued while a sequence is
  playing), with a ply check (`classifyMovePly`) separating duplicates from gaps and a resync path
  when something is missed. The HUD chip shows the code, your colour, the opponent's name and
  online/connection-lost state. After checkmate, **Request Rematch** → the opponent sees *Accept
  Rematch* → both agree → a fresh game (gameId + 1) starts on both sides. A reload resumes the
  seat from `sessionStorage` plus the retained room document; a third player is refused; an unknown
  code times out with a message; the host leaving closes the room and tells the guest. Undo and
  Restart are disabled in online matches; only your own army can be moved.

### Battle presentation
- Every move travels: pawns stride, knights leap along an L-shaped arc on horseback, bishops glide
  with a staff, rooks lumber, queen/king advance — 0.55–0.98 s.
- Every capture is a multi-beat duel (2.59–2.94 s): charge in → wind-up → first blow, blocked by
  the defender (clash flash, sparks, camera shake, defender knocked back and re-guards) → the
  defender's counter-attack, parried by a sidestep and blade sweep → deep wind-up → the finisher
  (leap/spin, hit-stop at impact, slash + shockwave + heavy blow, strong camera shake) → the
  defender staggers, topples and fades → the winner lands on the square with a flourish.
  Each class fights in its own style (pawn shield-and-blade, knight lance pass + rearing charge,
  cleric bolt → ward → smiting bolt and pillar of light, rook overhead maul smashes, queen spinning
  strikes, king shield bash + leaping cleave). Capture mates use a shortened duel so the royal beat
  still fits the 3–5 s checkmate window.
- Facing: the Tripo models were generated facing different local axes (humanoids +X, mounted knight
  +Z); `modelLoader.ts` normalises each to forward = +Z at load so White faces Black and Black faces
  White, on the board and in every animation.
- **Skeletal (rigged) animation — real limb motion in every fight.** Every unit class is a rigged,
  skinned Tripo3D GLB with retargeted motion clips (rig `tripo_rig_model` → motion retarget
  `tripo_retarget_model` → animated GLB export `tripo_export_model`; see the asset table and
  `docs/ASSET_MANIFEST.md` for every task ID). A `THREE.AnimationMixer` per piece is scrubbed from
  the same timeline that drives the fight, so hands, arms, legs, torso and the whole body move:
  - Attacker: sprints in (`run`), coils and raises the weapon (`slash`, or `cast_a_spell` for the
    battle cleric), the swing lands on the impact frame exactly at the clash beat, recovers into a
    guard stance, counter-swings if the defender leaves an opening, swings the finisher, holds the
    impact pose through the hit-stop, then celebrates with both arms overhead (`victory_celebration`)
    and settles into `idle`.
  - Defender: holds a shield guard (`box_01`), recoils when the first blow lands (`hit_to_body_01`),
    swings its own counter-attack, staggers on the parry, braces for the finisher, takes the final
    hit, then collapses to the ground (`fall`) and stays down.
  - Checkmated king: guard → stagger (`hit_to_body_01`) → topples and lies still (`fall`).
  - Every piece standing on the board plays its `idle` clip (phase-offset per square); the mounted
    knight plays its quadruped walk cycle.
  - Crossfades (0.12 s) blend clips at beat changes; clips are played in place (hips X/Z root
    motion pinned) while the timeline keeps controlling travel, heading and hop height.
- Capture mates use a shortened duel so the royal beat still fits the 3–5 s checkmate window
  (the finisher wind-up now correctly follows the rebound when there is no counter exchange).
- Checkmate: after the mating blow the camera glides to the losing king, who sinks to the field
  while the victor stands over them ("THE KING HAS FALLEN"), then the Victory View orbits the fallen
  king and the victory overlay appears (3.1–4.9 s).
- Check: banner + turn-medallion alert, shown after the cinematic completes.
- VFX: pooled sparks, slash arcs, holy bursts, shockwaves, dust, hoof dust, promotion pillar,
  check pulse; brazier flicker, drifting mist, dust motes, embers.
- Sound: original Web Audio synthesis — battle drums and horn drone, wind ambience, menu lament,
  sword clashes, horse, holy, heavy, death, check, promotion, victory/defeat stingers, panned by
  world position.

### Cameras
- Board View: orbit + zoom with clamped limits, three presets (Default / Tactical / Dramatic).
- Combat View: automatic side-on tracking camera during captures, blending into the royal view.
- Victory View: slow orbit around the deciding square.
- Menu: drifting showcase orbit. Smooth transitions between all of them; board pose restored.
- Portrait/phone screens automatically pull the board camera back so the whole board fits.

### UI
- Main menu with GMI Cloud key art (Play / Solo / Lobby / How to Play / Settings), loading screen with
  real preload progress, HUD, CHECK banner, promotion chooser, victory / draw overlay, settings
  modal (sound, music, volumes, cinematics toggle, move hints, coordinates, graphics quality),
  How to Play. Responsive down to 390 px; settings persisted in localStorage.

### Performance and robustness
- One GLB per class, instanced 32×, per-instance material clones, shadow map/DPR by quality,
  particle pools, full GPU resource disposal, adaptive quality governor, context-loss overlay.
- Engine-authoritative animation: chess.js applies the move synchronously before any animation
  starts; input is locked during sequences; stale sequence completions are ignored.

## 4. Assets

| Kind | Source | Count | Evidence |
|------|--------|-------|----------|
| 3D warriors (pawn, knight, bishop, rook, queen, king) | Tripo3D MCP `tripo_text_to_model` + `tripo_export_model` | 6 static GLBs in `public/assets/models/white/` (sources) | `docs/ASSET_MANIFEST.md` (task/model/export IDs, sizes, tris, checksums) |
| Rigged, animated warriors (the models the game loads) | Tripo3D MCP `tripo_rig_model` → `tripo_retarget_model` → `tripo_export_model` | 6 animated GLBs in `public/assets/models/animated/` (humanoid: idle, run, slash, cast_a_spell, box_01, hit_to_body_01, fall, victory_celebration; knight quadruped: walk) | `docs/ASSET_MANIFEST.md` (rig / retarget / export task IDs, joints, clip lists, bytes, SHA-256) |
| Key art | GMI Cloud image generation (`gpt-image-2.5-sunburst-generate`) | 1 JPEG in `public/assets/images/` | `docs/ASSET_MANIFEST.md` — cost $0.04191 of the $10.00 cap |
| Board, stone, banners, VFX textures | Procedural canvas / shaders in `src/scene/textures.ts`, `vfx.ts` | — | source |
| Sound & music | Procedural Web Audio in `src/audio/audio.ts` | — | source, original work |
| Fonts | Cinzel + Cormorant Garamond via @fontsource (OFL) | — | bundled in `dist/assets/` |

Screenshots: `docs/screenshots/` (menu, board view, selection, move in flight, combat approach /
strike / death, after capture, check, castling, en passant, promotion chooser and battle, checkmate
approach / royal fall, victory, stalemate, camera presets, settings, how-to-play, credits, mobile).

## 5. Testing evidence

### Unit tests — `npm test` → 117 / 117 passing
`tests/chessEngine.test.ts`, `tests/coordinates.test.ts`, `tests/sequence.test.ts`,
`tests/duelAnimation.test.ts`, `tests/gameState.test.ts` (74): movement of every piece, blocked paths, captures, check, checkmate,
stalemate, castling both sides, en passant, promotion to all four pieces, threefold repetition,
fifty-move rule, insufficient material, undo in every special case, input lock during sequences,
stale sequence ids, turn switching, notice lifecycle, settings, coordinates, sequence timings,
capture-duel choreography (ordered beats, blocked first blow, defender's counter, parry, hit-stop,
finisher, victory flourish, spin completion, class-by-class duration matrix, capture checkmates),
and the duel animation timeline (clip role order and playhead bounds for attacker, defender, mated
king and castling rook across pawn / knight / bishop / rook / queen / king duels, with and without
the defender's counter, cast vs slash windows, monotonic playheads within a role, crossfade
hand-over at role changes, and a sweep over every sequence type including negative time).

`tests/chessBot.test.ts` (14): the bot finds mate in one and mate in two, prefers winning captures,
only returns legal moves across a set of positions, is deterministic for a seeded rng, respects the
per-level depth settings, and the Low level's blunder roll produces a non-best move at the expected
rate.

`tests/net.test.ts` (29): MQTT 3.1.1 packet encoding/decoding (CONNECT, SUBSCRIBE, PUBLISH +
retain, PINGREQ, DISCONNECT; multi-byte remaining length; UTF-8; coalesced packets and incomplete
tails; garbage rejection); lobby code generation/normalisation (look-alikes 0/O, 1/I), topic
layout, snapshot and event round-trips and malformed-message rejection, `classifyMovePly`
(apply / duplicate / gap, including the off-by-one that was found in the browser: the sender's ply
counts *after* the move); the solo/online store rules (`startSolo`, `startOnline`, controlled
colour, local-move bridge, remote apply/queue/dedupe/drain/reject + resync, `syncFromHistory`
validation that leaves the live position untouched on a broken list, undo refused online, rematch
handling, local pass-and-play); the bot client main-thread fallback and the bot controller (bot
opens as White, replies, undo cancels a pending reply, no stray move after returning to the menu);
and the victory wording (local / solo / online / draw).

### End-to-end browser playtest — `node scripts/playtest.cjs`
Drives the production build in headless Chrome with **real mouse clicks on the 3D canvas** (squares
projected through the live camera) and real DOM button clicks. Latest report:
`docs/playtest-report.json` (full log: `docs/playtest.log`).

**Latest result: 102 / 102 checks passed, 0 console errors or warnings** (run against the final
production build with all six rigged Tripo3D GLBs, 1440×900, `?noadapt=1`; log: `docs/playtest.log`).

What the playtest covers, step by step:

| Step | Verified |
|------|----------|
| 01–02 | Menu → Play → fresh board, HUD turn medallion shows White |
| 03 | Real click on e2 selects it and shows exactly the legal targets e3/e4; clicking elsewhere clears it |
| 04 | Real clicks e2→e4 start a `move` sequence (0.5–0.9 s), history `[e4]`, turn passes to Black, camera returns to Board View |
| 05 | Knight capture Nxe5 by real clicks → `capture` sequence (1.5–3 s) in Combat View; the duel has three ordered clashes (block, counter, finisher) and the finisher lands before the defender falls; board clicks are ignored mid-combat; screenshots of approach, first clash, counter, finisher and victory; captured pawn appears in the HUD; history shows Nxe5 |
| 06 | Undo button after a capture restores the position, the knight and the capture target |
| 07 | Bxf7+ → check status, CHECK banner + HUD check flag, banner auto-clears |
| 08 | 4. O-O by clicking the king → rook ghost animates with the king, FEN `RNBQ1RK1` / `r1bqk1nr` |
| 09 | 3. exd6 en passant by clicking → capture sequence, FEN shows the captured pawn removed |
| 10 | 9. h7xg8 promotion chooser (4 cards) → Knight card clicked → promotion battle → white knight on g8 |
| 11 | Promotions to q, r, b, n all resolve to the right piece |
| 12 | Fool's mate 2…Qh4# by real clicks → 3–5 s checkmate cinematic → Victory View → victory overlay names Black → Play Again starts a new battle |
| 13 | Sam Loyd 10-move stalemate → draw overlay → Undo returns to play |
| 14 | Tactical / Dramatic presets; d2–d4 followed by rapid clicks on 8 squares cannot change the result; Black moves immediately afterwards |
| 15 | Settings modal opens, Esc closes it; Menu → How to Play modal; main menu shows 5 entries and no Credits button |
| 16 | 390×844 mobile: menu and HUD have no horizontal overflow, bottom bar stays inside the viewport, board fully framed |

Screenshots from this run are the numbered files in `docs/screenshots/` (mid-combat and checkmate
frames were captured in a debug slow-motion mode via `__WOK_ACTIONS.setTimeScale`, which scales the
battle clock, camera and banner timers together and is 1 = normal for players).

### Skeletal playback checks (new)
- **Headless animator smoke test** — `node scripts/smoke-animator.mjs`: loads the six animated GLBs
  into the same hierarchy the game builds, runs `PieceAnimator` through every role and prints
  measured limb / hips motion. Result: all five humanoids resolve `idle, run, attack, guard, hit,
  fall, victory` (knight: `walk` only); run stride moves hands 0.35–0.55 and feet 0.13–0.20 model
  units; stand-to-fallen moves hands ≈0.8–0.95 and head ≈0.7; idle sway ≈0.02–0.04; raw run/fall
  hips drift (≈3.0–3.2 / ≈0.8 units) is pinned to 0 in X/Z while Y bob is kept.
- **Browser clip-playhead check** — `node scripts/anim-check.cjs`: drives the built game in headless
  Chrome in 0.25× slow motion, samples the live `role@clipTime` of every fighter on every rendered
  frame and asserts the clip playheads land on the duel beats. Results and the six `clip-*.png`
  screenshots are in `docs/anim-check-report.json`. Last run: see the summary line below.

**Latest result: 50 / 50 checks passed, 0 console issues.** Scenarios: **A** pawn exd5 (humanoid slash duel with the defender's counter exchange), **B** bishop Bxf7+ (battle cleric cast duel), **C** pawn exf6 against the mounted knight defender, **D** fool's mate Qh4# (quiet-move mate, royal beat). Asserted per rendered frame: clip role order (attacker `run → attack → guard → attack → victory → idle`; defender `guard → hit → attack → hit → guard → hit → fall`; mated king `guard → hit → fall`; knight defender `walk → fall`), playhead bounds per role, contact alignment (slash impact ≈ 2.20 at the first and final clashes, cast release ≈ 2.65 at both cleric bolts, the defender's counter slash reaching 2.20 by the parry beat, the hit clip starting on the first contact), the victory arms-overhead pose (1.15), the fallen pose (2.05) reached by `deathEnd` and held to the end of the sequence, and the knight freezing on its last stride when cut down.

### Manual verification notes
- Production build loads with **0 console errors / warnings** in the automated runs.
- Visual review of every screenshot in `docs/screenshots/` (layout, lighting, models, overlays).
- Headless rendering uses SwiftShader (software), so frame-rate numbers there are not representative
  of GPU hardware; the 60 FPS target was not measured on a real GPU in this environment.

## 6. Devpost-style summary

- **Inspiration:** chess pieces are already an army; we wanted the board to feel like the battle the
  pieces represent.
- **What it does:** full chess with cinematic medieval battles for every move and capture — playable
  locally on one device, solo against a three-level computer opponent, or online against a friend
  who joins a lobby by code.
- **How we built it:** React 19 + TypeScript + Three.js + React Three Fiber + Drei + chess.js +
  Zustand, bundled with esbuild; Tripo3D MCP for all 3D characters; GMI Cloud for key art; Web Audio
  for original sound; a hand-written negamax engine in a Web Worker for Solo; a from-scratch
  MQTT-over-WebSocket client for serverless Lobby play on public brokers (no backend to deploy, so
  it runs on Vercel as a static site).
- **Challenges:** making animations unable to alter chess state (engine-authoritative sequence
  design); rigging and retargeting six stylised Tripo models (the mounted knight needed a
  quadruped rig after the biped rig failed to bind); scrubbing skinned `AnimationMixer` clips
  deterministically from a beat timeline (aligning clip key poses to contact beats, pinning root
  motion, crossfading without T-pose pops); camera direction that frames each capture; making two
  browsers agree on a chess position over unreliable QoS-0 pub/sub (host-authoritative room
  document + event stream, ply classification, resync, retained snapshot, multi-broker mirroring of
  the host); keeping the software-rendered headless test suite practical for 32 skinned meshes and
  three concurrent browser contexts.
- **Accomplishments:** six real Tripo3D classes, rigged and animated with Tripo3D tools and
  verified frame by frame in the running game; 117 unit tests + a real-click browser playtest + a
  clip-playhead browser check + a Solo/Lobby browser check driving two to three isolated browsers
  through a full online match; a coherent premium look across menu, HUD, modals and overlays.
- **What we learned:** strict separation between rules and presentation buys correctness and
  creative freedom; a pure timeline → clip-pose mapping is unit-testable, so choreography bugs
  (such as a capture-mate finisher scheduled before the first blow) are caught without a browser;
  slow-renderer testing exposes real timing bugs (delta clamping, banner timing); and an offline
  protocol module plus a store-level simulation catches most sync bugs, but the remaining ones
  (like a ply counted after vs before the move) only show up when two real browsers talk.
- **What's next:** combat-specific clips (parry, dodge, weapon-specific strikes, a quadruped
  attack/fall set for the knight) and hand-attached weapons, more environment props from Tripo, a
  recorded gameplay trailer, a GPU performance pass, and a stronger bot (iterative deepening /
  transposition table).

## 7. Known gaps (see README for the full list)

- Skeletal animation is clip-based with gaps: the mounted knight has only a quadruped walk cycle (its attack / guard / hit / fall beats stay procedural around the walk), the cleric casts `cast_a_spell` while the other humanoids swing `slash`, guard/parry/dodge reuse `box_01` / `hit_to_body_01` with procedural travel, the `fall` clip collapses sideways rather than backwards, and retargeted hands do not grip the modelled weapons (the weapon is part of the skinned mesh).
- Optional Tripo extras (warhorse-only, weapons, gate, debris, pillars, banners) were not generated.
- GMI IMAGE 01–03 were deliberately not generated (not needed; budget spent ≈ $0.04 / $10).
- Black army = runtime material variant of the same GLBs.
- No gameplay video file yet; screenshots + reproducible playtest script provided instead.
- `npm run typecheck` needs `@types/*` packages that are not installed in this environment.
- Solo bot strength: a compact negamax search (depth 1 / 2 / 5), not grandmaster strength; Low
  blunders on purpose.
- Online Lobby: depends on public third-party MQTT brokers (emqx / hivemq) and QoS-0 pub/sub;
  messages are plain JSON in public topics (anyone with the code can watch — no accounts or
  encryption), the host's browser is authoritative (no anti-cheat), the host is always White, there
  is no spectator mode or chat, and reconnect is best-effort (same tab via `sessionStorage`).
