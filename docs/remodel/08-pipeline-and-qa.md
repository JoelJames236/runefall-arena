# 08 — Production pipeline, order, cost and QA

How the assets get made, in which order, what it costs in Tripo credits, and how each piece is accepted.

---

## 1. Files and folders

| Path | Content | In git |
|---|---|---|
| `assets/models/champions/<class>_<spec>.glb` | assembled champion (body + items + LODs, KTX2, meshopt) | yes |
| `assets/models/champions/src/` | raw Tripo exports (4K), rig exports | no (ignored today) |
| `assets/models/champions/sockets.json` | fitted sockets of every humanoid model + hand measurements | yes |
| `assets/models/items/<id>.glb` + `items/src/` | items in grip space (used by the assembler and as thrown projectiles) | yes / no |
| `assets/models/creatures/<id>.glb` + `src/` | gorilla, ghoul, abomination, wolf, cat, bear, tree | yes / no |
| `assets/models/props/` | totems, trap, projectile meshes (icicle, rock, bone spear, magma rock, vial, spirit skull, bone shard) | yes |
| `assets/models/anims/<set>.json`, `manifest.json`, `<set>.map.json`, `src/` | clip sets, the manifest (`05` §7), prompt→id maps, raw exports | yes / yes / yes / no |
| `assets/vfx/atlas.ktx2` | VFX atlas (`06` §2.1) | yes |
| previews `…/previews/<id>.jpg` | turntable shot of each asset (as the colosseum set) | yes |

Ids: lowercase, `_`-separated; champions `<class>_<spec>`; items as in `03` §7; clips as in `05` / `04`.

---

## 2. Tools (to write in the implementation phase)

| Tool | Does | Exists? |
|---|---|---|
| `tools/glb-info.mjs` | prints skins, joints, triangles, size; add: list **non-joint** bone nodes, finger completeness, hand→middle_01 lengths | yes, extend |
| `tools/anim-extract.mjs` | Tripo export → clip-set JSON; add: one file per set, marker pass-through | yes, extend |
| `tools/collect-export.ps1` | moves Tripo downloads into place; add sets `items`, `creatures`, `anims-<set>` | yes, extend |
| `tools/item-prep.mjs` | applies the grip-space transform (origin, axes, scale from a small JSON per item) and adds the named empties (`tip`, `trail_base`, `fx_core`, `grip2` …) | done (Phase 2): spec-driven from `assets/models/items/items.json` (16 kinds, 26 items: frame family, head end, +X rule, origin rule, ~30 empty rules, budget, overrides, `handleFit`), `--all [--only id] [--dry] [-v]` prints tris / size / handle Ø / empties and a warning list; simplifies to budget but stops early when the shape would break; the legacy `--kind sword|shield` path is kept |
| `tools/make-arrow.mjs` | the Beastmaster's arrow built in code (Tripo can't go below ~500 tris): nock origin, +Y to the head, 0.85 m, 69 tris, 64² colour map | new (Phase 2) |
| `tools/item-simplify.mjs` | cuts a prepped item to its triangle budget when Tripo's retopology stops above it (the holy sword: 1,310 → 899; Tripo's 850 target gave 1,280): quadric edge collapses on the position-welded mesh, outline locked, each moved corner keeps its normal and takes its own triangle's UV mapping | new (pilot) |
| `tools/assemble-champion.mjs` | body + items + sockets → one skinned GLB, atlas, LODs, KTX2, meshopt (`07` §3) | new: one mesh / one primitive / atlas (pilot); `--lods 0.5,0.17` writes LOD1 + LOD2 on the same skin (the last = shadow proxy, listed in `extras.remodel.lods`; the paladin: 13,141 → 6,570 / 2,233); KTX2 + meshopt open |
| `tools/fit-sockets.mjs` | the item / effect sockets of a rigged body, measured from the hand's skinned vertices (`03` §3.2) → `assets/models/champions/sockets.json`; `--adjust '{"grip_r":{"move":[x,y,z],"rz":deg}}'` applies hand corrections that survive a re-fit (metres along the socket's own axes, then degrees about them) | new (pilot); `--adjust` Phase 3 |
| `tools/build-champion.mjs` | one remodel champion end to end from `champions.json` (`game` key, height factor, items per socket, `adjust`): fit-sockets → assemble-champion (`--lods 0.5,0.17`) → glb-compress → `v2/<key>.glb` (`--live` writes `<key>.glb`; `--no-fit` keeps sockets.json) | new (Phase 3) |
| `tools/glb-compress.mjs` | shipped GLB → KTX2 textures (ETC1S colour / ORM / normal at q 255; UASTC on request — 4× bigger) + vertices quantized (KHR_mesh_quantization: normals int8, UVs uint16, joints / weights uint8; positions stay float so bind matrices are untouched) + EXT_meshopt_compression (vertices reordered first). Needs KTX-Software `toktx` (installed per user in %LOCALAPPDATA%ProgramsKTX-Software) and `npm install --prefix tools --no-save meshoptimizer@1.3.0` (tools/node_modules, ignored). The paladin: 3.3 MB → 1.75 MB (2.14 MB with LODs); the game decodes with KTX2Loader + MeshoptDecoder from three's CDN path (champions.js) | new (Phase 1) |
| `tools/mesh-simplify.mjs` | the simplifier behind item-simplify and the LODs: welded quadric collapses, outline locked, skin borders refused (weights differ by > 0.6), a moved corner keeps its normal, takes its triangle's UV mapping and the skin of the vertex it moved onto | new |
| `tools/quad-rig-normalize.mjs` | renames a Tripo four-legged rig to the standard names, rejects incomplete rigs (`04` §2.1) | new (logic exists in `creatures.js readRig`) |
| `viewer.html` | add: socket editor (tripods, test cylinders, sliders, copy JSON), item rack in grip space, motion strip renderer (8 frames, tip path), LOD toggle, per-model draw / triangle readout, old vs new side by side (exists) | done (Phase 1): motion strip (8 frames side + front through the marker, blade-tip path, frames with the tip below the knees framed red, save), socket / marker tripods + 34 mm test handle, item rack in grip space (`— remodel items —`), LOD switch, draws / triangles / joints readout; socket sliders not done (fit-sockets is automatic) |

---

## 3. Order of work (each phase has a gate)

| Phase | Work | Gate (must pass before the next phase) |
|---|---|---|
| **0 · Pilot** | **Paladin Protection** end to end (the hardest grip case: sword + shield + wrist lock): body, `holysword`, `towershield`, sockets, assembler, `sns_idle` + `sns_atk_1..3` + `cm_run` + `cm_hit_front` | 1 draw, ≤ 13.4 k tris, the sword sits in the fist in every frame of the strip, the shield's back clears the forearm, the attack strikes on `hitAt`. **Passed 2026-11-28**: 1 mesh / 1 primitive, 13,141 tris, the sword rigid in the fist and its tip never below the knees (grip `rev`), shield back ≥ 2.8 cm off the forearm in every frame, strike on hitAt ± 6 ms, three attacks; run 3.95 m/s natural, stride-matched to 6.75 m/s; open: KTX2 (the file is 3.3 MB) |
| 1 · Systems | code: sockets, finger layer, IK, manifest-driven playback, form state machine, the effect system's pools and atlas renderer | the pilot runs through the new code path; the old path still works as a fallback. **Passed 2026-11-28**: the Protection Paladin bot plays only manifest clips (18 attacks over 40 s: 6 per variant), abilities pass their id (today's clips as fallback); with the set files off every clip falls back (`Idle_Shield_Loop`, `sword_back`, `Jog_Fwd_Loop`, `Hit_Chest`) and the code-built paladin still builds; two-hand IK (off for code-built weapons), additive layer, ability table, cast clips; druid forms on their state machine (every cat / tree state seen in bot fights); FX system (1 draw for the trails in a match, ≤ 9 with every part, 0.006 ms); the paladin ships compressed with LODs (2.14 MB, LOD switch in 5v5, shadow proxy); no console errors in 2v2 / 5v5 bot matches |
| 2 · Items | the other 22 items + arrow; `item-prep` JSON per item | each item passes `03` §8 on a test body. **Done 2026-11-28** (`docs/images/phase2-items.jpg`): 22 items made in Tripo (model 70 + retopo 35 credits each, 2,310 in all) + the arrow built in code (`tools/make-arrow.mjs`, 69 tris); every item in grip space from `assets/models/items/items.json` (`node tools/item-prep.mjs --all`), handles fitted to Ø 34 / 38 mm (Tripo's were 2–4× too thick), at or under budget except `firewand` (981 / 450: fewer tris destroy its shaft). The paladin re-assembled with the re-prepped sword (1.15 m) and shield: tip never below the knees, shield back ≥ 15 mm off the forearm (7 mm in one frame of the flinch, behind the shield). The bow's 4-bone rig is done (2026-11-28: `tools/rig-bow.mjs` → `bow_rigged.glb`, assembler support for rigged items +
`nock_r` + the arrow joint, `js/render/bow.js`; tested on the paladin body, `docs/images/bow-draw-test.jpg`); several items are bigger than §7 (axe bits, the hammer head, staff heads up to 1.3 m — judged on their champions in Phase 3); the runeblades come with the Dread Knight (7b) |
| 3 · Champions | 19 bodies in batches by stance set (`th`, `dw`, `dg`, `mc`, `wd`, `st`, `bw`, `rf`, then the second `sns`) | per model `02` §4. **Done 2026-11-28** (`docs/images/phase3-champions.jpg`): 19 bodies generated in T-pose, retopologised (Dreieck, 11,000) and auto-rigged on the UE5 Mannequin in Tripo (about 2,000 credits); 7 re-rigs for finger joints, 6 rigs stay on the §6 fallback (1–3 finger joints missing or unweighted: `mage_fire`, `priest_shadow`, `hunter_beastmaster`, `necromancer_summoner`, `necromancer_curser`, `druid_restoration` — the last re-rigged once more after the QA found its right hand mirrored). `node tools/build-champion.mjs <key>…` builds each from `assets/models/champions/champions.json` (fit-sockets with the key's hand corrections `adjust`, assemble with its items and LODs, compress) into `assets/models/champions/v2/<key>.glb`: 10,610–12,909 tris (LOD1 ~50 %, shadow proxy ~17 %), 1 draw, ≤ 82 joints, 1.39–2.23 MB. **Staged, not live**: `?v2` (or `?v2=mage_frost,…`, or `localStorage.remodelV2`) loads them in the game and the viewer; each set goes live with its Phase 4 clips. QA by four agents (grip in the fist, blade / head direction, shield clearance, two-hand IK, motion strips of today's clips, the bow), fixed and re-measured: the forearm / hand roll is aligned in the retarget for assembled champions (the orc warrior's palms were 88° off: shield flat like a tray), grip corrections for 9 hands (`adjust`, `03` §3.2), oversized heads shrunk (`item-prep` `headScale`: sun staff, summoner staff, sunhammer), the headsman axe 1.70 → 1.35 m, the orc shield's back plane on its rim, the tomes onto the palm, item poses by the item's own name (the priests' staves get `fist_2h`), an assembled champion's weapons from its own items (the Sharpshooter's leftover longbow), and the Beastmaster draws the bow procedurally (`js/render/bow.js` `BowDraw`: hook, draw to the jaw, loose on the game's release frame, reload from the quiver, hold, let down) and the Sharpshooter shoulders the blunderbuss (`js/render/gun.js` `GunAim`: stock in the shoulder pocket ≤ 2.6 cm, left hand on the fore-grip, muzzle ≤ 2.6° off the target at the shot, 0.12 s recoil, aim held 2.4 s; ranged flashes go off on the shot at the nock / muzzle) until the `bw` / `rf` clips ship — both layers stay as the frame the Phase 4 clips plug into. Clip problems of today's library clips (edges leading flat, tips under the floor in the run, staffs through the body, the wand pointing away at the strike) are Phase 4's |
| 4 · Animations | animation master, then sets in this order: `cm` → `sns` → `th` → `dw` → `dg` → `mc` → `wd` → `st` → `bw` → `rf` | per clip `05` §9; per set a bot match. **First pass done 2026-11-28** (`docs/images/phase4-common.jpg`, `phase4-sets.jpg`): ~470 Tripo AI-animation takes on the master (2–3 per clip, then re-rolls; ~9,500 credits), picked per clip by agents that build each take through the game's own loader on the real v2 champions with their items and measure it (aim / edge lead, item through the body, seams, foot slide, stride, timing) plus contact sheets: **128 clips in 10 set files** — cm 31 (walk, sprint, strafes, backpedal, turns, jump / land, hits, stun / knockdown chain, deaths, defeat, dashes …), sns 16, th 12, dw 14, dg 10, mc 10, wd 14, st 10, bw 7, rf 4. Every set is switched on (idle + ≥ 1 attack; bw / rf keep the procedural shots: `attacks` empty); about 40 % of takes were usable, many picks are "weak" (`assets/models/anims/manifest.json` entries carry the pick's numbers in the pickers' JSON, scratchpad p4-<set>-picks.json). New in code: every animation state of `05` §11 wired with fallbacks, lying clips lifted onto the floor, manifest `mirror` (the AI swaps the arms in about half the one-hand takes), grips `flip` (about the haft) and `pinch` (the wands sit 81–89° off in the fist) and per-champion grips, a set plays only its shipped attacks. Open: st attacks (the AI points the staff by the thumb and ignores it), th two-hand grip (the hands stay apart: IK short by 10–30 cm), the cm deaths falling forward, cross / double / envenom / several abilities on fallbacks; a second pass with the next credit refill |
| 5 · Creatures | gorilla, ghoul, abomination (humanoid rigs); quadruped pilot (2 cat clips) → wolf, cat, bear; tree; totems, trap, projectile meshes | `04` per creature |
| 6 · Effects | atlas, then per class in the order of `06` §5 | per class: every ability fired in the viewer harness, screenshots, budgets. **5.1–5.4 passed 2026-11-28** (`06` §2.2): Mage Frost / Fire, Rogue Subtlety / Assassination, Warrior Protection / Arms — every basic attack and ability fired at a dummy by `__fx.harness(cls, spec)` in the game page (4 phases per ability on a contact sheet: `docs/images/fx6-<class>-<spec>.jpg`), FX ≤ 6 draws / ≤ 260 particles per caster; all-bot 2v2s (`__fx.botMatch`): FX CPU ≤ 0.1 ms avg / 0.2 ms max, ≤ 679 particles, ≤ 8 FX draws, no errors, the old VFX still drawing the other classes. Next: 5.5 Berserker … 5.11 Druid (one module each in `fx/classes/`), the remaining §6 states and §7 kinds |
| 7 · Sim follow-ups | R1 (instant melee abilities land at `hitAt`), optionally R2–R4 | balance matrix + 2v2 auto-tune re-run, `docs/BALANCE.md` updated. **R1 done 2026-11-28** (`05` §6): the 23 instant melee abilities take effect `meleeHitT` after the press (0.16–0.20 s) by the basic swing's rules (a stun doesn't stop a blow under way, the caster's death does; target gone, out of reach / arc or stealthed at the blow → "Miss", 3.5–4.1 % of the bots' strikes), flag `SIM_FLAGS.R1` (default on, `?r1=0`), no snapshot change; their clips strike on `hitAt` at ≤ 2.0× (world.js `onAbilityAnim`, heroes.js `play`, forms.js); every strike not overlapped by another blow of the same champion shows its number one frame after the strike frame. Balance A/B: spread 3.0 → 4.5 (1v1) and 2.6 → 4.2 (2v2), melee −3 to −7 points; re-tuned (8 passes) and validated with 18,480 rounds / 12,000 games: **1v1 47.4–52.1 %, 2v2 47.5–52.1 %** (spread 1.3 / 1.1), `js/data/tuning.js` and `docs/BALANCE.md` updated. R2–R4 not needed (no feel test asked; reasons in `05` §6). Open: a basic swing inside an ability's wind-up replaces its clip and hit-stops freeze the next wind-up (23 % of the bots' strikes), impact sounds / `vfx.js` bursts of four strikes still at the press |
| 7b · Dread Knight | `09`: models, runeblades, 12 clips, then classes / sim mechanics / AI / HUD / balance | `09` passes `02` §4, `03` §8, `05` §9 and a balance run |
| 8 · Final | 5v5 check with LODs, perf acceptance (`07` §8), docs (`TRIPO_CHARACTERS.md`, `ATTACK_ANIMATIONS.md`) updated, old code paths removed | — |

Long Tripo runs go end to end without stopping for confirmation (saved files land in `src/` automatically), as
agreed for asset runs.

---

## 4. Tripo cost estimate

Unit prices seen on 2026-11-27 (may change after the sale): HD model **45**, retopology **35**, auto-rig **20**,
AI animation **20** credits. Balance ≈ **15,800**.

| Batch | Count | Credits |
|---|---|---|
| Champions (model + retopo + rig) | 20 × 100 | 2,000 |
| Champion re-rigs (≈ 30 %) | 6 × 20 | 120 |
| Items (model + retopo; the bow rigged locally) | 24 × 80 | 1,920 |
| Creatures (model + retopo + rig) + re-rigs | 7 × 100 + 3 × 20 | 760 |
| Props: 3 totems, trap, 7 projectile meshes | 11 × 80 | 880 |
| Animation master | 1 × 100 | 100 |
| Humanoid champion clips | 193 × 20 | 3,860 |
| Humanoid creature clips (gorilla 13, ghoul 10, abomination 8, tree 11) | 42 × 20 | 840 |
| Four-legged clips (wolf 9, cat 20, bear 18; Plan A) | 47 × 20 | 940 |
| Re-roll reserve for clips (20 %) | | 1,128 |
| **Total** | | **≈ 12,550** |
| New class Dread Knight (`09` §7): 2 champions, 2 items, 12 clips + reserve | | ≈ 650 |
| **Total with the Dread Knight** | | **≈ 13,200** |

Leaves ≈ 3,250 credits of margin (≈ 2,600 with the Dread Knight). If Plan B (procedural four-legged motion) is used: −940.

---

## 5. QA checklists

### 5.1 Champion model
- [ ] T-pose, empty hands, separate fingers; nothing below the knees joins the legs
- [ ] 11,000 ± 500 triangles; 1 material; texture ≤ 1024² body area
- [ ] all 15 finger joints per hand are skin joints; `hand → middle_01` in range; no non-joint bone nodes
- [ ] sockets fitted and saved; head-joint height matches the race
- [ ] every clip of its set: no hand through a pauldron / helm / hood, no shoulder collapse
- [ ] reads from above at 25 m (screenshot from the arena camera); colours per `02`
- [ ] lit check in Kingsreach (sun and shadow side), Thornwater and the class screen

### 5.2 Item
- [ ] grip space: origin, +Y, +X edge, named empties (`03` §4)
- [ ] size and triangle budget (`03` §7); handle Ø 34 / 38 / 45 mm
- [ ] test cylinder and finger pose fit; 2H `grip2` reachable; shield clearance 10 mm

### 5.3 Clip
- [ ] trimmed length and markers per the tables; in place; start/end pose = stance idle
- [ ] motion strip passes (`05` §9); edge leads / tip points at the target
- [ ] plays on the lightest and the heaviest body; plays over running legs (upper clips)
- [ ] timing: the strike lands on `hitAt` (melee) / the release on 0.14 s (ranged) with ≤ 2.0× wind-up compression

### 5.4 Creature
- [ ] rig meets the standard (`04` §2.1) or the humanoid check; legs ≥ 3 bones; tail weighted
- [ ] every state in its clip table; speed-matched locomotion (no foot sliding > 5 cm per step)
- [ ] spawn, death (+ dissolve), hit, stun visible; sockets saved

### 5.5 Effect
- [ ] school colours (`06` §3); hostile ground edge red-orange
- [ ] no allocation during a match (heap snapshot before / after 3 rounds)
- [ ] particle and draw budgets (`06` §2) in a 4-caster stress test

---

## 6. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Tripo auto-rig keeps losing finger joints | grips and finger poses break | T-pose prompt rules (`02` §1.1); re-rig (20); if a hand still fails, fit the grip socket from the mesh anyway (PCA, `03` §3.2) and skip the missing finger's curl |
| AI motions don't follow the weapon description | wrong swings | precise prompts with a start pose, a path and an end pose; 20 % re-roll budget; master body with medium pauldrons |
| Four-legged AI animation poor or unavailable | no creature clips | Plan B procedural driver (`04` §2.2) — already working today |
| Atlas assembly slips | more draws | fallback: 2 draws per champion (`07` §3) |
| KTX2 transcoder fails to load | no textures | fallback JPEG textures in the same GLB slot (larger download) |
| R1 shifts combat feel / balance | win rates move | re-run the balance matrix and auto-tune (`docs/BALANCE.md`) |
| Heroic sizes collide with the fixed hitboxes | weapons look like they miss | strike markers are measured on the real items; hit effects drawn at the contact point (tip) |
| Unit prices rise after the sale | budget | margin ≈ 3,250 credits; Plan B saves 940; split items share GLBs where possible |
