# WAR OF KINGS — Asset Manifest

Every asset below was produced by the connected Tripo3D MCP tools (3D models) or GMI Cloud image
generation (2D key art), downloaded by the agent, and stored locally in `public/assets/`.
Nothing in the final game is a code-generated character model; the procedural stand-ins in
`src/scene/modelLoader.ts` exist only as a fallback for a missing file and are **not used** while
all six GLBs are present.

The game ships the **rigged, animated** Tripo3D exports in `public/assets/models/animated/`
(section 1b). The original static generations remain in `public/assets/models/white/` for
reference — they are the source models that were rigged.

## 1. 3D character models — Tripo3D (text → 3D, `smart_mesh`, `Nexus-v2.0-20260801`, textured)

Generation order followed the brief: Pawn (test) → Knight → King → Queen → Bishop → Rook.
Each class was generated **once**; the Black army is a runtime material variant of the same
geometry (`createPieceInstance()` in `src/scene/modelLoader.ts`), so no duplicate models were
generated.

| # | Class (piece) | Local file | Size | Tris | Meshes / materials / images | Skins / animations | Bounding box (W×H×D, normalized) |
|---|---------------|-----------|------|------|-----------------------------|--------------------|----------------------------------|
| 01 | Infantry (Pawn, `p`) | `public/assets/models/white/pawn.glb` | 2,577,288 B | 22,979 | 1 / 1 / 3 | 0 / none | 0.568 × 1.000 × 0.398 |
| 02 | Mounted Cavalry (Knight, `n`) | `public/assets/models/white/knight.glb` | 6,593,032 B | 29,937 | 1 / 1 / 3 | 0 / none | 0.419 × 1.000 × 0.999 |
| 03 | Battle Cleric (Bishop, `b`) | `public/assets/models/white/bishop.glb` | 562,524 B | 10,190 | 1 / 1 / 1 | 0 / none | 0.377 × 1.000 × 0.586 |
| 04 | Siege Guardian (Rook, `r`) | `public/assets/models/white/rook.glb` | 557,200 B | 9,693 | 1 / 1 / 1 | 0 / none | 0.723 × 1.000 × 0.895 |
| 05 | Royal Commander (Queen, `q`) | `public/assets/models/white/queen.glb` | 557,816 B | 9,872 | 1 / 1 / 1 | 0 / none | 0.707 × 1.000 × 0.799 |
| 06 | Royal Champion (King, `k`) | `public/assets/models/white/king.glb` | 7,046,032 B | 31,134 | 1 / 1 / 3 | 0 / none | 0.838 × 1.000 × 0.909 |

All six files: glTF 2.0 binary, `KHR_mesh_quantization` + `EXT_meshopt_compression`, bottom-center
pivot, 1.0 unit tall. They are loaded with `GLTFLoader` + `MeshoptDecoder`, normalised to the
per-class `targetHeight` in `src/scene/assetManifest.ts`, instanced with `SkeletonUtils.clone`,
and tinted per army.

**Authored facing (normalised at load):** the six generations did not share one forward axis. The
five humanoid pieces (pawn, bishop, rook, queen, king) were authored facing local **+X**; the
mounted knight faces local **+Z**. `MODEL_FORWARD_YAW` in `src/scene/modelLoader.ts` rotates the
humanoids by −90° about Y while loading so every template's forward is **+Z**, which is the
convention `baseHeading()` / `headingToward()` assume (White faces −Z toward Black, Black faces +Z
toward White). Verified by rendering each raw GLB from a fixed camera (see the `+X/+Z` and `−Z`
harness views) and by the board screenshot `docs/screenshots/02-board-view.png`.

### Provenance (Tripo3D task / model / export IDs)

| Class | Generation idempotency key | Generation task ID | Model ID | Export task ID | Export ID |
|-------|----------------------------|--------------------|----------|----------------|-----------|
| Pawn | `wok-pawn-test-v1` | `01a2a3d4-1d75-7495-898e-7aaf372ae00b` | `01a2a3d5-2897-7d82-8a28-4a3414cc531e` | `01a2a3d6-6348-7f05-8b9a-4153d9cd1450` | `01a2a3d6-cd1c-73ad-b99b-033791f87c9b` |
| Knight | `wok-knight-v1` | `01a2a3db-5c8c-7200-a388-b6c446ca46ee` | `01a2a3dd-089f-745c-8fcf-44b7ce68934a` | `01a2a3e7-c717-78c8-8c75-066236720950` | `01a2a3e7-f7cd-7327-bc57-7dd5e9ac3a37` |
| King | `wok-king-v1` | `01a2a40b-2b9b-7922-8a84-50f474df09f2` | `01a2a40d-36d3-797e-8081-5af1527f883f` | `01a2a43e-0543-7741-afce-095d585aecfb` | `01a2a43e-2e75-7130-b26d-eebd8fcfd50a` |
| Queen | `wok-queen-v1` | `01a2a43e-a084-7893-bec4-7b28decc551c` | `01a2a43f-8d5b-7bb2-b41b-e9513fdceb31` | `01a2a444-aab4-71a3-81ff-f98cfd86d77c` | `01a2a445-3087-7249-8496-722b8f7756a8` |
| Bishop | `wok-bishop-v1` | `01a2a446-297d-7d9a-8160-724b7a1e1c70` | `01a2a448-2203-7ae0-b211-2592293f476d` | `01a2a448-7cc0-7693-b2ed-3979018b3423` | `01a2a448-ccea-73a4-855f-8c2a593e547c` |
| Rook | `wok-rook-v1` | `01a2a449-c352-7b36-9fb5-cdf812c7e1a1` | `01a2a44a-78a4-7a6e-ad7c-38bc2a36654c` | `01a2a44b-40d4-7093-9e6d-b7b6af4f728b` | `01a2a44b-5d3e-7bb9-8c76-036f066d2910` |

Export idempotency keys for the four later exports: `wok-king-glb-v1`, `wok-queen-glb-v1`,
`wok-bishop-glb-v1`, `wok-rook-glb-v1` (format `glb`, export names `wok-king`, `wok-queen`,
`wok-bishop`, `wok-rook`). Pawn and Knight exports were issued in the earlier session; their
export task/export IDs are listed above.

SHA-256 (first 16 hex): pawn `03d6ed087392fde1`, knight `f538d22c365404d1`, bishop
`39a6a4cfca6fe5b4`, rook `68fea6ca92b6ed99`, queen `6055e7e315504bed`, king `31466479f1865fac`.

### Prompts used (verbatim from the brief)

- **Pawn:** "Create a highly detailed realistic medieval infantry soldier, full-body character, wearing historically inspired steel plate armor and chainmail, medieval closed helmet, armored gloves, leather boots, carrying a medieval sword and shield, realistic human anatomy and proportions, detailed metal surfaces, authentic medieval military equipment, neutral standing pose suitable for character rigging and animation, isolated character, no background, no text, no environment, game-ready 3D character asset."
- **Knight:** "Create a realistic medieval heavy cavalry knight mounted on a powerful armored warhorse, complete horse body visible, detailed steel horse armor, armored medieval rider with closed helmet, lance and sword, realistic horse anatomy and proportions, historically inspired medieval military equipment, cinematic but physically believable design, isolated full-body 3D character, clean silhouette, neutral standing pose, no background, no text, no environment."
- **Bishop:** "Create a realistic medieval battle cleric warrior, full-body character, wearing ornate medieval steel armor combined with layered dark ceremonial robes, detailed shoulder armor, armored gloves, medieval battle staff, distinctive religious military headgear, realistic human anatomy, authentic medieval design with subtle fantasy influence, neutral standing pose suitable for rigging, isolated character, no background, no text."
- **Rook:** "Create a massive realistic medieval siege guardian warrior, full-body character, extremely heavy steel armor inspired by medieval fortress architecture, tower-shaped helmet silhouette, reinforced shoulder plates, massive war hammer and defensive shield, realistic human anatomy, intimidating military appearance, detailed metallic materials, neutral standing pose, isolated game-ready 3D character, no background, no text."
- **Queen:** "Create a highly detailed realistic medieval female royal warrior commander, full-body character, elegant but intimidating steel battle armor, royal helmet with subtle crown detailing, flowing royal battle cape, long medieval sword, detailed gauntlets, realistic female anatomy and proportions, historically inspired European medieval armor, elite military commander aesthetic, neutral standing pose suitable for rigging, isolated character, no background, no text."
- **King:** "Create a powerful realistic medieval king warrior, full-body character, heavy royal steel plate armor, crown integrated into an elaborate medieval battle helmet, royal cape, massive two-handed medieval sword, detailed shoulder armor and gauntlets, strong realistic human proportions, historically inspired royal military equipment, authoritative commanding stance, isolated game-ready 3D character, no background, no text."

### Rigging & animation — Tripo3D rig → motion retarget → animated GLB export

The static generations in the table above are the *source* models. Each one was then rigged and
animated with the connected Tripo3D MCP tools and the clips were baked into a new GLB that the game
loads (`public/assets/models/animated/<slug>.glb`):

1. `tripo_rig_model` (`source_model_id` = the static model's `modelId`, `topology: 'biped'`,
   `spec: 'mixamo'`) → rigged model with a 65-joint `mixamorig:*` skeleton.
2. `tripo_retarget_model` (`source_model_id` = rigged model, `motion_source: 'preset'`, `motion_id`
   = the preset) once per preset, in export order.
3. `tripo_export_model` (`format: 'glb'`, `animations: [retarget task ids…]`) → `export_id` →
   `tripo_get_model_export` → short-lived download URL → downloaded immediately into
   `public/assets/models/animated/`.

| # | Class (piece) | Animated GLB (shipped) | Bytes | Tris | Verts | Skin / joints | Clips baked in (seconds) |
|---|---------------|------------------------|-------|------|-------|---------------|--------------------------|
| 01 | Infantry (Pawn, `p`) | `public/assets/models/animated/pawn.glb` | 6,922,280 | 22,979 | 27,595 | 1 / 65 | `idle` 15.38, `run` 1.31, `slash` 6.64, `box_01` 2.27, `hit_to_body_01` 1.34, `fall` 3.04, `victory_celebration` 5.71 |
| 02 | Mounted Cavalry (Knight, `n`) | `public/assets/models/animated/knight.glb` | 6,736,400 | 29,937 | 37,100 | 1 / 62 | `preset:quadruped:walk` 2.60 |
| 03 | Battle Cleric (Bishop, `b`) | `public/assets/models/animated/bishop.glb` | 859,868 | 10,190 | 13,537 | 1 / 65 | `idle`, `run`, `cast_a_spell` 5.44, `box_01`, `hit_to_body_01`, `fall`, `victory_celebration` |
| 04 | Siege Guardian (Rook, `r`) | `public/assets/models/animated/rook.glb` | 857,536 | 9,693 | 12,985 | 1 / 65 | `idle`, `run`, `slash`, `box_01`, `hit_to_body_01`, `fall`, `victory_celebration` |
| 05 | Royal Commander (Queen, `q`) | `public/assets/models/animated/queen.glb` | 861,676 | 9,872 | 12,619 | 1 / 65 | `idle`, `run`, `slash`, `box_01`, `hit_to_body_01`, `fall`, `victory_celebration` |
| 06 | Royal Champion (King, `k`) | `public/assets/models/animated/king.glb` | 7,401,700 | 31,134 | 36,051 | 1 / 65 | `idle`, `run`, `slash`, `box_01`, `hit_to_body_01`, `fall`, `victory_celebration` |

All six: glTF 2.0 binary, `KHR_mesh_quantization` + `EXT_meshopt_compression`, same authored facing
and normalised bounding box as the static source. Clip names are stored with Blender's `.001`
suffix (`slash.001`, `preset:quadruped:walk.001`); the shared humanoid clips have identical
durations on every piece.

SHA-256 (first 16 hex): pawn `ffef166af86f7448`, knight `bc494f3bf141ee68`, bishop
`68038706ccf0bac7`, rook `e9b2fd678e287b1d`, queen `cb1574735aa44381`, king `f2b284781e77cc51`.

**Rig / export provenance (Tripo3D IDs)**

| Class | Rig task ID | Rigged model ID | Export task ID | Export ID | Export idempotency key | Export file name |
|-------|-------------|-----------------|----------------|-----------|------------------------|------------------|
| Pawn | `01a2a695-ac41-7862-8313-81d28d4d5b04` (`wok-rig-pawn-v1`) | `01a2a696-0f78-709d-81e2-e8eb6ac10541` | `01a2a74d-49c5-7a64-a2f3-b8dd4302e9c4` | `01a2a74e-43f0-7d6b-a5cc-36aa87dbb2ec` | `wok-export-pawn-anims-final-v1` | `wok-pawn-anims-final.glb` |
| Knight | `01a2a6c3-3c92-7092-baf5-36e8db0e096a` (`wok-rig-knight-quad-v1`, quadruped) | `01a2a6c3-d98e-78a9-b1d6-37e377cdfe40` | `01a2a6db-28e7-70fd-a5b6-1f72bb991173` | `01a2a6db-a027-7953-b030-4e9aa6f3f209` | `wok-export-knightquad-walk-v1` | `wok-knight-quad-walk.glb` |
| Bishop | `01a2a6de-01a5-7517-81c8-1b4d57d9bc34` | `01a2a6de-2a25-7095-89b6-c507458cff7d` | `01a2a6e3-92d5-7a45-b06f-992c28132e26` | `01a2a6e3-d8f2-73f5-90f3-be1d3b3f7415` | `wok-export-bishop-anims-v1` | `wok-bishop-anims.glb` |
| Rook | `01a2a6e6-1797-7947-ba54-ec7f3c88761c` | `01a2a6e6-3635-731c-956e-862de9b52586` | `01a2a73b-c146-7d13-b7d4-f2717f9b89c8` | `01a2a73c-63bd-71fc-abcc-e1ffc88ca4c2` | `wok-export-rook-anims-v1` | `wok-rook-anims.glb` |
| Queen | `01a2a73d-826a-790c-a000-61a0dec5c49d` | `01a2a73e-1a2d-761b-b582-9fbf0b215104` | `01a2a743-94e4-791a-874b-29649782b913` | `01a2a743-dc88-7252-8a6b-19bb43300cda` | `wok-export-queen-anims-v1` | `wok-queen-anims.glb` |
| King | `01a2a745-3e06-7005-82fb-b80f87b3c0ec` | `01a2a745-80f8-72d0-b193-bbc08d811cb6` | `01a2a74b-8fa8-73ac-b29e-ca030d6f52dc` | `01a2a74b-e444-7ca9-8253-25f519d49e20` | `wok-export-king-anims-v1` | `wok-king-anims.glb` |

**Retarget task IDs** (`tripo_retarget_model`, `motion_source: 'preset'`, in export order)

| Preset | Pawn | Bishop | Rook | Queen | King |
|--------|------|--------|------|-------|------|
| `idle` | `01a2a699-4408-7dba-ba6f-6a9f2bc9a3c4` | `01a2a6df-788a-71b1-b36b-9c9a89666ddd` | `01a2a6e7-dff4-7b03-93df-e4a7cecdb151` | `01a2a73e-bc70-7acb-9363-dbe4159f98ab` | `01a2a746-86e2-7bf8-bf25-084fbf90d1fd` |
| `run` | `01a2a6b1-e57a-7bbe-a75e-9d42eb253c54` | `01a2a6e0-03a2-75a2-8ab0-a21b7dd76e65` | `01a2a6e8-8cd2-72e3-b586-0886a2a50933` | `01a2a73f-72c5-7772-9547-e7c482b3843a` | `01a2a747-59b7-7235-90be-247144d1ff84` |
| `slash` | `01a2a696-bb57-78eb-8599-4f2a0ecd5752` | — | `01a2a6e9-5789-7a18-90b8-685f91da3a3f` | `01a2a740-1819-7f16-b549-9fd40b6dd7f0` | `01a2a748-3217-7b63-9483-04f17a940b1b` |
| `cast_a_spell` | — | `01a2a6e0-8cc4-77e2-aae3-c449df46c133` | — | — | — |
| `box_01` | `01a2a6b2-65ab-73e8-8c2a-2138f4baa98d` | `01a2a6e1-15fc-731f-bad2-50cd26263698` | `01a2a6ea-02d0-77cc-9ad8-c1fb38d1c5b0` | `01a2a740-88d7-74a4-9970-328e2e7aa92d` | `01a2a748-acd3-7400-b691-606274c2bdcc` |
| `hit_to_body_01` | `01a2a6b2-9bcd-76ad-a826-d1fc8ca8ea12` | `01a2a6e1-97aa-7160-8834-cbc7ef6eff64` | `01a2a6ea-dff1-7236-a321-5f4053551802` | `01a2a741-4a41-737a-b1fb-93936439a2bb` | `01a2a749-c38a-7c46-ba7b-edb74307e8dc` |
| `fall` | `01a2a6b7-c55e-7bfb-821d-559eaa1b0091` | `01a2a6e2-4ed7-70b1-9c20-90b8fe5b6f19` | `01a2a6eb-80d1-79f7-85fd-fe6206d9ed34` | `01a2a741-e1a2-7665-827e-42645063ec6c` | `01a2a74a-4580-7ada-9b63-4ec0fdebba05` |
| `victory_celebration` | `01a2a6b3-1a1b-7870-b74d-603b4d778abe` | `01a2a6e2-fc0c-7cdd-bff9-9d0142bf8c32` | `01a2a6ec-1a14-7ad9-a3a9-3fd4caa453f9` | `01a2a742-90ee-7398-b615-dc553cd1792d` | `01a2a74a-f853-70b1-a5ea-e3a4cc70107c` |

Knight (quadruped rig): `preset:quadruped:walk` → retarget task `01a2a6c4-3a25-7107-84a0-14ea2a0c4639`.

Notes:

- **Knight rig:** a `biped` + `mixamo` rig was tried first (`tripo_rig_model` task
  `01a2a6bf-0c5b-75dc-af51-d83cc4a4836d`, rigged model `01a2a6bf-ca6a-74e0-840d-7a7da0c8ef73`) but
  the horse contorted — the Mixamo biped mapping does not fit a quadruped. It was rejected; the
  mount was rigged with `topology: 'quadruped'` and animated with the quadruped walk preset.
- **Retargeted but not in the final GLBs:** for the pawn, `chop` (same animation as `slash`),
  `defeat_02`, `defeat_03` (stagger only, no ground fall — `fall` is used) and `cast_a_spell` were
  tried and dropped. `cast_a_spell` is exported only for the bishop (the one casting class).
- **Root motion:** the retargeted `run` clip propels the hips ≈ 3.0–3.2 model units forward and
  `fall` slides the body ≈ 0.8 units sideways. `prepareClips()` in `src/scene/modelLoader.ts` pins
  the hips' horizontal (X/Z) keys of those clips to their first key (height Y is kept) so they play
  in place while `src/game/sequence.ts` moves the piece along its path. The quadruped walk is
  already in place (root sway ≤ 0.02).
- **Playback in the game:** every piece instance owns an `AnimationMixer`
  (`src/scene/pieceAnimator.ts`) whose playhead is scrubbed from the battle clock by the pure beat
  map in `src/game/duelAnimation.ts` (unit-tested in `tests/duelAnimation.test.ts`). Board pieces
  breathe on `idle`; a duel's attacker runs in, uses `slash` (or `cast_a_spell` for the cleric)
  wind-ups and impacts on the clash beats, `box_01` for the counter/parry guard, `victory_celebration`,
  then `idle`; the defender holds `box_01`, takes `hit_to_body_01` on impacts, swings its own clip
  for the counter, and `fall`s on the death beat (held at the ground pose while it fades). The
  checkmated king plays `box_01` → `hit_to_body_01` → `fall`. Key poses measured from the clips
  (seconds): slash coil 1.40 / raised 1.72 / impact 2.20 / follow 2.55; cast 1.00 / 1.90 / release
  2.65 / 3.00; guard ready 0 / brace 0.25 / step 0.45 / set 0.75; hit 0 / touch 0.15 / flinch 0.40;
  fall 1.05 → 2.05; victory 0.35 → 1.15 (arms overhead, pumping until ≈ 3.6).
- **Mounted knight:** it has no biped combat clips, so its `preset:quadruped:walk` cycle is driven
  at 2× as a charge (and at 0.45× as its calm in-place idle on the board) while the procedural duel
  pose keeps supplying its rears, hops and spins. For the five biped pieces the procedural pose now
  supplies only travel, heading, hops and scale — the lean, tilt and squash come from the clips.
- **Verification:** `scripts/smoke-animator.mjs` drives the real animator against the shipped GLBs
  headless (limb travel per clip, root pinning); `scripts/anim-check.cjs` records the clip playhead
  at every frame of slow-motion captures in headless Chrome and asserts it lands on the duel beats
  (`docs/anim-check-report.json`, screenshots `docs/screenshots/clip-*.png`).

### Not generated (optional extras from the brief)

Warhorse-only, standalone sword/shield/lance/staff/hammer/greatsword, castle gate, debris, broken
pillars and banners were **not** generated with Tripo3D. The battlefield props are procedural Three.js
geometry and canvas textures (`src/scene/Environment.tsx`, `src/scene/textures.ts`).

## 2. 2D images — GMI Cloud (image generation only)

| Asset | Local file | Model | Request ID | Size | Cost (USD) |
|-------|-----------|-------|-----------|------|-----------|
| IMAGE 04 — Game Key Art (main menu backdrop) | `public/assets/images/key-art.jpg` | `gpt-image-2.5-sunburst-generate` | `9ac0883e-9b3d-46f0-9f90-6fa51860e8ac` | 1536×1024 JPEG, 732,047 B | $0.04191 |

- Budget cap: **$10.00**. Spent to date: **≈ $0.04**. Remaining: **≈ $9.96**.
- IMAGE 01 (Main Battlefield), IMAGE 02 (White Army) and IMAGE 03 (Black Army) were **not**
  generated: the battlefield is real-time 3D, and the army look is driven by the Tripo3D models
  themselves, so further images would not have been used. This keeps expenditure far below the cap.
- The key art is used only as menu art. No 2D character art replaces a 3D model.

## 3. Runtime-generated (not external assets)

- Board, stone, ground, highlight, glow, banner and label textures: procedural canvas textures
  (`src/scene/textures.ts`).
- All sound and music: procedural Web Audio synthesis (`src/audio/audio.ts`), original work, no
  third-party or copyrighted recordings.
- Fonts: `@fontsource/cinzel` and `@fontsource/cormorant-garamond` (SIL Open Font License),
  bundled locally by the build.

## 4. Keeping this file in sync

`src/scene/assetManifest.ts` is the source of truth the game reads (`available`, `status`,
`file`, `targetHeight`, `radius`, `tripo.*` for the static generation and `rig.*` for the rig,
retargeted clips and animated export). If an asset is replaced or added, update both files.
