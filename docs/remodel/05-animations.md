# 05 — Animations (champions: attacks, spells, movement, reactions)

The complete humanoid animation set: **193 clips** in 10 sets, with the motion each clip must show, its length, its
timing markers and who plays it. Pets and forms are in `04-pets-summons-forms.md`.

Reference model: WoW gives every weapon stance its own ready pose, attacks (several random variants), parry and
run arms (`Ready1H`, `Ready2H`, `ReadyBow`, `Attack1H`, `Attack2H`, `AttackOff`, `ShieldBash`, `Special1H/2H`,
`Whirlwind` …) and splits spellcasting into **directed** and **omni** (`SpellPrecast`, `ReadySpellDirected/Omni`,
`SpellCastDirected/Omni`, `ChannelCastDirected/Omni`, `SpellCastArea`, `BattleRoar`). When a model lacks an
animation it falls back to a related one. We copy that structure, not any motion or name.

---

## 1. What is wrong today (inventory 2026-11-27, file:line in the research notes)

| Area | Today | Problem |
|---|---|---|
| Ability motions | ~30 abilities share `Spell_Simple_Shoot` ("raise"), ~25 share it as "release"; melee abilities use `Sword_Regular_A/B` cut to **0.25 s** | twitches; a mage nova plays a sword swing; rogues punch with daggers in hand |
| Casts | one pose (`Spell_Simple_Idle_Loop`) for every cast; `castProgress` is passed but ignored | a bow's Aimed Shot, a heal and a frost lance look identical |
| Basic attacks | 2 Tripo clips per weapon, alternated; **every** wind-up is compressed at the 2.2× cap and 1–42 % of it is skipped | the start of each swing is missing; `side` also toggles on abilities, so the alternation drifts |
| Locomotion | no walk, no strafe (body yaw hack), backpedal = jog reversed, no jump start / land / fall | foot sliding; legs never step sideways |
| Movement abilities | forward `Roll` (0.66 s) for every dash, blink, disengage (backwards!) and teleport; charges fixed at 0.7 s; `dashEnd` ignored | wrong direction, wrong length, no landing |
| Whirlwinds | `Sword_Regular_Combo` ×1.6 with the mesh spun at 16 rad/s | two-handers hold a one-hand combo; it's a spin hack |
| Reactions | hits are swallowed while any action plays; DoT/zone ticks re-trigger hits; no direction | either no reaction or constant flinching |
| CC | stun / disorient = procedural head wobble; roots, silence, freeze, knockdown: nothing | "Knocked Down" stuns stand upright; the freezing trap sways its head |
| Death | one `Death01`; an upper-body action keeps playing over it; `deadT` never set | the last hit's flinch overlays the death |
| Victory | `Dance_Loop` for everyone, warriors just idle | — |
| Timing | instant abilities deal damage at the press, the clip strikes 0.07 s later (`STRIKE_LEAD`); ranged autos release 0.14 s after the bolt spawned | numbers appear before the blow |

---

## 2. Rules every clip follows

1. **Skeleton**: authored on the animation master (§8), exported with Mixamo or UE5 names, mapped to the UAL names
   the retargeter uses (`attack-anims.js` map). Rotations for every body bone + `pelvis` translation. **No finger
   tracks** (the finger layer poses hands per held item, `03-weapons-and-sockets.md` §5).
2. **In place**: pelvis travel ≤ 0.15 m horizontally (except `*_charge_*`, `*_leap_*`, dashes, which keep their
   forward motion only as body lean, never as translation — the sim moves the champion). Pelvis yaw at any strike /
   release marker within ±30° of forward (the retargeter removes 75 % of hip heading as today).
3. **Start and end in the stance's idle pose** (one-shots) so blends are short (0.08 s in, 0.12–0.20 s out).
   Loops: first and last key identical.
4. **Weapon-true**: the motion is generated with the weapon described in the prompt and checked with the real item
   on its socket (motion strip, §9). The item never turns in the hand.
5. **Markers** (in the animation manifest, §7): `strike` (melee contact), `release` (spell / projectile leaves),
   `hit2` (second contact), `item_hide_l/r`, `item_show_l/r` (thrown weapons), `foot_l`, `foot_r` (locomotion),
   `launch` / `land` (leaps), `loop_from` (for start+loop clips), `ikL_on` / `ikL_off` (two-hand IK weight).
6. **Layers**: `full` (whole body), `upper` (spine_01 and above + arms; legs come from locomotion when moving, from
   the clip itself when standing still — today's full-body copy, `heroes.js:770`), `lower` (pelvis + legs),
   `additive` (made additive against its own first frame; plays on top of anything).
7. **Lengths** below are the target length **after trimming** at natural speed. Wind-up (start → strike) of a
   basic attack ≤ **0.32 s** one-handed, ≤ **0.40 s** two-handed at natural speed, so the timing contract (§6) needs
   ≤ 2.0× compression (≤ 1.6× preferred).

---

## 3. Stance sets (who uses what)

| Set | Stance | Specs | Main hand → off hand |
|---|---|---|---|
| `sns` | one-hand weapon + shield | Warrior Protection (orc), Paladin Protection (human) | orc axe / holy sword → round shield / tower shield |
| `th` | two-handed weapon | Warrior Arms (orc), Berserker Executioner (dwarf), Paladin Crusader (human) | great axe / headsman axe / sun hammer, left hand on `grip2` (IK) |
| `dw` | two one-handed axes | Berserker Fury (dwarf), Shaman Enhancement (orc) | war axe → war axe / storm axe → storm axe |
| `dg` | two daggers | Rogue Subtlety, Rogue Assassination (human) | fang → fang |
| `mc` | one-hand mace + item hand | Shaman Elemental (orc) | storm mace → relic |
| `wd` | wand + book | Mage Frost, Mage Fire (sun elf) | wand → tome |
| `st` | staff | Necromancer Summoner, Necromancer Curser (undead), Druid Restoration (bull-folk), Priest Discipline, Priest Shadow (human) | staff (one hand, optional `grip2`) |
| `bw` | bow | Hunter Beastmaster (jungle troll) | (string hand) → bow |
| `rf` | rifle (blunderbuss) | Hunter Sharpshooter (jungle troll) | blunderbuss in the right fist (`trigger` pose), left hand on its `grip2` (IK) |
| `cm` | common, every humanoid | all | — |

Druid Feral's humanoid body is only seen on the class screen (the preview shows Cat form); it uses `dw_idle` with
the `claw` hand pose.

Race posture stays procedural on top (hunch: orc 0.14, troll 0.24×1.7, undead 0.16, bull-folk 0.12; troll knee
−0.22) but is re-tuned per new model (`02-champions.md`).

---

## 4. The clips

Columns: **Id** · **Layer** · **Len** (s) · **Markers** (s) · **Motion** — the core of the generation prompt (§8.2
wraps it) · **Used by**. Prompts never name a game or a character.

### 4.1 Common — locomotion (lower body, shared by every humanoid)

All locomotion loops are phase-synced (left foot down at phase 0, right at 0.5) so they can blend in 8 directions.
`stride` = metres travelled per cycle on a 1.95 m champion; playback rate = speed / (stride × height / 1.95).

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `cm_walk` | lower | 1.10 | foot_l 0, foot_r 0.55; stride 1.6 | relaxed combat walk, knees soft | speed < 0.45 (slows, roots ending) |
| `cm_run` | lower | 0.70 | foot_l 0, foot_r 0.35; stride 4.2 | athletic run, heavy footfalls, slight forward lean | forward |
| `cm_run_back` | lower | 0.80 | stride 2.8 | backpedal run, short steps, leaning forward | moving > 120° from facing |
| `cm_strafe_l` / `cm_strafe_r` | lower | 0.75 | stride 3.0 | side-step run with cross-over steps, hips square to the front | 60–120° from facing; blended with run / run_back for diagonals |
| `cm_sprint` | lower | 0.60 | stride 4.8 | full sprint, long strides | speed > 1.12 (stamina sprint, speed buffs) |
| `cm_jump_start` | lower | 0.15 | launch 0.06 | crouch and explode upward | jump, falling off the bridge edge (skipped) |
| `cm_jump_air` | lower | 0.80 loop | — | legs tucked slightly, one knee higher | airborne < 0.8 s |
| `cm_fall` | lower | 0.60 loop | — | legs reaching for the ground, balancing | airborne ≥ 0.8 s |
| `cm_land` | lower | 0.25 | — | absorb the landing, knees bend, recover | landing |
| `cm_land_heavy` | full | 0.45 | — | heavy landing in a crouch, one hand near the ground | landing after a fall > 2.5 m (bridge 4.4 m) |
| `cm_turn_l` / `cm_turn_r` | lower | 0.45 | — | two shuffle steps turning 90° in place | standing, facing changes > 50° |

### 4.2 Common — reactions, crowd control, movement abilities, death

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `cm_hit_front` | upper | 0.35 | — | torso knocked back from a blow to the chest, head snaps back, recover | hit from the front, no action playing |
| `cm_hit_back` | upper | 0.35 | — | jolted forward from a blow in the back, shoulders hunch | hit from behind |
| `cm_hit_heavy` | full | 0.70 | — | staggered back one step, arms flung out, regain stance | crits, big hits (≥ 12 % max HP) |
| `cm_hit_add` | additive | 0.25 | — | short upper-body jolt (made additive) | any hit while an action plays (today swallowed) |
| `cm_stun_start` | full | 0.25 | — | dazed: head lolls, knees buckle slightly, weapon arms drop | stun begins |
| `cm_stun_loop` | full | 2.00 loop | — | dazed sway in place, head drooping and circling, arms hanging | stun (Skull Crack, Comet, Hammer of Light, Intimidation, Wild Pounce) |
| `cm_knockdown` | full | 0.45 | — | knocked off the feet, falls on the back | stuns that knock down: Meteor, Ground Breaker, Quake Totem |
| `cm_down_loop` | full | 1.20 loop | — | lying on the back, stirring | while knocked down |
| `cm_getup` | full | 0.60 | — | rolls to a knee and rises to stance | starts 0.6 s before the knockdown stun ends |
| `cm_disorient_loop` | full | 2.00 loop | — | blinded and terrified: one arm shielding the eyes, stumbling in place, flinching | Blinding Light, Psychic Scream |
| `cm_root_struggle` | lower | 1.20 loop | — | feet stuck, legs straining to pull free, hips rocking | rooted and pressing a move key |
| `cm_silence_add` | additive | 0.60 | — | head jerks back, shoulders hunch, a choked gasp | silenced |
| `cm_interrupt` | upper | 0.45 | — | recoil from a burst between the hands, hands flung apart | cast interrupted / fizzled |
| `cm_frozen` | — | — | — | **no clip**: the current pose freezes (time scale 0), ice shell VFX | Freezing Trap, Glacial Nova root, Frostbite's root |
| `cm_dash_fwd` | full | 0.30 | — | low forward lunge-dash, torso nearly horizontal, arms swept back, then rise | Gale Dash, Blazing Step, Wild Charge (played at sim dash length 0.22–0.30 s) |
| `cm_dash_back` | full | 0.35 | land 0.30 | backward leap: push off, legs tucked, land in a crouch facing forward | Disengage (backwards, 0.3 s) |
| `cm_blink_in` | full | 0.30 | — | appears crouched, rises into stance, cloth settles | Arcane Shift (end point), Grave Step (rises as if from the ground) |
| `cm_death_front` | full | 1.60 | — | killed from the front: knees buckle, falls backward, comes to rest | killing blow from the front |
| `cm_death_back` | full | 1.60 | — | killed from behind: pitches forward onto the face | killing blow from behind |
| `cm_death_heavy` | full | 2.00 | — | drops to both knees, weapon falls, collapses sideways | killing blow is a crit |
| `cm_defeat` | full | 2.50 then hold | — | sinks to one knee, head bowed | survivors of the losing team at round end (tier 2) |

`cm_frozen` needs no file. Total common: **34 entries, 33 clip files** (13 locomotion + 20 others).

### 4.3 `sns` — one-hand weapon + shield (Warrior Protection, Paladin Protection)

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `sns_idle` | full | 2.40 loop | — | combat stance: shield raised before the chest (forearm across, face forward), weapon held high behind the shield's edge, knees bent, slow breathing | idle |
| `sns_run_up` | upper | 0.70 loop | — | running with the shield held before the chest, weapon arm pumping, weapon pointing up-back | run, strafe, back |
| `sns_sprint_up` | upper | 0.60 loop | — | shield tucked to the chest, weapon arm swinging low | sprint |
| `sns_atk_1` | upper | 0.80 | strike 0.28 | overhand chop from above the right shoulder down to the left hip, shield stays in guard | basic attack (random, no repeat) |
| `sns_atk_2` | upper | 0.80 | strike 0.26 | diagonal cut on the sword side: from above the right shoulder down and outward to beside the right knee (a right-to-left cut passes behind a shield held in guard — pilot) | basic attack |
| `sns_atk_3` | upper | 0.80 | strike 0.26 | backhand horizontal cut left-to-right, shield swings aside | basic attack |
| `sns_rend` | upper | 0.85 | strike 0.28 | weapon raised high, hacked down and dragged back toward the body | Rending Blow (Warrior) |
| `sns_low` | full | 0.80 | strike 0.26 | drop low and sweep the weapon at the enemy's knees | Crippling Slash (Warrior) |
| `sns_bash` | full | 0.70 | strike 0.18 | step in and punch the shield face into the enemy, weapon pulled back | Shield Slam (Warrior), Shield Slam (Paladin) |
| `sns_brace` | full | 0.90 | release 0.30 | plant the feet, shield thrust forward, weapon braced behind it, stomp | Iron Bulwark |
| `sns_charge_start` | full | 0.15 | — | drop the shoulder behind the shield | Bull Rush (Warrior) |
| `sns_charge_loop` | full | 0.50 loop | — | sprinting charge behind the lowered shield | Bull Rush, while travelling |
| `sns_charge_hit` | full | 0.40 | strike 0.06 | shield shove into the target, skid to a stop | Bull Rush, on `dashEnd` |
| `sns_whirl` | full | 0.50 loop | strike 0.25 | spin 360° per cycle, weapon arm extended at waist height, shield tucked | Steel Tempest (4 s, ticks every 0.5 s) |
| `sns_point` | upper | 0.55 | release 0.12 | thrust the weapon's point at the enemy | Judgment (Paladin) |
| `sns_throw_shield` | upper | 0.65 | release 0.15, item_hide_l 0.15, item_show_l 0.60 | sling the shield flat like a discus with the left arm | Sentinel's Shield |
| `sns_plant` | full | 0.80 | strike 0.30 | raise the sword point-down and drive it into the ground, dropping to one knee | Consecration |
| `sns_buff` | upper | 0.70 | release 0.22 | shield raised high, weapon pressed to its back, head bowed | Holy Shield |
| `sns_shout` | full | 0.90 | release 0.25 | weapon thrust skyward, shield forward, roar | Guardian's Resolve |
| `sns_victory` | full | 3.00 | — | bang the weapon on the shield twice, raise it high, roar | victory |

**20 clips.**

### 4.4 `th` — two-handed weapon (Warrior Arms, Berserker Executioner, Paladin Crusader)

Left-hand IK on `grip2` is **on** in every clip except those marked "IK off".

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `th_idle` | full | 2.40 loop | — | heavy weapon held diagonally across the body, head high over the right shoulder, left hand low on the haft, wide stance | idle |
| `th_run_up` | upper | 0.70 loop | — | weapon carried diagonally across the chest at port arms | run |
| `th_sprint_up` | upper | 0.60 loop | — | weapon rested on the right shoulder, left arm pumping (IK off) | sprint |
| `th_atk_1` | upper | 1.00 | strike 0.34 | two-handed diagonal chop from over the right shoulder down to the left | basic attack |
| `th_atk_2` | upper | 1.00 | strike 0.32 | two-handed horizontal sweep right-to-left at waist height | basic attack |
| `th_atk_3` | upper | 1.00 | strike 0.36 | raised straight overhead and smashed vertically down | basic attack |
| `th_rend` | upper | 1.00 | strike 0.32 | overhead chop, then the blade ripped back upward | Rending Blow (Arms), Rending Axes (Executioner) |
| `th_low` | full | 0.90 | strike 0.30 | low sweep at the legs | Crippling Slash (Arms) |
| `th_execute` | full | 1.10 | strike 0.40 | huge overhead chop with a step in, the whole body behind it | Execute, Headtaker (Executioner), Holy Strike, Skullsplitter's release |
| `th_windup_start` | full | 0.30 | loop_from 0.30 | lift the weapon high overhead behind the head | Skullsplitter cast (1.0 s) |
| `th_windup_loop` | full | 0.80 loop | — | weapon held overhead, trembling with tension, glaring | Skullsplitter cast |
| `th_ground` | full | 1.00 | strike 0.38 | overhead slam into the ground ahead, debris | Ground Breaker |
| `th_parry` | upper | 0.90 | release 0.30 | spin the weapon before the body and set it vertical, deflecting | Die by the Sword |
| `th_brace` | full | 0.90 | release 0.30 | plant the weapon head-down, both hands on the pommel, chest swells (IK off) | Iron Hide |
| `th_charge_start` / `th_charge_loop` / `th_charge_hit` | full | 0.15 / 0.50 loop / 0.40 | hit: strike 0.06 | shoulder charge with the weapon held across the chest; ram | Bull Rush (Arms) |
| `th_leap_start` | full | 0.15 | launch 0.04 | crouch-spring, weapon swung up | Skull Leap (Executioner), Bladestorm's leap (Arms) |
| `th_leap_air` | full | 0.50 loop | — | airborne, weapon raised overhead with both hands, legs tucked | leap travel |
| `th_leap_land` | full | 0.55 | strike 0.06 | land smashing the weapon into the ground | on `dashEnd` |
| `th_whirl` | full | 0.50 loop | strike 0.25 | spin 360° per cycle with the weapon extended two-handed at waist height | Bladestorm (3 s) |
| `th_spin_once` | full | 0.90 | strike 0.45 | one full spin with the hammer extended, then recover | Radiant Storm |
| `th_point_l` | upper | 0.55 | release 0.12 | weapon rests on the right shoulder, left palm thrust at the enemy (IK off) | Judgment (Crusader) |
| `th_throw_l` | upper | 0.60 | release 0.15 | weapon on the shoulder, left arm hurls a light-hammer overhand (IK off) | Hammer of Light |
| `th_buff` | full | 0.90 | release 0.35 | weapon raised overhead in both hands, head thrown back, light pours down | Divine Shield, Divine Wrath |
| `th_victory` | full | 3.00 | — | weapon raised overhead in triumph, then planted head-down and leaned on | victory |

**26 clips.**

### 4.5 `dw` — two one-handed axes (Berserker Fury, Shaman Enhancement)

Basic attacks alternate strictly R → L → R … (their own counter, not touched by abilities).

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `dw_idle` | full | 2.20 loop | — | both axes held forward low, wide hunched stance, rocking, eager | idle (also Feral's humanoid with claw hands) |
| `dw_run_up` | upper | 0.70 loop | — | both arms pumping, axes pointing back | run |
| `dw_sprint_up` | upper | 0.60 loop | — | arms pumping hard, axes low | sprint |
| `dw_atk_r1` | upper | 0.75 | strike 0.25 | right axe overhand chop | basic attack, right |
| `dw_atk_l1` | upper | 0.75 | strike 0.23 | left axe forehand diagonal | basic attack, left |
| `dw_atk_r2` | upper | 0.75 | strike 0.25 | right axe horizontal backhand | basic attack, right |
| `dw_atk_l2` | upper | 0.75 | strike 0.23 | left axe rising slash from the hip | basic attack, left |
| `dw_cross` | upper | 0.85 | strike 0.30 | both axes raised and slashed down in an X | Rending Axes (Fury) |
| `dw_double` | upper | 0.95 | strike 0.26, hit2 0.48 | right axe chop, then left axe chop | Headtaker (Fury), Stormstrike (two hits) |
| `dw_lash` | upper | 0.75 | strike 0.24 | left axe whipped up in a rising slash | Lava Lash |
| `dw_throw` | upper | 0.75 | release 0.22, item_hide_r 0.22, item_show_r 0.70 | overhand throw of the right axe | Hurled Axe |
| `dw_leap_start` / `dw_leap_air` / `dw_leap_land` | full | 0.15 / 0.50 loop / 0.55 | launch 0.04; land strike 0.06 | spring; both axes raised overhead in the air; double chop on landing | Skull Leap (Fury) |
| `dw_roar` | full | 1.00 | release 0.30 | arms thrown wide, axes out, chest out, head back, roar | Undying Rage, Spirit Wolf (a howl) |
| `dw_clash` | upper | 0.80 | release 0.30 | clash both axes together above the head | Berserk |
| `dw_pre_start` / `dw_pre_loop` | upper | 0.25 / 1.00 loop | loop_from 0.25 | axes crossed before the chest, head bowed, gathering | Healing Surge cast (1.2 s) |
| `dw_rel_self` | upper | 0.50 | release 0.10 | arms spread, head up | Healing Surge release |
| `dw_plant` | full | 0.70 | strike 0.25 | drop to a knee and hammer both axe pommels into the ground | Earthbind Totem |
| `dw_victory` | full | 3.00 | — | axes raised, beat them together, roar | victory |

**21 clips.**

### 4.6 `dg` — two daggers (Rogue Subtlety, Rogue Assassination)

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `dg_idle` | full | 2.40 loop | — | low agile stance, light on the feet, daggers held forward at chest and hip height, slight bounce | idle (replaces the permanent crouch) |
| `dg_run_up` | upper | 0.70 loop | — | daggers held low, arms pumping close to the body | run |
| `dg_sprint_up` | upper | 0.60 loop | — | leaning sprint, arms swept back | sprint |
| `dg_atk_1` | upper | 0.60 | strike 0.20 | quick right stab to the gut | basic attack |
| `dg_atk_2` | upper | 0.60 | strike 0.20 | left hook slash across | basic attack |
| `dg_atk_3` | upper | 0.60 | strike 0.18 | right backhand slash | basic attack |
| `dg_stab` | upper | 0.50 | strike 0.16 | lunging right stab | Viper Strike |
| `dg_gut` | upper | 0.75 | strike 0.24 | both daggers driven in at stomach height and ripped outward | Gutting Edge |
| `dg_pommel` | upper | 0.60 | strike 0.20 | uppercut with the right dagger's pommel to the jaw | Skull Crack |
| `dg_envenom` | upper | 0.70 | strike 0.22 | both daggers stabbed forward together and twisted | Envenom |
| `dg_hamstring` | full | 0.60 | strike 0.20 | duck and slash low across the legs | Crippling Poison |
| `dg_mark` | upper | 0.55 | release 0.14 | flick the right dagger's tip at the target, pointing | Death Mark |
| `dg_toss` | upper | 0.55 | release 0.16 | underarm toss with the left hand (dagger still held) | Plague Cloud (vial spawns at `grip_l`) |
| `dg_stealth_enter` | full | 0.35 | release 0.20 | wrap the cloak around, sink low | Fade |
| `dg_stealth_idle` | full | 2.50 loop | — | crouched sneak stance, daggers reversed along the forearms | stealthed, standing |
| `dg_stealth_walk` | lower | 1.00 loop | stride 2.0 | sneaking crouch walk | stealthed, moving (upper = `dg_stealth_idle`) |
| `dg_ambush_in` | full | 0.50 | strike 0.10 | appear behind the target mid-stab, rising from a crouch | Shadow Leap (arrival) |
| `dg_victory` | full | 3.00 | — | flip both daggers, catch them, short bow | victory |

**18 clips.**

### 4.7 `mc` — mace + item hand (Shaman Elemental)

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `mc_idle` | full | 2.60 loop | — | storm mace held at the side angled up, relic held forward in the left hand | idle |
| `mc_run_up` | upper | 0.70 loop | — | mace held upright, relic arm pumping | run |
| `mc_sprint_up` | upper | 0.60 loop | — | mace low, both arms pumping | sprint |
| `mc_atk_1` | upper | 0.75 | release 0.28 | mace raised and swung forward to point at the target | basic attack (Static Shock) |
| `mc_atk_2` | upper | 0.75 | release 0.26 | mace thrust forward from the hip | basic attack |
| `mc_atk_3` | upper | 0.75 | release 0.26 | backhand flick of the mace toward the target | basic attack |
| `mc_pre_start` / `mc_pre_loop` | upper | 0.25 / 1.20 loop | loop_from 0.25 | mace held up beside the head, relic raised in the left hand gathering energy | Lightning Lash |
| `mc_rel_dir` | upper | 0.50 | release 0.10 | relic thrust at the target, mace follows | its release |
| `mc_rel_quick` | upper | 0.40 | release 0.08 | quick flick of the left hand (relic) at the target | Magma Burst |
| `mc_area` | full | 0.75 | strike 0.25 | raise both arms, then slam the left fist into the ground | Quake Totem |
| `mc_plant` | full | 0.75 | strike 0.28 | crouch and drive a totem into the ground with the left hand | Stoneskin Totem |
| `mc_summon` | full | 0.90 | release 0.40 | raise the relic overhead and call | Fire Spirit |
| `mc_victory` | full | 3.00 | — | mace and relic raised, roar (the roar is VFX + sound) | victory |

**14 clips.**

### 4.8 `wd` — wand + book (Mage Frost, Mage Fire)

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `wd_idle` | full | 2.60 loop | — | weight on one leg, wand held by the hip pointing forward-down, book open on the left palm | idle |
| `wd_run_up` | upper | 0.70 loop | — | book clutched to the chest, wand arm pumping | run |
| `wd_sprint_up` | upper | 0.60 loop | — | book clutched, leaning | sprint |
| `wd_atk_1` | upper | 0.70 | release 0.28 | wand cocked by the shoulder and flicked at the target | basic attack |
| `wd_atk_2` | upper | 0.70 | release 0.26 | backhand flick from across the body | basic attack |
| `wd_atk_3` | upper | 0.70 | release 0.24 | short thrust, wand pointing | basic attack |
| `wd_pre_start` / `wd_pre_loop` | upper | 0.25 / 1.20 loop | loop_from 0.25 | wand aimed at the target, book raised, energy drawn into the wand tip | Frost Lance, Fireball (also while running) |
| `wd_rel_dir` | upper | 0.50 | release 0.10 | thrust the wand forward | their release |
| `wd_pre_omni_start` / `wd_pre_omni_loop` | upper | 0.30 / 1.20 loop | loop_from 0.30 | wand raised overhead circling, book held high | Arcane Comet (2.0 s), Meteor (1.0 s, while running) |
| `wd_rel_heavy` | upper | 0.60 | release 0.12 | swing the wand down from overhead toward the target | Arcane Comet |
| `wd_rel_calldown` | upper | 0.60 | release 0.12 | from overhead, point the wand down at the ground far ahead | Meteor |
| `wd_rel_quick` | upper | 0.40 | release 0.08 | quick wand flick from the hip | Frostbite, Flame Burst |
| `wd_area` | full | 0.65 | strike 0.20 | both arms swept down and out, stamp | Glacial Nova, Flame Ring |
| `wd_buff` | upper | 0.70 | release 0.22 | book raised, wand circling above the head | Mana Ward |
| `wd_victory` | full | 3.00 | — | twirl the wand, snap the book shut, bow | victory |

**17 clips.**

### 4.9 `st` — staff (Necromancer Summoner & Curser, Druid Restoration, Priest Discipline & Shadow)

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `st_idle` | full | 2.60 loop | — | staff held upright beside the right foot at head height, left hand loose (necromancer: clawed; priest: open at the waist) | idle |
| `st_run_up` | upper | 0.70 loop | — | staff held diagonally forward, left arm pumping | run |
| `st_sprint_up` | upper | 0.60 loop | — | staff trailing low | sprint |
| `st_atk_1` | upper | 0.75 | release 0.28 | staff drawn back and thrust head-first at the target | basic attack (Bone Bolt, Hex Bolt, Wrath, Holy Spark, Mind Spike) |
| `st_atk_2` | upper | 0.75 | release 0.28 | staff head swept forward in an arc | basic attack |
| `st_atk_3` | upper | 0.75 | release 0.30 | staff raised overhead and brought down to point | basic attack |
| `st_pre_start` / `st_pre_loop` | upper | 0.25 / 1.20 loop | loop_from 0.25 | staff head aimed at the target, left hand clawing energy together (priest: left palm forward, gathering) | Soul Rot, Sacred Bolt, Mind Blast |
| `st_rel_dir` | upper | 0.50 | release 0.10 | thrust the staff head forward | their release |
| `st_pre_heal_start` / `st_pre_heal_loop` | upper | 0.25 / 1.20 loop | loop_from 0.25 | staff raised high, left palm toward the ally | Regrowth (1.4 s), Mend (1.6 s) |
| `st_rel_ally` | upper | 0.50 | release 0.12 | left palm swept toward the ally | Regrowth and Mend release, Rejuvenation, Divine Aegis |
| `st_rel_quick` | upper | 0.40 | release 0.08 | left-hand throw at the target | Bone Spear, Curse of Agony, Curse of Weakness, Shadow Word: Pain |
| `st_curse` | upper | 0.70 | release 0.25 | left claw reaches out and twists slowly | Doom |
| `st_clench` | upper | 0.70 | release 0.30 | point the staff at the ghoul (Void Eruption: at the target), clench the left fist, pulling back | Corpse Explosion, Void Eruption |
| `st_omni` | full | 0.80 | release 0.25 | staff and free hand raised overhead, then flung wide | Blinding Light, Halo of Judgment |
| `st_scream` | full | 0.80 | release 0.22 | hunch, then both arms thrust forward (staff held across in the right fist), head forward, scream | Psychic Scream |
| `st_wings` | upper | 0.45 | release 0.10 | arms swept back like wings, staff trailing in the right hand, chest up (plays over running legs) | Seraph's Step |
| `st_siphon` | upper | 0.80 | release 0.35 | both hands pull something toward the chest | Soul Siphon |
| `st_buff` | upper | 0.70 | release 0.22 | staff vertical before the face, eyes closed | Bone Shield |
| `st_summon` | full | 1.00 | release 0.45 | slam the staff's butt into the ground, left hand raised and pulled upward | Abomination; Tree of Life (just before the model swap) |
| `st_calldown` | upper | 0.60 | release 0.15 | raise the staff and point it down at the target | Moonfire |
| `st_ground` | full | 0.60 | strike 0.20 | strike the staff's butt on the ground | Entangling Roots |
| `st_victory` | full | 3.00 | — | staff raised, then planted with a flourish | victory |

**24 clips** (21 before the priests moved here; the old count of 22 was a miscount).

### 4.10 `bw` — bow (Hunter Beastmaster)

The bow string follows `nock_r` while the right hand draws; an `arrow` item is shown on `nock_r` from the `nock`
marker until `release`, then becomes the projectile.

Runtime contract (`js/render/bow.js`, 2026-11-28): the arrow is on the string (string hooked to `nock_r`, right hand
`bow_draw`) from `nock` (or `draw_start`) to `release`; a clip whose first bow marker is `release` starts drawn
(`bw_shot`); a clip that holds an arrow drawn throughout says `"bow": "drawn"` in the manifest (`bw_idle`), `"bow":
"rest"` forces the bow free; clips without bow markers (`bw_run_up`, `bw_command` …) leave it free. `full_draw` is
informational. The left fist must hold the riser upright — thumb up, knuckles toward the target — and the right hand's
string hook should come within 0.80 m of the bow hand at full draw, at about the height of the bow hand + 3 cm. Until
the set exists, a ranged attack of an assembled bow champion uses today's clip: drawn from its start (once the hand is
behind the bow), released at its impact (RANGED_LEAD after the click); vfx.js holds the arrow projectile back until the
release and starts it from the nocked arrow.

Who draws (2026-11-28): **a clip with bow markers** (this set) drives the draw itself — its arms are kept, the string
follows `nock_r` between its markers, and a light right-arm IK only lays the string hook onto the string's line (bow-space
x of the string, the nocking height 0.06 m above the grip; the clip's own draw depth is kept), blended in / out over
0.08 s. **Without markers** (today's generic `bow` attack, idle and run) the procedural draw (`BowDraw`, 03 §4.4) runs
on top of the playing clip: chest side-on, both arms by IK, hook → draw to the jaw anchor → loose on the release →
follow-through → arrow from the quiver → nock → draw again → hold 2.4 s → let down. So the `bw` clips need nothing new
in code: once `bw_shot` carries `release` / `nock` (and `bw_idle` says `"bow": "drawn"`), the procedural layer stays
off for them. For the hook correction to stay small the clips must bring the right hand within ~5 cm of the string's
line while the arrow is on, and keep the left fist holding the riser upright.

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `bw_idle` | full | 2.40 loop | — | bow held in the left hand, arrow nocked, string half drawn, hunched | idle |
| `bw_run_up` | upper | 0.70 loop | — | bow held low in the left hand, right arm pumping (arrow hidden) | run |
| `bw_sprint_up` | upper | 0.60 loop | — | bow low, leaning | sprint |
| `bw_shot` | upper | 0.90 | release 0.12, nock 0.45, full_draw 0.80 | loose at full draw, reach to the quiver, nock, draw again | basic attack (Quick Shot), Serpent Sting |
| `bw_shot_2` | upper | 0.90 | release 0.12, nock 0.40, full_draw 0.80 | loose, quick re-nock from the hip, draw | basic attack variant |
| `bw_command` | upper | 0.70 | release 0.20 | point at the target with the bow arm, shout | Kill Command, Intimidation |
| `bw_bond` | upper | 0.70 | release 0.25 | right hand on the chest, then reaching toward the pet | Bestial Bond |
| `bw_roar` | full | 0.90 | release 0.25 | arms wide, bow raised high, roar | Bestial Wrath |
| `bw_victory` | full | 3.00 | — | bow raised high, arrow fired into the sky | victory |

**9 clips.**

### 4.11 `rf` — rifle (Hunter Sharpshooter)

The blunderbuss (`03` §4.5) hangs on `grip_r` (`trigger` pose); left-hand IK on its `grip2` (the fore-end) is **on**
in every clip except `rf_toss` (IK off). In aimed clips the butt (`stock`) sits on the right shoulder. Prompt weapon
line: "holding a heavy old flintlock blunderbuss with a flared muzzle in both hands, right hand on the wrist of the
stock with the index finger along the trigger guard, left hand under the wooden fore-end". Timing: like every ranged
auto (§6) the shot leaves at the click — the clip's `release` (0.12 / 0.10, inside the 0.14 s contract) is the
muzzle flash, the shouldering before it is a fast snap, and the recoil, half-cock and blowing into the pan follow it.

Who aims (2026-11-28): **a clip with gun markers** (an `rf_*` clip, or any manifest clip with `"gun"`) drives the gun
itself — its arms are kept; while its stock should be shouldered (`"gun": "aimed"` throughout; `"shot"` — the default for an
`rf_*` clip with a `release` — from the `shoulder` marker (default 0) to `lower` (default `release` + 0.3 s); `"hip"` /
`"rest"` / `rf_toss` never) a light right-arm IK only moves `stock` onto the shoulder pocket (the clip's gun angle and
elbow kept), then the left hand is laid back on `grip2` at the clip's `ikL` weight, blended over 0.08 s; the shot (vfx.js
releases the projectile at `muzzle`) is the clip's `release`, its recoil the clip's own. **Without markers** (today's generic
`bow` attack, idle and run) the procedural aim (`GunAim`, `js/render/gun.js`, 03 §4.5) runs on top of the playing clip:
raise to the shoulder in the time left to the release, fire on it (at once when already up), 0.12 s recoil, hold 2.4 s, lower
— Aimed Shot's cast holds it up. So the `rf` clips need nothing new in code: once `rf_shot` / `rf_aim_rel` carry `release`
(and `rf_aim_start` / `rf_aim_loop` say `"gun": "aimed"`, `rf_shot_2` / `rf_power` `"hip"`), the procedural layer stays
off for them. For the correction to stay small the clips must bring the butt within ~5 cm of the right shoulder's front and
turn the chest enough for the left hand to reach the fore-end.

| Id | Layer | Len | Markers | Motion | Used by |
|---|---|---|---|---|---|
| `rf_idle` | full | 2.40 loop | — | blunderbuss held across the body at port arms (right fist on the stock's wrist at the right hip, left hand on the fore-end before the left shoulder), muzzle up-left, hunched troll stance, slow breathing | idle |
| `rf_run_up` | upper | 0.70 loop | — | blunderbuss carried at port arms across the chest, muzzle up-left | run |
| `rf_sprint_up` | upper | 0.60 loop | — | blunderbuss held low across the hips in both hands, leaning | sprint |
| `rf_shot` | upper | 0.90 | release 0.12 | snap the gun to the right shoulder and fire, hard recoil kick throws the muzzle up and the shoulder back, then half-cock the hammer with the right thumb and blow into the pan | basic attack (Blunderbuss Shot), Serpent Shot, Concussive Shot |
| `rf_shot_2` | upper | 0.90 | release 0.10 | hip-fire: stock tucked under the right arm, fire, the recoil jolts both arms back, settle | basic attack variant |
| `rf_aim_start` | upper | 0.35 | loop_from 0.35 | shoulder the gun, cheek down on the stock, sight along the barrel | Aimed Shot (2.0 s cast) |
| `rf_aim_loop` | upper | 1.00 loop | — | holding the aim dead steady, slow breath | Aimed Shot |
| `rf_aim_rel` | upper | 0.50 | release 0.05 | fire from the aim, heavy recoil rocks the upper body back, recover | Aimed Shot release |
| `rf_power` | full | 0.80 | release 0.20 | braced wide stance, gun levelled at the hip, a huge blast knocks the shooter back one step | Piercing Blast |
| `rf_toss` | upper | 0.55 | release 0.16 | gun held in the right hand alone, muzzle up; underarm toss with the left hand (IK off) | Freezing Trap |
| `rf_victory` | full | 3.00 | — | fire the blunderbuss into the sky, then blow the smoke off the muzzle | victory |

**11 clips.**

### 4.12 Totals

| Set | Clips | Set | Clips |
|---|---|---|---|
| `cm` | 33 files | `mc` | 14 |
| `sns` | 20 | `wd` | 17 |
| `th` | 26 | `st` | 24 |
| `dw` | 21 | `bw` | 9 |
| `dg` | 18 | `rf` | 11 |
| **Total** | **193 humanoid clips** | | |
| + Dread Knight (`09` §5) | 12 | | |

(2026-11-28: priests moved from `mc` to `st` (−7 / +3 clips), the Sharpshooter from `bw` to the new `rf` (−5 / +11);
191 before, listed as 192 because `st` was miscounted.)

Every one of the 106 abilities and 21 basic attacks now has its own motion (the per-ability table is in
`06-spells-and-vfx.md`, column "Clip").

---

## 5. Blending and procedural layers (run order each frame)

1. **Locomotion (lower)**: 8-direction blend of `cm_run` / `cm_run_back` / `cm_strafe_l/r` (+ `cm_walk` below
   speed 0.45, `cm_sprint` above 1.12) by the movement angle relative to facing; phase-synced.
   Speed comes from the sim velocity, not the render displacement, so blinks/dashes (renderer snaps > 6 m) don't
   spike it.
2. **Stance (upper)**: `<set>_idle` upper when still, `<set>_run_up` / `_sprint_up` when moving.
3. **Action (upper or full)**: the one-shot or cast clip; full-body clips own the legs only while standing still
   (or always for dashes, charges, leaps, knockdowns, deaths).
4. **Additive**: `cm_hit_add`, `cm_silence_add`.
5. **Look-at**: spine_05 / neck / head turn toward the current target: yaw ≤ 40° (split 30 / 30 / 40 %),
   pitch ≤ 25° (aim at targets on the bridge). Off during dashes, CC and death. *Built in §5.1 (yaw ≤ 70°).*
6. **Race posture**: hunch and knee bend (existing, re-tuned per model).
7. **IK**: left hand → `grip2` (two-handers, the blunderbuss's fore-end), shield wrist lock, bow string → `nock_r`.
8. **Finger layer**: per held item (03 §5).

### 5.1 The correction layer (`js/render/aimfix.js`, 2026-11-28)

The AI clips get a few things wrong on every take; one procedural layer fixes them without new clips (built like
`BowDraw` / `GunAim`, sharing their IK helpers). It runs on assembled champions with a stance set; the hunters keep
their own draw / aim (the look-at and the strain fade out under them), champions without a set are untouched. Tuning:
`AIM`, `TWOHAND`, `LOOK`, `STRAIN` at the top of the file; `AIMFIX` switches each part off (QA before / after).

| Part | What it does | Opt in / out |
|---|---|---|
| aim | in a window around the clip's `release` / `strike` (in over 0.22 clip-s, held 0.06 s, out over 0.25 s; it comes in twice as fast as the action blends in) the item points at the target: the chest turns about world up by 70 % of the yaw error (≤ 40°: the hips' turn an upper clip loses over running legs), then the wrist (≤ 40°), then the arm about the shoulder (≤ 60°), each on what is left. After the hold, the last frame's turns ride on the follow-through as they fade (no catch-up). Staff: grip +Y; wand / mace: grip → `tip`; the Elemental's relic: its face (+Z). Target: `ch.aimAt` (a world point) or the enemy's chest 8 m along the facing | default for `st` / `wd` / `mc` clips with a marker in the right hand; manifest `"aim": false` (`st_rel_ally`, `st_curse`, `st_omni`, `st_siphon`, `st_buff`), `"aim": "relic"` (`mc_rel_dir`), `"aim": true` (any clip) |
| upright | staves lean ≤ 14° from upright in the idle and the run (the foot kept ≥ 4 cm above the floor) | `st` stances |
| carry | running without run arms of its own: staves upright beside the right hip; two-handers across the chest, head over the right shoulder, the left fist ≈ 0.43 m from its shoulder and the right fist up the haft, the left-hand IK asked for. In with the run (0.2 s), out with the action / cast that takes the arms; never deeper into the body than the clip had the item | `st` (until `st_run_up` ships), `th`; per champion `AIM.carryBy` |
| twoHand | when `grip2` is out of the left arm's reach (0.95 × its length) the weapon moves: the left fist slides up the haft (≤ 0.16 m, fists ≥ 0.12 m apart), the weapon turns about its head (≤ 32°: the head keeps its path) and shifts toward the left shoulder (≤ 0.16 m); the right arm follows by IK, `armIK` then closes the left hand. Each plan is scaled back until the weapon (32 of its own vertices) is no deeper in the body's capsules (radii per champion, `TWOHAND.body`) than the clip had it | `th` clips with `ikL` > 0; manifest `"twoHand": false` |
| look | head 45 %, neck 35 %, chest 20 % (0 while an aim window runs) turn the face onto the target (`ch.aimAt`; else the facing, yaw only) beyond a 3° dead zone, ≤ 70° yaw / 30° pitch; the face is the head's bind-pose forward | off in deaths, CC, full-body actions, hits, dashes, victory / defeat, druid forms |
| strain | during a cast the clavicles lift ≤ 3° and the forearms tremble (1.2°, 9.3 / 14.1 Hz) with ease(`castProgress`); let go over 0.12 s when the cast ends | every cast |

Run order: `handLayer` — wrist lock → grip turn → twoHand (carry, reach) → `armIK` → shield → fingers; `update()` —
hunch, knee → strain → aim / upright / staff carry → look → bow / gun. Measured with the game's own update loop on the
v2 champions (scratchpad `p4-aimfix.js`, the pickers' metrics; before → after): aim error at the marker, standing and
running — staves 4–68° → ≤ 0.4°, wands 2.5–18° → ≤ 0.5°, mace 3–21° → ≤ 1.5°, the relic's face 44–57° → ≤ 0.6°; in 2v2
bot matches the releases' median 8–44° → ≤ 0.4°. Two-handers, left grip centre → `grip2` (mean over the clip; orc /
dwarf / human): idle 16 / 33 / 17 cm → 5 / 32 / 3, standing attacks 10–32 → 1–17, `th_execute` 22–30 → 3–6, running
attacks 13–37 → 5–19 (the blend in and out of the carry), the run 79–105 → 0 — the weapon no deeper in the body than the
clip had it (± 1 cm). The dwarf's idle stays 32 cm short: every plan would push the 1.7 m axe's haft into its belly (a
`grip2` ≈ 0.30 m from the fist, or a new idle take, would close it). Staves: idle lean 23–44° → 14°, the run 110–129°
(head-down) → 12–19°, the foot ≥ 2 cm above the floor. Cost: 5–12 µs per champion per frame (casters), ≈ 28 µs (a
running staff), 30–55 µs (two-handers).

---

## 6. Timing contracts (sim ↔ animation)

| Event | Sim | Animation | Rule |
|---|---|---|---|
| Melee basic attack | blow lands `hitAt = clamp(0.06 + speed·0.065, 0.13, 0.24)` after the click (0.157 rogue … 0.203 executioner) | `strike` marker lands exactly at `hitAt` | wind-up played at `strike / hitAt` (≤ 2.0×), rest at natural speed; **never skip** the start |
| Ranged basic attack | bolt spawns at the click | `release` at **0.14 s** (as today; `bw_shot` / `rf_shot` already release at ≤ 0.12) | wind-up compressed the same way. Option R2 (below) removes the compression |
| Instant melee ability (**R1, shipped**) | effect lands `hitAt` after the press (the caster's basic-attack formula); cost, cooldown and GCD at the press | `strike` marker lands exactly at `hitAt` | as the melee basic attack: wind-up played at `strike / hitAt` (≤ 2.0×), rest at natural speed (a clip whose wind-up is longer loses its first frames) |
| Other instant ability | effect at the press | `strike` / `release` marker | the clip strikes / releases `STRIKE_LEAD` (0.07 s) after the start, so it must strike ≤ 0.08 s after its start |
| Cast | `caststart` → `cast.t` counts down → execute | `<set>_pre_start` → `<set>_pre_loop` until execute → release clip (release ≤ 0.12 s) | `castProgress` drives VFX intensity (hand glow, circle) and a 0–1 additive "strain" (shoulders up 3°, hands tremble) |
| Cast interrupted / failed | `castfail` / interrupt | `cm_interrupt` | stops the pre-loop |
| Dash | `dashDir`, 0.22–0.30 s | `cm_dash_fwd` / `cm_dash_back` at rate 0.30 / dur | one play per dash (today AB_ANIM **and** onDash both play it) |
| Charge | homing, up to 1.0 s, `dashEnd` on arrival | `*_charge_start` → `*_charge_loop` → `*_charge_hit` on `dashEnd` | the renderer must consume `dashEnd` |
| Leap | arc, up to 1.6 s, `dashEnd` | `*_leap_start` → `*_leap_air` → `*_leap_land` on `dashEnd` | landing strike 0.06 s after `dashEnd` (the landing VFX already fires there) |
| Blink / teleport | position jumps | `cm_blink_in` / `dg_ambush_in` at the new place; VFX burst at the old place | no roll |
| Tempest | ticks every 0.5 s (first at 0.20–0.25 s) | `sns_whirl` / `th_whirl` loop 0.5 s, phase so a `strike` falls on each tick | ticks don't cause hit-stop on the spinner |
| Stun with knockdown | stun buff + "knockdown" flag on Meteor, Ground Breaker, Quake | `cm_knockdown` → `cm_down_loop` → `cm_getup` (starts 0.6 s before the stun ends) | flag needed in the buff data |
| Death | `alive = false` | `cm_death_front / back / heavy` from the killing blow's direction and crit flag | every other action stops; `deadT` set |
| Hit | `dmg` event | front/back/heavy when idle, `cm_hit_add` during actions | DoT / HoT / zone ticks: no body reaction |
| Pet attack | damage at the attack start | `strike` at +0.07 s (as today) | R3 (optional): delay pet damage by the clip's strike time |

**R1, R2, R3 are sim changes** (`js/sim/sim.js`). They shift when damage lands by ~0.15 s, so the balance matrix
must be re-run after them (`docs/BALANCE.md`, auto-tune). Recommended: **R1 yes**, R2 and R3 only if the feel
test asks for it.

### R1 — shipped 2026-11-28 (Phase 7)

- **Which abilities**: every ability with `melee: true`, a hostile target and no cast time (`isStrike` in
  `sim.js`) — 23: Viper Strike, Gutting Edge, Skull Crack, Envenom, Crippling Poison (rogues, 0.158 s), Rending Blow,
  Crippling Slash, Shield Slam, Execute (warriors, 0.190 s), Rending Axes, Headtaker (Fury 0.164 s, Executioner
  0.203 s), Holy Strike (0.190 s), Shield Slam of the Protection Paladin (0.184 s), Stormstrike, Lava Lash (0.158 s),
  Rake, Shred, Ferocious Bite (cat 0.158 s), Maul (bear 0.177 s), Rime Strike, Glacier Cleave (Frost 0.164 s),
  Crimson Strike, Reaping Strike (Blood 0.197 s). The delay is `meleeHitT` of the caster's own basic attack (a druid
  form: that form's). Not delayed: casts (Skullsplitter strikes at the end of its cast), area strikes around the
  caster (Thrash, Ground Breaker, Radiant Storm, Winter's Howl, Sanguine Pulse), charges and leaps (they act on
  arrival), pet and ranged abilities.
- **The press** (`execute`) pays cost, cooldown and GCD, breaks stealth and sends the `ab` event at once (with
  `hit`: s until the blow); the effect waits in `f.strikes` and runs in `updateAuto` next to the basic swing
  (`landStrike`), at the first sim step at or after press + `hitAt` (0.167–0.217 s at 60 Hz).
- **The rules while it is under way are the basic swing's** (`landSwing`): nothing the caster suffers stops it
  (stun, silence, interrupt, pull, a form change, its own blink or dash) except death — a dead caster's strikes are
  dropped (`checkDeaths`, and `updateFighter` for battleground respawns). At the blow the target must still be
  there for it, measured from where both stand then: alive and not stealthed, within the ability's range + 0.3
  (+ the melee leeway while both move) and inside the 200° frontal arc. Otherwise it **misses** (`miss` event with
  `ab`: "Miss" for the attacker): cost, cooldown and GCD are spent and nothing else happens (no combo point, Holy
  Power or Runic Power; a finisher keeps its points). Immunity (Divine Shield, spawn protection) is handled by
  `damage` / `addBuff` as for every hit. Hard bots miss 3.4–4.6 % of their strikes (the target ran, blinked or
  stealthed in the 0.16–0.20 s); Skull Crack and Shield Slam interrupt at the blow, so a cast that ends within it
  goes off. Everything the effect reads (combo points, the target's health for Execute / Headtaker, behind for
  Shred, Killing Cold) is read at the blow.
- **Flag**: `SIM_FLAGS.R1` in `sim.js` (default on); `false` (or `?r1=0` in the page address) restores the
  instant effect for A/B tests — the renderer follows the same flag.
- **Networking**: nothing new in the snapshot (as the swing's pending blow, `f.strikes` lives on the host only);
  guests see the host's `ab` and `dmg` events in order, and their own press is animated by the same
  `world.onAbilityAnim` → `strikeDelayFor`, so the predicted clip strikes at the same `hitAt`.
- **Renderer**: `world.onAbilityAnim` (and the class screen's `previewAbility`) pass `strikeDelayFor(cls, spec, ab)`
  as `hitAt` to `Character.play`, which times the ability's clip like a swing, with the 2.0× cap of this table
  (basic swings still use 2.2×); druid forms take it through `FormController.play` → `startAct`. Measured in bot
  matches at 60 Hz: the clip's strike frame comes 0.150–0.200 s after the press and the damage one frame (17 ms)
  later (`sns_bash` two), exactly as for basic swings, in every strike that no other blow of the same champion
  overlapped (45 of 45 in two 2v2 matches). Before, the number came at the press and the hit-stop it started froze the wind-up: the
  strike frame followed 0.12–0.18 s after the number. Clips that skip part of their start at 2.0×: `dg_stab`
  0.035 s, `th_execute` 0.087 s, `dw_lash` 0.085 s (re-trim or re-pick in the second pass).
- **Renderer rules (heroes.js `R1_PLAY`, 2026-11-28)**: a basic swing pressed while an R1 ability's clip is before
  its strike waits for that strike and then plays timed to its own blow (`play` queues it, `update` starts it); a
  hit-stop never freezes a wind-up timed to a strike still to come (a new timed action ends the previous blow's
  hit-stop; a blow's hit-stop is ignored more than 0.04 s before the playing action's own strike). Before, a swing
  in the wind-up replaced the ability's clip and the previous blow's hit-stop froze the next wind-up, so that strike
  frame came 0.05–0.15 s late (32 of 141 strikes in 24 hard-bot duels — Fury 7 of 11, Blood 7 of 18). 2v2 bot matches
  at 30 Hz (5–6 each, `p4-aimfix-game.js`): melee blows whose strike frame is within one frame of the damage event 68 %
  → 79 % (482 / 707 → 689 / 869), the overlapping ones 39 % → 62 %, Fury 74 % → 87 %; blows no other blow of the same
  champion overlapped stay ≈ 97 %. Still open: an ability pressed during a swing's wind-up replaces the swing. The impact bursts `vfx.js` plays on the `ab`
  event (Skull Crack, Shield Slam, Holy Strike, Shield Slam of the paladin) and press sounds that are impacts
  (`AB_SOUND`: `melee_heavy`, `shield`, `stun`, `mark_pop` …) still come at the press — they can use the `ab`
  event's `hit` or the `dmg` event.
- **R2 / R3 / R4: not done** — no feel test asked for them. R2 (a ranged bolt leaving at its release) would give
  every strafing target 0.14 s more to dodge each ranged basic attack — ranged hit rates moved the lab by 10+
  points in earlier updates — for a gap the bolt leaving the weapon tip already hides (`VFX.syncProjectiles`, the
  bow / gun layers loose on the game's release); R3 (pet damage at the clip's strike) is a 0.07 s gap and belongs with
  the creature clips of Phase 5 once their strike markers are measured; R4 (hitbox per minion kind) is not a timing
  issue and moved Enhancement by 6 points the last time a pet hitbox changed.

---

## 7. Animation manifest

`assets/models/anims/manifest.json` replaces `ATTACK_ANIMS`, `ACTIONS`, `IMPACT` and `AB_ANIM`:

```json
{
  "clips": {
    "th_atk_1": { "file": "th.json", "src": "th_atk_1", "trim": [0.42, 1.42], "layer": "upper",
                  "loop": false, "markers": { "strike": 0.34 }, "ikL": 1, "speed": 1.0 }
  },
  "sets": { "warrior:arms": "th", "berserker:executioner": "th", "paladin:crusader": "th" },
  "attacks": { "th": ["th_atk_1", "th_atk_2", "th_atk_3"], "dw": [["dw_atk_r1", "dw_atk_r2"], ["dw_atk_l1", "dw_atk_l2"]] },
  "abilities": { "execute": "th_execute", "skullsplitter": { "cast": ["th_windup_start", "th_windup_loop"], "release": "th_execute" } },
  "fallback": { "th_rend": "th_atk_1", "*_victory": "cm_defeat" }
}
```

- One JSON per set (`cm.json`, `sns.json` …) made by `tools/anim-extract.mjs` (existing) from each Tripo export:
  ~0.6–1 MB each before compression; load only the sets in the match (≤ 4 sets + `cm` in a 2v2).
- `fallback`: like WoW, a missing clip falls back to a related one, so the game runs at every stage of production.
- `grip` (2026-11-29, heroes.js `gripMode` / `gripQuat`): how a merged weapon sits in the fist during the clip —
  `fist` (as fitted), `rev` (π about the palm axis Z), `flip` (π about the haft Y), `revflip` (both), `pinch`
  (−π/2 about Z) or `[z, y, x]` degrees (turned Z, then Y, then X); per champion `{ "default": …, "cls": …,
  "cls:spec": … }`, whose values may be per hand `{ "r": …, "l": … }` (a missing hand = `fist`). A stance idle's
  `gripLib` is the grip of the library clips (no manifest entry) that play over the stance. See ATTACK_ANIMATIONS.md
  "Grip fix after Phase 4".

---

## 8. Producing the clips (Tripo AI animation)

### 8.1 Animation master

One rigged body used for **every** humanoid clip: a medium-build heroic human, 1.95 m, T-pose, generated with
**medium shoulder armour** (so motions keep the arms away from big pauldrons), empty hands, Mixamo skeleton (as the
K12 guard used for `attacks.json`). Generated + retopo + rig once (~100 credits). Keep the K12 guard as a second
master to compare.

### 8.2 Prompt template

```
A heroic warrior [WEAPON + GRIP: e.g. "holding a heavy two-handed axe, right hand high on the haft near the head,
left hand low near the end"], [START: "starting in a wide combat stance with the axe held diagonally across the
body"]. [MOTION from the tables]. [END: "returns to the starting stance" | "seamless loop"]. Stays in place,
feet planted [or: "one step forward and back"], powerful and fast, realistic weight.
```

Rules learned from `attacks.json` (docs/ATTACK_ANIMATIONS.md): say which hand holds what, say where the weapon
travels ("from over the right shoulder down to the left hip"), ask for one motion per clip, keep "in place". Names
are cut to 64 characters — start every prompt with a unique tag (`[th_atk_1]`) so the export maps by regex.
**Never name the off-hand item in an attack prompt** (pilot: a named shield made the model swing the shield arm in 6
of 6 clips); describe the free hand ("his left fist stays in front of his chest") and hold the item with `offL`.
Generate two variants per clip and pick (docs/ATTACK_ANIMATIONS.md "What the pilot taught").

### 8.3 Per clip

1. Generate on the master (20 credits). Click the card, wait until it is loaded (✓), so it can be exported.
2. Batch export per set (GLB, skeleton + all motions), `tools/anim-extract.mjs --map <set>.map.json`.
3. Measure markers: weapon-tip speed peak with the real item on a real champion (`measureImpact` in
   `attack-anims.js`), confirmed frame by frame in the viewer; write them into the manifest.
4. Motion strip QA (§9). A failing clip is re-generated with a sharper prompt (budget 20 % re-rolls).

---

## 9. QA per clip

- **Strip**: 8 frames from start through the marker to the end, side + front view, on the lightest (Rogue) and
  heaviest (Bull-folk / Orc with pauldrons) bodies, real items attached, tip path drawn.
- Pass if: the weapon tip leads with the edge (+X) at `strike`, or points at the target within 20° at `release`;
  no hand passes through the body or a pauldron; feet don't slide > 5 cm in `full` clips; loops have no pop; the
  pose at the end matches the stance idle within 10° per bone.
- In-game: a 2v2 bot match per set, with the ability bar cycled (viewer harness), no console errors.

---

## 10. Code fixes that ship with the new set (found in the inventory)

1. `deadT` is never set (`heroes.js:500, 673`) → hit reactions overlay the death.
2. `side` toggles on every `play()` (`heroes.js:634`) → keep a per-set attack counter; L/R weapon-tip selection for
   VFX from the clip's hand, not `side`.
3. Abilities with both an AB_ANIM dash/charge kind and a `dash` event play twice in one frame.
4. `dashEnd` (`sim.js:992`) is ignored → needed for charge/leap landings.
5. `W.onHitFlinch` (`world.js:465`) and `ACTIONS.flinch` are dead code; `slash.rogue`, `bash.rogue`,
   `finisher['paladin:protection']` are unreachable.
6. Druid form models update before the hit-stop scaling (`heroes.js:723` vs `728`) and receive actions meant for
   the hidden humanoid → forms get their own state machine (`04-pets-summons-forms.md`).
7. The preview's attack button plays melee clips with `RANGED_LEAD`; preview durations differ from the game's.
8. Speed for locomotion from sim velocity (no spikes after teleports); strafe from the movement angle (no yaw hack).

Status 2026-11-28 (Phase 4): 1 done (`die()`: the action and additive layers stop, `deadT` runs, `hit()` / `play()`
ignore a corpse); 2 done (one counter per action kind; the VFX tip from the clip's hand); 3 done (a dash ability is
animated once, by its `dash` event); 4 done (`dashEnd` → charge hit / leap land); 5 done (dead entries removed);
6 was done by forms.js (Phase 5); 7 done (the class screen's attack uses the match's swing time and hitAt); 8 done for
the spikes (a snap or a > 3 m forced move is not a speed) and the strafe (the yaw hack is off once the strafe clips
ship). Speed still comes from the rendered displacement (a guest has no sim velocity), with the teleports taken out.

---

## 11. Runtime: animation states (Phase 4, 2026-11-28)

Every state below **plays its clip once that clip has loaded** (manifest `clips` entry + set file), a set's clips only
once the set is on (its idle + one attack loaded: `setIsOn`) and only on that set's champions; until then the state
looks exactly as before. Code: heroes.js `update()` / `movePose` / `ccPose` / `locoTo` / `playClip` / `dashAnim` /
`hit(strength, info)` / `die()`; world.js `animEvent`, `onDash`, `onHit`; attack-anims.js `abilityClips`, `clipOn`.

| State | Clips | Trigger (sim → renderer) |
|---|---|---|
| Walk / run / sprint | `cm_walk` < 0.45, `cm_run`, `cm_sprint` > 1.12 (stride-matched) | speed / base speed (`st.speed`), m/s (`st.v`) |
| Direction | `cm_strafe_l/r` 60–120°, `cm_run_back` ≥ 150°, linear blends 30–60° / 120–150°, one shared phase | `st.moveAng` (movement − facing); needs all three clips, until then today's reversed run + body yaw |
| Stance arms | `<set>_run_up` (walk: the stance idle's upper body), `<set>_sprint_up` | moving, set on |
| Turn | `cm_turn_l/r` (lower, idle upper) | standing, facing swings > 50° (`st.yaw`) |
| Air | `cm_jump_start` → `cm_jump_air` → `cm_fall` (≥ 0.8 s) → `cm_land` / `cm_land_heavy` (> 2.5 m fall) | `st.air`, `st.vy`, `st.y` (rendered height) |
| Hits | `cm_hit_front` / `cm_hit_back` (sim `back` flag), `cm_hit_heavy` (crit or ≥ 12 % max HP), `cm_hit_add` during actions | `dmg` event; zone / tempest ticks (`tick`) no body reaction |
| Stun | `cm_stun_start` → `cm_stun_loop` | stun buff |
| Knockdown | `cm_knockdown` → `cm_down_loop` → `cm_getup` (when the stun has its length left) | stun named Knocked Down / Quaked / Meteor Strike (the sim's names, as forms.js reads Frozen Trap; no sim change) |
| Disorient | `cm_disorient_loop` (falls back to `cm_stun_loop`) | disorient buff (not the Freezing Trap) |
| Root struggle | `cm_root_struggle` (lower) | root buff (not Glacial Nova's "Frozen") + a move key held (`wantMove`, renderer-only sim flag) |
| Frozen | no clip: the animation's time stops (Freezing Trap); the legs only for the "Frozen" root | buff names |
| Silence / interrupt | `cm_silence_add` (additive), `cm_interrupt` (upper) | `buff` silence; `interrupted` / `castfail` events |
| Cast | the ability's `cast` [start, loop] else `<set>_pre_start` / `_pre_loop` → its `release` | `st.castAb`, the `ab` event |
| Ability | `abilities["<set>:<ab>"]` or `abilities[<ab>]` (104 entries, 06's Clip column) | the `ab` event |
| Dash | `cm_dash_fwd` / `cm_dash_back` at clip length / dash length (0.22–0.30 s) | `dash` event (once) |
| Charge / leap | `*_charge_start` → `_loop` → `_hit`, `*_leap_start` → `_air` → `_land` | `dash` → `dashEnd` events |
| Blink | `cm_blink_in` / `dg_ambush_in` (ability entries) | the `ab` event (same tick as the jump) |
| Tempest | `abilities[steel_tempest / bladestorm].loop` (`sns_whirl`, `th_whirl`), no mesh spin | tempest buff |
| Stealth | `<set>_stealth_idle` / `_stealth_walk` | stealth buff |
| Death | `cm_death_front` / `_back` (blow from behind) / `_heavy` (crit), from its first frame | death; the last blow from `dmg` |
| Round end | `<set>_victory` (winners), `cm_defeat` (the losing team's survivors) | `roundEnd` / `matchEnd` state |

Full-body clips own the legs only while standing (their legs come in through the action's full copy), except
dashes, charges, leaps, heavy hits and heavy landings. A CC with its own clip ends the playing action.

**Grounding.** At construction a generated champion whose own idle puts its lowest foot vertex more than 0.10 m into
the floor is lifted by the excess (every champion right today sinks its toes 2–9 cm and is left alone; the v2 orc
warrior 0.16 → 0.10, Feral's humanoid 0.127 → 0.10; with `?v2=0` Arms 2.5 cm, Elemental 1.8 cm, Feral 2.9 cm). A
loaded full / lower clip whose pelvis drops below 75 % of the idle's gets a lift curve measured on the champion's own
skinned mesh every ~0.06 s (no body vertex under the floor, no foot deeper than in its idle; cached per model, the
deaths / knockdown / getup / defeat / heavy landing measured in idle time after construction). Pilot candidates:
sink 0.19–0.70 m before, ≤ 0.03 m after.

**What each clip must carry in its manifest entry** (besides `file`, `src`, `trim`, `layer`, `loop`):
- locomotion loops: `stride` (m per cycle of the trimmed clip on a 1.95 m champion), left foot down at phase 0;
- deaths, `cm_knockdown`, `cm_getup`, `cm_defeat`, `cm_land_heavy`: `inPlace: false` if the fall's travel is to be
  kept (the body then lies off its spot; `rootScale` defaults to 1); `ground` only to override the measured lift;
- spins (`sns_whirl`, `th_whirl`, `th_spin_once`, `dw_*` spins): `keepTurn: 1` (else 75 % of the hips' heading — the
  spin itself — is taken out);
- actions: `strike` (melee) or `release` (spells, shots) — the timing contract; `hand` for left-hand clips; `grip`,
  `offL`, `ikL` / `ikL_on` / `ikL_off`, `bow` / `gun` as before;
- markers read today: `strike`, `release`, `ikL_on` / `ikL_off`, bow `nock` / `draw_start` / `release`, gun
  `shoulder` / `lower`. Not read yet: `hit2`, `item_hide_*` / `item_show_*`, `foot_l/r`, `launch` / `land`, `loop_from`.
