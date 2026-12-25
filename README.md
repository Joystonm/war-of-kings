# WAR OF KINGS

> **Every Move Is a Battle. Every Piece Is a Warrior.**

A cinematic 3D medieval-war chess game that runs in the browser. The rules of chess are unchanged
and authoritative (`chess.js`); what changes is how they are shown: every move is a warrior marching
across a ruined castle battlefield, every capture is a short combat cinematic, and checkmate ends
with a royal-defeat sequence and a victory screen.

Six unit classes — Infantry (pawn), Mounted Cavalry (knight), Battle Cleric (bishop), Siege Guardian
(rook), Royal Commander (queen), Royal Champion (king) — are real Tripo3D-generated GLB models
(one model per class, reused for both armies with White/Black material variants).

---

## Quick start

Requirements: Node.js 20+ (tested on 22) and a WebGL-capable desktop browser (Chrome/Edge/Firefox).

```bash
npm install          # dependencies are already in node_modules in this workspace
npm run build        # bundle app + bot worker to dist/ (esbuild)
npm run preview      # serve dist/ at http://127.0.0.1:4321
# open http://127.0.0.1:4321
```

Other scripts:

| Command | What it does |
|---------|--------------|
| `npm run dev` | esbuild watch (app + bot worker) + local server on port 4321 (picks the next free port if 4321 is busy) |
| `npm test` | 117 unit tests (chess rules, coordinates, battle timeline, duel animation timeline, game store, bot, lobby protocol/store, victory text) with Node's built-in runner |
| `node scripts/playtest.cjs http://127.0.0.1:4321/?noadapt=1` | End-to-end browser playtest (Puppeteer + headless Chrome): real mouse clicks on the 3D board, asserts state, writes `docs/screenshots/*.png` and `docs/playtest-report.json` |
| `node scripts/modes-check.cjs [url] [--only=solo,lobby]` | Browser check of **Solo** (Low / Medium / Expert bot, colour choice, undo, restart, Web Worker) and **Lobby** (create by code, join via code / invite link, two-way move sync, refused third player, checkmate overlays, rematch handshake, resume after reload, host leaving). Writes `docs/modes-check-report.json` and `docs/screenshots/modes-*.png` |
| `node scripts/smoke.cjs` | Loads the built game, reports console errors and writes a menu screenshot |
| `node scripts/smoke-animator.mjs` | Headless (no browser) check of the rigged GLBs: builds the real game hierarchy, drives `PieceAnimator` through every clip role and prints limb / hips movement per role |
| `node scripts/anim-check.cjs [url] [--only=A,B,C,D]` | Focused browser check of skeletal playback during duels: samples the live `role@clipTime` of attacker, defender and mated king every frame in slow motion and asserts that the clip playheads hit the duel beats; writes `docs/anim-check-report.json` and `docs/screenshots/clip-*.png` |
| `node scripts/inspect-glb.mjs <file.glb>` | Prints a structural summary of a GLB (meshes, materials, skins, animations, bounds) |
| `node scripts/analyze-facing.mjs <file.glb>...` | Measures which local axis each raw Tripo model faces (used to derive `MODEL_FORWARD_YAW`) |
| `node scripts/typecheck.mjs` | Runs the TypeScript compiler over the project (see the type-checking note under *Known limitations*) |

> **Build note.** `vite` and the TypeScript dev packages are not installed in this environment
> (`npm install -D vite …` was blocked), so the project ships its own zero-dependency build pipeline
> in `scripts/` that uses esbuild (`scripts/esbuild-path.mjs` locates it; `esbuild` is a local
> devDependency) and copies `index.html`, `public/` and the CSS into `dist/`. The build produces
> two bundles: `dist/assets/app.js` (the game) and `dist/assets/engine.worker.js` (the chess bot's
> Web Worker). The source is still standard React 19 + TypeScript + React Three Fiber; `vite` can
> replace the bundler without source changes.

Add `?noadapt=1` to the URL to disable the adaptive-quality governor (used by the automated tests).

### Deploying to Vercel

The game is a static site with no server-side code, so it deploys to Vercel as-is:

```bash
vercel            # or: vercel --prod   (from the project root)
```

`vercel.json` pins the settings Vercel would otherwise guess wrong for this custom build:
`framework: null`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, and `no-cache` headers
for `/index.html` and `/assets/engine.worker.js` so a new deploy never serves a stale shell or a
stale bot worker. `npm run build` runs on Vercel's Node 20+ image. The online Lobby needs no
backend: both browsers connect out to public MQTT-over-WebSocket brokers
(`wss://broker.emqx.io:8084/mqtt` and `wss://broker.hivemq.com:8884/mqtt`), so the deployment only
has to serve static files over HTTPS (the page is HTTPS, the broker sockets are `wss://`).

---

## How to play

### Three ways to play

The main menu offers three battle modes:

- **Play** — local pass-and-play on one device (both armies are yours to move).
- **Solo** — battle the computer. Pick a difficulty (**Low**, **Medium** or **Expert**) and an army
  (**White** or **Black**; the bot takes the other side and opens the game if it is White). Only your
  own army can be moved; Undo rewinds your move together with the bot's reply. The HUD shows a
  "Solo · vs Medium bot · You are White" chip and a *thinking…* indicator while the bot searches.
- **Lobby** — play a friend online by code. One player clicks **Create lobby**, gets a 6-character
  code (e.g. `K7M2QX`) and a share link (`?lobby=K7M2QX`); the other player enters the code on the
  Lobby screen (or just opens the link) and joins. The host plays White, the guest Black; moves,
  checkmate and the victory screen are mirrored live on both devices. Only your own army can be
  moved; Undo and Restart are disabled in an online match, and after checkmate either side can
  **Request Rematch** — the new game starts when both sides agree (the button turns into
  *Accept Rematch* for the other player). The match is tied to the browser tab: reloading resumes
  your seat and the position from the host's room document, and if the guest disappears for ~30 s
  its seat is freed; if the host leaves, the guest is told so.

Then, in every mode:

- **Click a warrior** to select it — legal destinations light up on the board.
- **Click a highlighted square** to move; or **drag** a piece onto a destination.
- Captures, castling, en passant and promotion are played out cinematically. While a battle is on
  screen the board is locked (rapid clicks cannot change the result).
- **Promotion:** choose Queen, Rook, Bishop or Knight in the chooser (`Esc` cancels).
- **Check** raises a banner and marks the turn medallion; **checkmate / stalemate / draws** show the
  end-of-battle overlay with *Play Again*, *Undo Last Move* and *Main Menu*.

### Controls

| Input | Action |
|-------|--------|
| Left click / drag | Select, move, drag-and-drop |
| Mouse drag (empty board) / wheel | Orbit and zoom the board camera (board view only, clamped) |
| `1` / `2` / `3` | Camera preset: Default / Tactical / Dramatic |
| `U` | Undo last move (restores captures, castling rights, en-passant, promotion) |
| `R` | Restart battle |
| `M` | Mute / unmute |
| `Esc` | Close modal / cancel promotion chooser / leave a sub-view |

### Camera modes

- **Board View** — orbitable overview of the battlefield (Default, Tactical, Dramatic presets).
- **Combat View** — during a capture the camera swings to a low side angle on the attacker's line
  and tracks the strike; it blends into the royal view on mate.
- **Victory View** — slow orbit around the fallen king and the victor.
- **Menu** — slow showcase orbit behind the main menu.

---

## Features

- Full chess rules via `chess.js` 1.4: legal moves, check, checkmate, stalemate, kingside and
  queenside castling, en passant, promotion to all four pieces, insufficient material, threefold
  repetition, fifty-move rule, move history (SAN), undo, restart, captured-piece display, material
  score, turn indicator.
- **Solo vs the computer** (`src/engine/`): a self-contained negamax chess engine (alpha-beta,
  move ordering, quiescence search, piece-square evaluation) running in a **Web Worker**
  (`src/engine/botWorker.ts` → `dist/assets/engine.worker.js`) so the UI and cinematics never stall;
  it falls back to the main thread when Workers are unavailable. Three levels:
  **Low** (depth 1, no quiescence, a 30 % chance of a randomised blunder, noisy scores — a beginner
  that hangs pieces), **Medium** (depth 2 with quiescence and slight noise), **Expert** (depth 5,
  alpha-beta with quiescence, up to ~1.6 s of search). The bot plays through the same engine path
  as a human (`applyBotMove`, validated by chess.js), waits for the player's cinematic to finish,
  and its reply is animated with the full battle sequence. Pick White or Black; the bot opens when
  it has White. Undo removes both plies. The solo victory overlay is written from the human's point
  of view (VICTORY / DEFEAT vs the named bot level).
- **Online Lobby by room code** (`src/net/`): host creates a lobby and gets a 6-character code
  (unambiguous alphabet, look-alike tolerant input) plus a share link `?lobby=CODE`; the guest
  types the code or opens the link. Transport is MQTT 3.1.1 over WebSocket with QoS 0 written from
  scratch for this project (`mqttCodec.ts` — packet encoder/decoder, `mqttClient.ts` — socket,
  reconnect/backoff, keep-alive, subscribe/publish/retain), so there is **no server to deploy**:
  the host mirrors itself on every public broker in `DEFAULT_BROKERS` (`MultiBrokerClient`) so the
  guest meets it on whichever broker answered first. The host is authoritative and owns a retained
  room document on `wok/v1/lobby/<CODE>/room` (seat, game id, move list, rematch votes); events
  (`join`, `welcome`, `move`, `rematch`, `resync`, `leave`, `ping`) travel on `/ev`. Every remote
  move is validated by `chess.js` and applied through the same cinematic path; a move that arrives
  mid-cinematic is queued and played when the current sequence completes. The lobby HUD chip shows
  the code, your colour, the opponent's name and an online/connection-lost state; the overlay
  offers a two-sided rematch handshake; a reload resumes your seat from `sessionStorage` and the
  retained room document; a third player is refused ("already in a match"); an unknown code times
  out with a clear message; the host leaving closes the room and tells the guest.
- Engine-authoritative animation: the move is applied to `chess.js` **before** any animation starts;
  the battle sequence only *depicts* the already-decided result and can never alter it. See
  "Architecture" below.
- Battle sequences (`src/game/sequence.ts`): every move travels along a path (knights take an
  L-shaped arc, the cavalry gallops). Every capture is a **multi-beat duel**, not a single dash:
  charge in → wind-up → first blow (the defender blocks it, is knocked back and re-guards) →
  the defender's counter-attack (the attacker sidesteps and parries) → deep wind-up → the finisher
  (leap, spin, hit-stop at impact) → the defender staggers, topples and fades → the winner lands on
  the square with a flourish and settles. Each class fights differently: the pawn trades quick
  shield-and-blade blows, the knight makes a lance pass and rears for a second charge, the cleric
  fires a probing holy bolt, repels the charge with a ward and smites with a larger bolt and pillar
  of light, the rook delivers slow overhead maul smashes, the queen spins through both strikes, and
  the king shield-bashes before a leaping cleave. Every clash has its own cue (clash flash, sparks,
  slash arc, shockwave, dust, swing/clash/heavy/death sounds) and the heavy beats shake the camera.
  Quiet moves 0.55–0.98 s, captures 2.59–2.94 s, checkmate 3.1–4.95 s (capture mates use a shortened
  duel so the royal beat still fits).
- Skeletal animation (Tripo3D rig → motion retarget → animated GLB export): every unit class ships
  a rigged, skinned GLB with real animation clips. All six pieces were rigged with `tripo_rig_model`,
  motion-retargeted with `tripo_retarget_model` (humanoid presets `idle`, `run`, `slash`,
  `cast_a_spell`, `box_01`, `hit_to_body_01`, `fall`, `victory_celebration`; the mounted knight is
  a quadruped with `preset:quadruped:walk`) and exported with `tripo_export_model`. In game a
  `THREE.AnimationMixer` per piece is scrubbed deterministically from the duel timeline: the
  attacker runs in, coils, swings at the exact impact beat, guards, counter-swings, celebrates with
  arms overhead and settles; the defender holds a shield guard, takes the hit on its body, counters,
  braces, recoils, then falls and stays on the ground; the mated king staggers and topples; pieces
  standing on the board breathe with the idle clip (the knight walks in place). `duelAnimation.ts`
  maps timeline time → `{role, clipTime, loop}` (pure, unit-tested); `pieceAnimator.ts` crossfades
  and scrubs; hips root motion is pinned so clips play in place while the timeline still drives
  travel and heading. Humanoid ghosts no longer tilt or squash as a rigid group — the body pose
  comes entirely from the skeleton (only heading, travel, hop height and opacity stay procedural);
  the knight keeps its procedural rigid pose plus the walk cycle. Details and key-pose windows are
  in `docs/ASSET_MANIFEST.md`.
- Model facing: the Tripo GLBs were authored facing different local axes (the five humanoid pieces
  face local +X, the mounted knight faces local +Z). `modelLoader.ts` rotates each model at load so
  its forward is +Z, matching `baseHeading()` (White faces −Z toward Black, Black faces +Z toward
  White) — so every piece, idle or animated, faces its enemy.
- Battlefield: 8×8 stone board on a plinth with carved frame and coordinates, castle gatehouse,
  towers, crenellated walls, broken pillars, heraldic banners, braziers with flickering light,
  scattered weapons and shields, rubble, ground mist, dust motes, fog, warm key light + cool fill.
- Premium UI: main menu (key art, Play / Solo / Lobby / How to Play / Settings), the Solo
  panel (three difficulty cards with their search depth, White/Black toggle, "Begin Battle vs …"),
  the Lobby panel (create / join cards, 6-character code display with copy buttons, share link,
  relay status badge, name field, join-by-code form with inline validation and error messages),
  loading screen with progress, HUD (captured pieces, turn medallion, material advantage,
  collapsible move chronicle, Undo / Restart / Menu, camera presets, sound + settings, plus a mode
  chip for Solo — difficulty, colour, "thinking…" — and Lobby — code, colour, opponent, online /
  connection-lost state), CHECK banner, promotion chooser, victory / draw overlay (mode-aware
  wording, Solo difficulty footnote, Lobby code footnote and the rematch handshake button), settings
  modal (sound, music, volumes, cinematics toggle, move hints, board coordinates, graphics quality
  Low/Medium/High), How to Play. (The Credits modal still exists in the code but is no longer linked from the menu.)
- Audio: 100 % original procedural Web Audio synthesis (ambience, menu lament, battle drums and
  horn, sword clashes, horse, holy, heavy, death, check, promotion, victory/defeat stingers).
  No copyrighted recordings.
- Performance: one GLB per class instanced 32 times, per-instance material clones, shadow map size
  and DPR by quality setting, particle pools with no per-hit allocations, `PerformanceGovernor`
  lowers quality automatically if frame rate drops, full disposal on unmount.
- Responsive layout down to phone widths; keyboard shortcuts; settings persisted in `localStorage`.

---

## Project structure

```
src/
  main.tsx                 entry: fonts, CSS, <App/>
  App.tsx                  shell, loading gate, keyboard shortcuts, debug handle for tests
  game/
    types.ts               shared types, class names, glyphs, lore
    chessEngine.ts         thin wrapper over chess.js (the single rules authority)
    sequence.ts            pure timeline builder/evaluator for every battle cinematic
    duelAnimation.ts       pure mapping of duel time → skeletal clip role + playhead for each fighter
    gameState.ts           Zustand store: game state, undo, promotion, notices, settings
  scene/
    GameCanvas.tsx         R3F <Canvas>, tone mapping, PerformanceGovernor
    CameraRig.tsx          OrbitControls, presets, board/combat/victory/menu camera logic
    Board.tsx              board geometry, textures, highlights, legal-target markers, pointer input
    PieceLayer.tsx         engine pieces (hides those currently animated)
    BattleDirector.tsx     plays a sequence: ghost pieces, poses, cues (sound + VFX), completion
    PieceModel.tsx         single piece instance (cached model → cloned instance + PieceAnimator)
    pieceAnimator.ts       AnimationMixer wrapper: role → clip, crossfade, deterministic scrubbing
    modelLoader.ts         GLB loading, normalisation, White/Black variants, clip root-motion pinning, placeholders, disposal
    assetManifest.ts       per-class asset status + Tripo provenance (model, rig, retarget, export ids)
    Environment.tsx        sky, ground, ruins, pillars, banners, braziers, arms, mist, dust, lights
    Effects.tsx / vfx.ts   pooled particles, rings, sprites, columns, lights
    textures.ts            procedural canvas textures (board, stone, ground, glow, highlights…)
    useAssetPreloader.ts   preloads all six models, reports progress
  audio/audio.ts           procedural Web Audio engine (ambience, music, SFX, panning)
  engine/
    chessBot.ts            pure negamax / alpha-beta / quiescence search + evaluation (no DOM)
    botClient.ts           runs a search in the Web Worker (or on the main thread as a fallback)
    botWorker.ts           worker entry bundled to dist/assets/engine.worker.js
  game/
    botController.ts       subscribes to the store: when it is the bot's turn in Solo, search and applyBotMove
  net/
    mqttCodec.ts           MQTT 3.1.1 packet encoder/decoder (CONNECT, SUBSCRIBE, PUBLISH, PINGREQ…)
    mqttClient.ts          MQTT-over-WebSocket client: reconnect/backoff, keep-alive, retain, MqttLink interface
    multiBroker.ts         MultiBrokerClient: one MqttClient per broker, aggregated status (host mirror)
    lobbyProtocol.ts       room codes, topics, RoomSnapshot / LobbyEvent shapes, parsers, classifyMovePly
    lobby.ts               host/guest state machines: create, join, move sync, rematch, resync, resume, leave
    bridge.ts              tiny hook object between the game store and the lobby client
  ui/                      MainMenu, MenuPanels (Solo / Lobby panels), LoadingScreen, Hud, NoticeBanner,
                           PromotionModal, VictoryOverlay + victoryText (pure wording helper), Modals
                           (How to Play / Settings; Credits modal kept but not linked from the menu), icons
  styles/                  global.css (tokens, base) + ui.css (components, responsive)
tests/                     chessEngine, coordinates, sequence, duelAnimation, gameState (74) +
                           chessBot (14) + net (29: MQTT codec, lobby protocol, online/solo store, bot
                           client/controller, victory text) = 117 tests
scripts/                   build, dev, serve, smoke, playtest, modes-check, anim-check, smoke-animator,
                           inspect-glb, analyze-facing, typecheck
vercel.json                static deploy config (build command, output dir, no-cache headers)
public/assets/             models/animated/*.glb (rigged Tripo3D GLBs shipped in the game),
                           models/white/*.glb (original static Tripo3D GLBs, kept as sources),
                           images/key-art.jpg (GMI Cloud)
docs/                      ASSET_MANIFEST.md, SUBMISSION.md, screenshots/, playtest-report.json,
                           anim-check-report.json, modes-check-report.json
```

### Architecture: why animation can never change the result

1. A click calls `store.attemptMove(from, to)`.
2. The store validates with `findLegalMove()` and applies the move to `chess.js` **synchronously**.
   History, captured pieces, check state and the new turn are final at this point.
3. The store builds a `BattleSequence` from the move (`buildSequence`) and sets `activeSequence`.
   `isInputLocked()` now blocks all board input until the sequence completes.
4. `PieceLayer` hides the engine pieces that are being animated (the attacker on its destination,
   the castling rook on its destination, the mated king on its square). `BattleDirector` renders
   "ghost" copies and poses them each frame from `evaluateSequence(sequence, t)` — a pure function of
   time. Sound and VFX cues fire from the sequence's cue list.
5. When the timeline ends, `completeSequence(id)` clears the sequence (stale ids are ignored), the
   camera returns to the board, and the next side can move.

Because step 2 is independent of steps 3–5, a dropped frame, a skipped sequence, or a rapid click
can only affect the show, never the chess position. Undo reverses the chess.js move and restores
all derived state.

---

## Testing

```bash
npm test                         # 117 unit tests
node scripts/playtest.cjs        # end-to-end browser playtest against the running preview server
node scripts/modes-check.cjs     # Solo + Lobby browser checks (two or three isolated browser contexts)
```

- **Unit tests** (`tests/`): piece movement for all six classes, blocked paths, captures, check,
  checkmate, stalemate, castling both sides, en passant, promotion to all four pieces, threefold
  repetition, fifty-move rule, insufficient material, undo after normal moves / captures / castling /
  en passant / promotion, input lock during a sequence, stale sequence ids, turn switching, notice
  lifecycle, settings persistence, board coordinate round-trips, sequence timings and pose
  invariants, the duel animation timeline (`tests/duelAnimation.test.ts`: clip role order for
  attacker / defender / mated king / castling rook across pawn, knight, bishop, rook, queen and king
  duels, with and without the defender's counter, capture mates and quiet mates, cast vs slash
  windows, monotonic playheads, crossfade hand-over timing, and a sweep over every sequence type
  including negative time), the chess bot (`tests/chessBot.test.ts`: finds mates in one and two,
  prefers winning captures, legal moves in all positions, deterministic for a seeded rng, the Low
  level's blunder behaviour and the three level settings), the online layer (`tests/net.test.ts`:
  MQTT packet encoding/decoding, multi-byte varints, packet splitting, lobby code generation and
  normalisation, topic layout, snapshot/event parsing and rejection of malformed messages, the
  move-ply classification, the solo/online store rules, remote move apply/queue/dedupe/resync/undo
   refusal, rematch flow, the bot client fallback and controller, and the victory wording).
- **Modes check** (`scripts/modes-check.cjs`): drives the built game in headless Chrome with
  independent browser contexts (separate `sessionStorage`, as two devices would have). **Solo**:
  menu entries, the Solo panel (three cards with their search depth, colour toggle, CTA), selecting
  Low/Expert/Black, a battle vs Low as White with real canvas clicks, the bot thinking indicator,
  the reply arriving and being animated, the Web Worker in use (`botWorker: true`), the opponent
  army being unclickable, undo (removes the bot's reply too) and restart, then Expert as Black
  (the bot opens). **Lobby**: the idle panel; the host creates a lobby (6-character code, share URL,
  relay connected badge, waiting text); the guest opens the invite link (Lobby panel open, code
  prefilled, `?lobby=` stripped from the URL) and joins; both sides in the match (HUD chips with
  code, colour, opponent, online; Undo/Restart disabled; the other army unclickable); moves synced
  both ways with a matching FEN; a third player is refused for short codes (button stays disabled),
  malformed codes (error), a lobby that is already in a match, and an unknown code (join timeout);
  a fool's mate delivered over the relay with VICTORY (guest) / DEFEAT (host) overlays; the rematch
  handshake (request → accept → fresh board, gameId 2, moves sync again); the host reloading the
  page and resuming the match from the room document; the host leaving (the guest is told and
  returned to the Lobby panel). It writes `docs/modes-check-report.json` and the `modes-*.png`
  screenshots, and exits non-zero on any failed check or console error/warning.
- **Browser playtest** (`scripts/playtest.cjs`): drives the built game with real mouse clicks on the
  3D canvas (squares are projected through the live camera), and asserts: menu → Play → selection
  and legal-target highlighting → quiet move → capture in Combat View (including that clicks are
  ignored during combat) → undo after capture → check banner → kingside castling → en passant →
  promotion chooser (clicked for Knight) and all four promotion results → fool's mate with the royal
  cinematic and victory overlay → stalemate draw overlay and undo → camera presets and rapid clicks
  → modals → mobile layout. It writes `docs/playtest-report.json` and the screenshots in
  `docs/screenshots/`.
- Results of the last runs are summarised in `docs/SUBMISSION.md`. The final run passed
  **102 / 102 browser checks with 0 console errors or warnings** (74 / 74 unit tests as well), and
  `scripts/final-shots.cjs` confirmed all six GLBs load with HTTP 200.
- **Skeletal playback checks:** `scripts/smoke-animator.mjs` (headless, real GLBs) confirms every
  humanoid resolves the seven clip roles, the knight resolves `walk`, root motion is pinned, and
  hands/feet/head actually move (run stride, stand-to-fallen, idle sway). `scripts/anim-check.cjs`
  (browser, slow motion) samples the live clip playhead of every fighter each frame and asserts it
  lands on the duel beats — results in `docs/anim-check-report.json` and summarised in
  `docs/SUBMISSION.md`.
- The playtest exposes a debug-only slow-motion control (`__WOK_ACTIONS.setTimeScale`) so that
  mid-cinematic frames can be captured even on a software renderer; it defaults to 1 (normal speed).

---

## Assets and credits

- **3D models:** six GLBs generated with the connected **Tripo3D MCP** tools (text-to-model,
  `smart_mesh` Nexus v2.0, textured), one per class. Each model was then rigged (`tripo_rig_model`),
  motion-retargeted (`tripo_retarget_model`) and exported with its animation clips
  (`tripo_export_model`). The game ships the animated GLBs from `public/assets/models/animated/`;
  the original static GLBs are kept in `public/assets/models/white/` as sources. Full
  task/model/rig/retarget/export IDs, sizes, triangle counts, joints, clip lists, checksums and
  key-pose windows are in [`docs/ASSET_MANIFEST.md`](docs/ASSET_MANIFEST.md).
- **Key art:** generated with **GMI Cloud** image generation (`gpt-image-2.5-sunburst-generate`),
  request `9ac0883e-9b3d-46f0-9f90-6fa51860e8ac`, cost $0.04191 of the $10.00 cap. Spent ≈ $0.04.
- **Fonts:** Cinzel and Cormorant Garamond via `@fontsource` (SIL Open Font License).
- **Audio:** entirely procedural Web Audio synthesis written for this project — no recordings.
- **Board, stone, banners, VFX sprites:** procedural canvas textures / shaders written for this project.

---

## Known limitations and unfinished items

These are stated plainly rather than hidden:

1. **Skeletal animation is clip-based, with a few gaps.** All six pieces are now rigged Tripo3D
   characters driven by retargeted motion presets, but:
   - The mounted knight only has a quadruped **walk** cycle (no attack, guard, hit, fall or
     victory clips exist for a quadruped rig), so the horse and rider keep their procedural rigid
     pose (lance passes, rearing, topple) while the walk cycle plays underneath, and a defeated
     knight freezes on its last stride. Humanoid units use the full clip set.
   - The battle cleric (bishop) casts `cast_a_spell` instead of `slash` for its attacks; all other
     humanoids swing `slash`. `box_01` doubles as the guard / block stance and `hit_to_body_01`
     as the hit reaction; there are no dedicated parry, dodge or shield-bash clips, so those beats
     use the guard and hit clips with procedural travel (sidestep, hop, knock-back).
   - `fall` is a side-ways collapse that ends lying on the ground; it is not a backwards
     knock-down, and the body stays on the ground for a moment before it fades.
   - Clips are retargeted from Tripo's preset library, not hand-authored or motion-captured for
     these characters, so hands do not grip the modelled weapons — the sword/staff stays part of
     the skinned mesh while the arm swings with it.
   - Root motion in the run and fall clips is pinned (hips X/Z zeroed, Y kept) so the timeline
     controls travel; the hip bob and vertical drop remain.
   - Attack, victory and fall beats are aligned to measured key-pose times in the clips
     (`CLIP_WINDOWS` in `src/game/duelAnimation.ts`), so retargeting a different clip set means
     re-measuring those windows.
2. **Optional Tripo extras not generated:** standalone warhorse, individual weapons, castle gate,
   debris, broken pillars and banners (the brief marked these as "if budget and time allow"). The
   battlefield props are procedural Three.js geometry.
3. **Three GMI images not generated:** IMAGE 01–03 (battlefield, White Army, Black Army reference
   sheets) were skipped deliberately; only the key art (IMAGE 04) is used. Budget spent ≈ $0.04 / $10.
4. **Black army variant is a runtime material variant** (tinted textures + emissive sheen) of the
   same GLBs, not separately generated Black textures — this follows the brief's instruction to
   avoid regenerating identical geometry.
5. **Type checking:** `npm run typecheck` requires `@types/react`, `@types/react-dom` and
   `@types/three`, which are not installed here; the build uses esbuild (no type-check step) and
   the unit/browser tests are the verification gate.
6. **Gameplay video:** not recorded automatically; screenshots are in `docs/screenshots/` and the
   playtest script can reproduce the full sequence for a screen recording.
7. **Solo bot strength.** The bot is a compact negamax search written for this project (depth 1 / 2 /
   5 for Low / Medium / Expert, quiescence on Medium and Expert), not a grandmaster-strength engine:
   Expert thinks ~1.6 s per move and will punish simple blunders but is far below Stockfish-level
   play; Low deliberately blunders about 30 % of the time and exists to be beatable by a beginner.
   It runs entirely in the browser (Web Worker) and is not told the player's clock or history beyond
   the position. It cannot play from a position where it has no legal move (mate / stalemate is
   handled by the chess rules first).
8. **Online Lobby relies on public MQTT brokers.** There is no game server: the lobby uses
   `broker.emqx.io:8084` and `broker.hivemq.com:8884` (MQTT over WebSocket, QoS 0, no authentication),
   which are third-party free services — if they are down or block a network, the lobby cannot
   connect (the UI says so, and a solo/local game is unaffected). The host mirrors itself on both
   brokers; a guest uses the first broker that answers it and can fail over to the next one.
   Consequences of a broker-only design, stated plainly:
   - Lobby traffic is plain JSON in public topics (`wok/v1/lobby/<CODE>/…`): anyone who knows or
     guesses the code can watch the match or knock on the door (a seated room refuses others with
     "already in a match"). Do not play private games over it. Codes are 6 characters; there are no
     accounts, no passwords, and no server-side validation.
   - The host's browser is authoritative (it owns the room document and validates moves with
     chess.js). A modified client could cheat; there is no anti-cheat.
   - QoS 0 events are best-effort: the host also publishes a retained room snapshot and heartbeats
     every 3 s (guest pings every 2.5 s), the guest re-requests a resync when it falls behind, and a
     missed move is recovered from the snapshot. Delivery is usually well under a second but a flaky
     connection can pause the game until the next snapshot arrives.
   - The host always plays White; there is no colour choice, no spectator mode and no in-game chat.
   - Reconnect is best-effort: the seat lives in `sessionStorage` (same tab), so a reload resumes
     the match while the room document is still retained, but closing the tab loses the seat (the
     guest's seat is freed after ~30 s of silence; a host who leaves closes the room).
   - A guest's move is only sent after the local chess.js move; the opponent's board applies it
     with the same cinematic sequence (no shared clock, no timers).
9. **Audio** was verified to initialise without errors in headless Chrome; subjective sound quality
   was not auditioned by ear in this environment.
