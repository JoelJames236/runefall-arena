// Realistic champions built from CC0 assets (Quaternius Universal Base Characters,
// Modular Fantasy Outfits, Universal Animation Library 1+2, Fantasy Props MegaKit).
//
// Each class = an outfit (skinned, shares the UE-mannequin style skeleton) + a base-body head
// transplanted onto the outfit skeleton + hair + weapon props, with a per-class colour grade.
// Animation: one AnimationMixer per champion with a layered state machine — the lower body
// keeps running the locomotion clip while the upper body plays attacks / casts / hit reactions.
//
// Public API matches the old procedural Character: constructor(cls), root, cls, act, opacity,
// update(dt, st), play(kind, dur), hit(strength), setOpacity(a), focusWorld(out), weaponTipWorld(out).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { makeMaterials, makeClassWeapon, equipArmor } from './armory.js';
import { FormController } from './forms.js';
import { applyRace, RACES, RACE_OF } from './races.js';
import { consolidate } from './consolidate.js';
import { CHAMPION_MODELS, RACE_HEIGHT, championModel, championState, setRetargetSource, analyse, retargetClip } from './champions.js';
import { CREATURE_MODELS } from './creatures.js';
import { PRIO, request, getModel, progressOf, watch } from './modelstore.js';
import { loadAttackAnims, ANIM_CLIPS, RAW_CLIPS, ATTACK_ANIMS, animSource, loadManifest, MANIFEST, MANIFEST_CLIPS, MANIFEST_RAW, clipMeta, clipSource, attacksFor, idleFor, resolveClip, abilityEntry, setOf, setIsOn, clipOn } from './attack-anims.js';
import { BowRig, bowEvents } from './bow.js';
import { GunAim, gunEvents } from './gun.js';
import { TwoHandReady } from './twohand.js';
import { AimFix } from './aimfix.js';
export { ANIM_CLIPS }; // for the test harness (cut times)
import { validSpec, specsOf, kit } from '../data/classes.js';

// Rim light for champions: a cheap view-dependent fresnel glow added to the emissive term of any
// material that defines USE_RIM, so every silhouette reads clearly against the arena at any distance.
THREE.ShaderChunk.emissivemap_fragment += `
#ifdef USE_RIM
  { float rimV = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0); totalEmissiveRadiance += RIM_COLOR * (rimV * rimV * rimV); }
#endif`;
export function addRim(m, color = 'vec3(0.34, 0.33, 0.38)') { if (!m || m.isMeshBasicMaterial || m.isSpriteMaterial || (m.defines && m.defines.USE_RIM !== undefined)) return; m.defines = { ...(m.defines || {}), USE_RIM: '', RIM_COLOR: color }; m.needsUpdate = true; }

const M = 'assets/models/', P = 'assets/props/', TX = 'assets/tex/';
const GL = {};        // loaded glTFs by name
const CLIPS = {};     // clip name -> { full, upper, lower }
let TEX = null;       // shared PBR textures for procedural weapons
let ready = false;
let LOWER = null;     // lower-body bone names (for the upper / lower clip split)

// ------------------------------------------------------------------ class looks
// Every class has a fixed race (races.js bakes its proportions and face); every spec has its own
// look: base outfit, hair, skin, weapons and (in outfits.js) a complete equipment set of its own.
//   outfit/head/parts: CC0 body pieces   hide: outfit meshes to drop   tint/tintAmt: cloth colour grade
//   skinTint: race skin colour            hair/hairTint: hair meshes     weapons: hand props   idle: stance clip
const ORC_SKIN = [0.42, 0.62, 0.3], ELF_SKIN = [1.0, 0.88, 0.8], DWARF_SKIN = [1.0, 0.76, 0.64];
const LOOKS = {
  // Sun Elf magisters: slender, long platinum hair, glowing eyes
  mage: { outfit: 'Male_Ranger', head: 'Superhero_Male_FullBody', hair: ['Hair_Long'], hairTint: [0.92, 0.88, 0.74], hide: ['Head_Hood', 'Acc_Pauldron'],
    tint: [0.12, 0.18, 0.48], tintAmt: 0.82, skinTint: ELF_SKIN, scale: 1.0, weapons: ['frostwand', 'tome'], idle: 'Idle_Loop', glow: 0x7fd0ff },
  // Human rogue: hooded black leathers
  rogue: { outfit: 'Female_Ranger', head: 'Superhero_Female_FullBody', hair: [], hide: ['Head_Hood', 'Acc_Pauldron'],
    tint: [0.12, 0.1, 0.15], tintAmt: 0.85, skinTint: [0.95, 0.86, 0.8], scale: 0.98, weapons: ['fang', 'fangL'], idle: 'Sword_Idle' },
  // Orc warrior: green skin, heavy black-iron plate, cleaver and spiked round shield
  warrior: { outfit: 'Male_Ranger', head: 'Superhero_Male_FullBody', hair: [], hide: ['Head_Hood', 'Acc_Pauldron'],
    tint: [0.2, 0.17, 0.15], tintAmt: 0.75, skinTint: ORC_SKIN, scale: 1.08, weapons: ['orcaxe', 'orcshield'], idle: 'Idle_Shield_Loop' },
  // Dwarf berserker: bare-chested slayer with a blazing crest and beard
  berserker: { outfit: 'Superhero_Male_FullBody', head: null, parts: [{ src: 'Male_Peasant', only: ['Legs', 'Feet'] }], hair: [], hairTint: [0.86, 0.32, 0.07], hide: [],
    tint: [0.22, 0.16, 0.12], tintAmt: 0.65, skinTint: DWARF_SKIN, scale: 1.0, weapons: ['warAxe', 'warAxeL'], idle: 'Sword_Idle', weaponScale: 1.0, axeTint: [0.5, 0.48, 0.46] },
  // Human paladin: gilded plate and a two-handed sun hammer
  paladin: { outfit: 'Male_Ranger', head: 'Superhero_Male_FullBody', hair: ['Hair_Beard'], hairTint: [0.36, 0.24, 0.12], hide: ['Head_Hood', 'Acc_Pauldron'],
    tint: [0.8, 0.74, 0.6], tintAmt: 0.7, skinTint: [1, 0.9, 0.82], scale: 1.06, weapons: ['sunhammer'], idle: 'Sword_Idle', glow: 0xffe08a },
  // Human priest: vestments and a radiant mace
  priest: { outfit: 'Female_Peasant', head: 'Superhero_Female_FullBody', hair: ['Hair_Buns'], hide: [],
    tint: [0.9, 0.85, 0.72], tintAmt: 0.72, skinTint: [1, 0.96, 0.94], scale: 1.0, weapons: ['sunmace'], idle: 'Idle_Loop', halo: true, glow: 0xffd98a },
  // Orc shaman: brown-green skin, long black hair, fur and bone
  shaman: { outfit: 'Male_Peasant', head: 'Superhero_Male_FullBody', hair: ['Hair_Long'], hairTint: [0.08, 0.06, 0.05], hide: ['Arms_1'],
    tint: [0.4, 0.3, 0.2], tintAmt: 0.6, skinTint: [0.5, 0.6, 0.32], scale: 1.06, weapons: ['stormmace', 'relic'], idle: 'Idle_Loop', glow: 0x4ad8ff },
  // Jungle troll hunter: tall, blue-green skin
  hunter: { outfit: 'Male_Ranger', head: 'Superhero_Male_FullBody', hair: [], hide: ['Head_Hood', 'Acc_Pauldron'],
    tint: [0.28, 0.3, 0.22], tintAmt: 0.6, skinTint: [0.42, 0.62, 0.66], scale: 1.1, weapons: ['bow'], idle: 'Idle_Loop', hairTint: [0.62, 0.12, 0.08] },
  // Undead necromancer: grey-green skin, hooded grave robes
  necromancer: { outfit: 'Male_Ranger', head: 'Superhero_Male_FullBody', hair: [], hide: ['Head_Hood', 'Acc_Pauldron'],
    tint: [0.14, 0.17, 0.13], tintAmt: 0.85, skinTint: [0.55, 0.62, 0.5], scale: 1.0, weapons: ['bonestaff'], idle: 'Idle_Loop', glow: 0x7aff6a },
  // Bull-folk druid: huge, brown fur; hooves instead of boots
  druid: { outfit: 'Superhero_Male_FullBody', head: null, parts: [{ src: 'Male_Peasant', only: ['Legs'] }], hair: [], hide: [],
    tint: [0.3, 0.24, 0.14], tintAmt: 0.6, skinTint: [0.52, 0.36, 0.24], scale: 1.12, weapons: ['druidstaff'], idle: 'Idle_Loop', glow: 0x8ad86a, hairTint: [0.18, 0.11, 0.07] },
};
// spec looks ("class:spec"): overrides on top of the class look
LOOKS['mage:fire'] = { ...LOOKS.mage, tint: [0.44, 0.1, 0.06], hairTint: [0.95, 0.62, 0.3], weapons: ['firewand', 'tome'], glow: 0xff7a2a };
LOOKS['rogue:assassination'] = { ...LOOKS.rogue, hair: ['Hair_Buns'], hairTint: [0.32, 0.08, 0.05], tint: [0.1, 0.18, 0.08], tintAmt: 0.85 };
LOOKS['warrior:arms'] = { ...LOOKS.warrior, outfit: 'Superhero_Male_FullBody', head: null, parts: [{ src: 'Male_Peasant', only: ['Legs', 'Feet'] }], hide: [], weapons: ['greatAxe'], axeStyle: 'orc', idle: 'Sword_Idle', tint: [0.3, 0.2, 0.16] };
LOOKS['berserker:executioner'] = { ...LOOKS.berserker, hairTint: [0.1, 0.08, 0.07], beardLen: 0.42, weapons: ['greatAxe'], weaponScale: 1.0, tint: [0.14, 0.12, 0.11], tintAmt: 0.75, castPose: 'Sword_Block' }; // castPose: Skullsplitter wind-up
LOOKS['paladin:protection'] = { ...LOOKS.paladin, weapons: ['holysword', 'towershield'], idle: 'Idle_Shield_Loop', tint: [0.3, 0.36, 0.52] };
LOOKS['priest:shadow'] = { ...LOOKS.priest, hair: [], tint: [0.26, 0.14, 0.36], tintAmt: 0.82, halo: false, glow: 0xa060ff, voidOrb: true };
LOOKS['shaman:enhancement'] = { ...LOOKS.shaman, hair: [], weapons: ['stormaxe', 'stormaxeL'], idle: 'Sword_Idle', tint: [0.3, 0.34, 0.4], glow: 0x9ae8ff };
LOOKS['hunter:sharpshooter'] = { ...LOOKS.hunter, weapons: ['longbow'], idle: 'Idle_Loop', tint: [0.24, 0.2, 0.16] };
LOOKS['necromancer:curser'] = { ...LOOKS.necromancer, tint: [0.15, 0.1, 0.2], glow: 0xb070ff };
LOOKS['druid:feral'] = { ...LOOKS.druid, weapons: [] };
// Frost Dread Knight: the turn of its two code-built runeblades in the fist per clip (fistWeapons; look.clipGrip, library
// clips too), per hand { r, l }: 'idle' (the idle hold), 'pinch', 'fist' or [z, y, x] ° from the fist grip (gripQuat). With
// 'fist' / the idle hold a blade went through the torso or head in a third of a bot duel's frames: chop_l's guard hand
// through the head, the cast pose (Grave Chains, Winter's Howl, Rune Ward, Heart of Winter) and the victory through the
// belly, the flinches / interrupt / getup through the head, the run's swinging arms through chest and back; with these
// and carry none (grip verify 2026-11-29). chop_r / chop_l: the striking blade sweeps level and meets the target at the
// strike (it hung down to the floor). carry (as Blood): the idle's arms over the shared cm_* legs.
const DK_FROST_GRIP = {
  chop_l: { l: 'pinch', r: [-90, 0, 45] }, chop_r: 'pinch',
  Sword_Regular_A: { r: [45, 0, -45], l: 'idle' }, Sword_Regular_B: { r: [-15, 0, -75], l: [-45, 0, -45] }, Sword_Attack: { r: [30, 0, -15], l: 'idle' },
  Spell_Simple_Shoot: { r: [-15, 0, -45], l: 'idle' }, Dance_Loop: { r: [-15, 0, -30], l: 'idle' },
  cm_hit_front: { r: [-30, 0, 0], l: [-45, 0, 0] }, cm_hit_back: { r: [-75, 0, 0], l: [-30, 0, 0] }, cm_hit_heavy: { r: [-30, 0, 0], l: [-60, 0, -30] },
  cm_interrupt: { r: [-75, 0, -30], l: [-30, 0, 0] }, cm_stun_start: { r: [-45, 0, 75], l: [-30, 0, 0] }, cm_stun_loop: [-30, 0, 0],
  cm_knockdown: { r: [-30, 0, 0], l: 'fist' }, cm_down_loop: [-30, 0, 0], cm_getup: { r: [-75, 0, 60], l: [165, 0, 15] },
  cm_disorient_loop: { r: [-45, 0, 0], l: [45, 0, -30] }, cm_death_front: { r: [-60, 0, 0], l: [-60, 0, -45] },
  cm_death_back: { r: [0, 0, -45], l: [-105, 0, -30] }, cm_defeat: { r: [-120, 0, 0], l: [-60, 0, -15] }, cm_land_heavy: { r: [-45, 0, 45], l: [-30, 0, -60] },
  cm_hit_add: { r: [45, 0, -30], l: 'idle' }, // the additive flinch over the carry hold (its right arm jerks up: the blade crossed the face)
};
// Dread Knight (Risen): pale undead knight in dark plate, two frost runeblades / a blood-runed greatsword
LOOKS.dreadknight = { outfit: 'Male_Ranger', head: 'Superhero_Male_FullBody', hair: [], hide: ['Head_Hood', 'Acc_Pauldron'],
  tint: [0.16, 0.2, 0.3], tintAmt: 0.8, skinTint: [0.7, 0.76, 0.84], scale: 1.07, weapons: ['runesword', 'runeswordL'], idle: 'Sword_Idle', glow: 0x7ad0ff, race: 'undead', hunch: 0, genLift: 0.12,
  carry: true, clipGrip: DK_FROST_GRIP }; // Risen: upright, no undead stoop
// carry: no stance set, so the shared cm_* legs (run, sprint, strafes, back, walk, turns, jump, root struggle) brought
// their own arms, which pump an empty fist: the code-built greatsword swung across the hips, back over the shoulder and
// through the torso (grip verify 2026-11-29). The look's idle (Sword_Idle) plays the upper body over them instead.
// clipGrip: this look's turn of a code-built weapon per Tripo clip (fistWeapons; over the clip's own grip): axe2h
// 'palmRev' — raised at the wind-up, at the target at the strike, the same top right → bottom left swing ('fist' trailed
// the tip 1.2 m behind, then 16 cm into the floor); the stun / knockdown / flinch takes 'palm' — the blade up at the
// side ('fist' laid it across the hips and through the thighs, and into the floor in the fall)
LOOKS['dreadknight:blood'] = { ...LOOKS.dreadknight, weapons: ['greatsword'], tint: [0.22, 0.07, 0.09], glow: 0xff3a4a, carry: true,
  clipGrip: { axe2h: 'palmRev', cm_stun_start: 'palm', cm_stun_loop: 'palm', cm_knockdown: 'palm', cm_hit_front: 'palm', cm_hit_back: 'palm', cm_hit_heavy: 'palm' } };
// undead summons (minions)
LOOKS.ghoul = { outfit: 'Male_Peasant', head: 'Superhero_Male_FullBody', hair: [], hide: [], tint: [0.2, 0.24, 0.16], tintAmt: 0.8, skinTint: [0.5, 0.6, 0.42], scale: 0.95, weapons: [], idle: 'Zombie_Idle_Loop', walk: 'Zombie_Walk_Fwd_Loop', noArmor: true, race: 'undead' };
LOOKS.abomination = { ...LOOKS.ghoul, outfit: 'Superhero_Male_FullBody', head: null, parts: [{ src: 'Male_Peasant', only: ['Legs', 'Feet'] }], skinTint: [0.55, 0.66, 0.46], scale: 1.4, race: 'orc' };
// Beastmaster's silverback gorilla (generated model only; without it the pet falls back to the procedural jungle cat).
// ape: a deep forward lean and bent knees on top of the human clips (see Character.update)
LOOKS.gorilla = { outfit: 'Male_Peasant', head: null, hair: [], hide: [], tint: [0.2, 0.2, 0.2], tintAmt: 0.5, skinTint: [0.3, 0.3, 0.3], scale: 1.0, weapons: [], idle: 'Idle_Loop', walk: 'Jog_Fwd_Loop', noArmor: true, race: 'ape', hunch: 0.42, knee: -0.32 };

// one-shot actions: kind -> per-class clip list (alternated) + whether it should use the full body
const ACTIONS = {
  // basic attacks: motions made with Tripo's AI animation for each weapon (attack-anims.js); a list alternates
  attack: { 'berserker:executioner': ['axe2h', 'sweep2h'], 'warrior:arms': ['axe2h', 'sweep2h'], paladin: ['smash2h', 'axe2h'], 'paladin:protection': ['sword_fore', 'sword_back'],
    'shaman:enhancement': ['chop_r', 'chop_l'], berserker: ['chop_r', 'chop_l'], warrior: ['chop_r', 'sword_back'], rogue: ['stab_r', 'hook_l'], mage: ['wand'], priest: ['scepter'], shaman: ['scepter'],
    hunter: ['bow'], necromancer: ['staff'], druid: ['staff'], dreadknight: ['chop_r', 'chop_l'], 'dreadknight:blood': ['axe2h'], ghoul: ['Zombie_Scratch'], abomination: ['Zombie_Scratch'], gorilla: ['Punch_Jab', 'Punch_Cross'] },
  slash: { any: ['Sword_Regular_A', 'Sword_Regular_B'] },
  stab: { any: ['Punch_Cross', 'Punch_Jab'] },
  finisher: { any: ['Sword_Attack'], rogue: ['Melee_Hook'], berserker: ['Sword_Regular_C'], paladin: ['Sword_Regular_C'], 'berserker:executioner': ['Sword_Attack'], 'warrior:arms': ['Sword_Attack'] },
  bash: { any: ['Shield_OneShot'] },
  release: { any: ['Spell_Simple_Shoot'] },
  raise: { any: ['Spell_Simple_Shoot'], berserker: ['Punch_Cross'] },
  slam: { any: ['Sword_Attack'], shaman: ['OverhandThrow'], berserker: ['OverhandThrow'], 'berserker:executioner': ['Sword_Regular_C'] },
  dash: { any: ['Roll'], full: true },
  charge: { any: ['Shield_Dash'], berserker: ['Sword_Dash'], full: true },
};
// (05 §10.5: rogues never slash or bash, the shield paladin has no finisher; 'flinch' is hit(1) in play())

// ------------------------------------------------------------------ animation states (docs/remodel/05 §4–§6)
// Every state below plays its remodel clip once that clip has loaded (and, for a stance set's clips, once the set is
// on: attack-anims.js clipOn); until then the state looks exactly as it did before the remodel.
// Buff names the sim gives its crowd control (forms.js reads the same names): stuns that knock down, the Freezing
// Trap's block of ice (the pose holds: cm_frozen, no clip), Glacial Nova's frost root (the legs hold).
const KNOCKDOWN = new Set(['Knocked Down', 'Quaked', 'Meteor Strike']);
const FROZEN_SOLID = 'Frozen Trap', FROZEN_ROOT = 'Frozen';
const TEMPEST_AB = { 'Steel Tempest': 'steel_tempest', Bladestorm: 'bladestorm' }; // tempest buff → the ability whose `loop` spins
const WALK_BELOW = 0.45, SPRINT_ABOVE = 1.12;   // locomotion speed (share of the class's run speed): walk / sprint clips
const TURN_AT = 50 * Math.PI / 180;            // standing: a facing change this big plays cm_turn_l / _r
const FALL_AFTER = 0.8, HEAVY_FALL = 2.5;      // s airborne before cm_jump_air becomes cm_fall; m of fall for cm_land_heavy
const GROUND_TOL = 0.10;  // feet grounding: a champion whose own idle puts its lowest foot vertex deeper than this into
                          // the floor is lifted by the excess (every champion right today sinks its toes 2–9 cm: unmoved)
const GROUND_IDS = ['cm_death_front', 'cm_death_back', 'cm_death_heavy', 'cm_knockdown', 'cm_down_loop', 'cm_getup', 'cm_defeat', 'cm_land_heavy'];
const NO_LIB = () => false;  // resolveClip: manifest clips only (a library fallback means "not shipped")
const NONE = [];
const upOrNull = x => x || null;
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
const buffNamed = (buffs, name, type) => { for (let i = 0; i < buffs.length; i++) if (buffs[i].name === name && (!type || buffs[i].type === type)) return true; return false; };

// the library clips basic attacks used before (and still use when assets/models/anims/attacks.json can't load)
const ATTACK_FALLBACK = { 'berserker:executioner': ['TreeChopping_Loop'], 'warrior:arms': ['TreeChopping_Loop'], paladin: ['TreeChopping_Loop'], 'paladin:protection': ['Sword_Regular_A', 'Sword_Regular_B'],
  'shaman:enhancement': ['Sword_Regular_A', 'Sword_Regular_B'], berserker: ['Sword_Regular_A', 'Sword_Regular_B'], warrior: ['Sword_Regular_A', 'Sword_Regular_B'], rogue: ['Punch_Jab', 'Punch_Cross'],
  mage: ['Spell_Simple_Shoot'], priest: ['Spell_Simple_Shoot'], shaman: ['Spell_Simple_Shoot'], hunter: ['Pistol_Shoot'], necromancer: ['Spell_Simple_Shoot'], druid: ['Spell_Simple_Shoot'],
  dreadknight: ['Sword_Regular_A', 'Sword_Regular_B'], 'dreadknight:blood': ['TreeChopping_Loop'] };
// s into each attack clip at which the blow lands (measured: peak speed / furthest reach of the striking hand)
const IMPACT = { Sword_Regular_A: 0.25, Sword_Regular_B: 0.27, Sword_Regular_C: 0.65, Sword_Attack: 0.4, TreeChopping_Loop: 0.13, Punch_Jab: 0.17, Punch_Cross: 0.22,
  Melee_Hook: 0.25, Shield_OneShot: 0.1, OverhandThrow: 0.38, Zombie_Scratch: 0.58 };
const STRIKE_LEAD = 0.07; // s between pressing an instant strike and its animation connecting
// highest playback rate of a manifest run clip (stride-matched below it; above, the feet slide a little): the run 1.3
// (≈ 4 steps / s on the long-stride take), a sprint 1.7
const RUN_RATE_MAX = 1.3, SPRINT_RATE_MAX = 1.7;
const RANGED_LEAD = 0.14; // s from a ranged basic attack (the bolt leaves at once) to the release of its Tripo motion
// R1 (05 §6: an instant melee ability's blow lands hitAt after the press): queue — a basic swing pressed while such an
// ability's clip is before its strike waits for that strike and then plays timed to its own blow (the sim is unchanged);
// stopGuard — a hit-stop never freezes a wind-up that is timed to a strike still to come (a new timed action ends the
// previous blow's hit-stop; a blow's hit-stop is ignored more than 0.04 s before the playing action's own strike)
export const R1_PLAY = { queue: true, stopGuard: true };

const LOWER_ROOTS = ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r', 'root'];

// ------------------------------------------------------------------ loading
function loadGLTF(loader, url) { return new Promise((res, rej) => loader.load(url, res, undefined, rej)); }

function texSet(loader, name, rep = 1) {
  const f = s => { const t = loader.load(TX + name + s); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 8; return t; };
  const map = f('_Diffuse.jpg'); map.colorSpace = THREE.SRGBColorSpace;
  return { map, normalMap: f('_nor_gl.jpg'), arm: f('_arm.jpg') };
}

// Keep only bone rotations (+ pelvis translation) so any clip fits any body proportions.
function cleanClip(clip) {
  const tracks = clip.tracks.filter(t => t.name.endsWith('.quaternion') || t.name === 'pelvis.position');
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}
function splitClip(clip, lowerSet) {
  const lower = [], upper = [];
  for (const t of clip.tracks) { const bone = t.name.slice(0, t.name.lastIndexOf('.')); (lowerSet.has(bone) || lowerSet.has(bone.toLowerCase()) ? lower : upper).push(t); }
  return { full: clip, upper: new THREE.AnimationClip(clip.name + '_U', clip.duration, upper), lower: new THREE.AnimationClip(clip.name + '_L', clip.duration, lower) };
}

export async function loadHeroAssets(onProgress = () => {}) {
  if (ready) return;
  const manager = new THREE.LoadingManager();
  manager.onProgress = (url, loaded, total) => onProgress(loaded / Math.max(1, total));
  const loader = new GLTFLoader(manager);
  const models = ['Male_Ranger', 'Female_Ranger', 'Male_Peasant', 'Female_Peasant', 'Superhero_Male_FullBody', 'Superhero_Female_FullBody', 'Hair_Buzzed', 'Hair_Beard', 'Hair_Long', 'Hair_Buns'];
  const props = ['Sword_Bronze', 'Shield_Wooden', 'Axe_Bronze'];
  const jobs = [
    ...models.map(n => loadGLTF(loader, M + n + '.gltf').then(g => { GL[n] = g; })),
    ...props.map(n => loadGLTF(loader, P + n + '.gltf').then(g => { GL[n] = g; })),
    loadGLTF(loader, M + 'UAL1.glb').then(g => { GL.UAL1 = g; }),
    loadGLTF(loader, M + 'UAL2.glb').then(g => { GL.UAL2 = g; }),
  ];
  await Promise.all(jobs);
  // generated champion models (champions.js): retargeted from the UAL-skinned base body; a failed file falls back
  setRetargetSource(GL.Male_Ranger.scene);
  // lower-body bone set (pelvis and both legs, recursively)
  const lowerSet = new Set();
  GL.Male_Ranger.scene.traverse(o => { if (o.isBone && LOWER_ROOTS.includes(o.name)) o.traverse(c => { if (c.isBone && !c.name.startsWith('spine') ) lowerSet.add(c.name); }); });
  // spine chain must not be classified lower even though it's under pelvis
  GL.Male_Ranger.scene.traverse(o => { if (o.isBone && o.name === 'spine_01') o.traverse(c => lowerSet.delete(c.name)); });
  for (const clip of [...GL.UAL1.animations, ...GL.UAL2.animations]) { const c = cleanClip(clip); CLIPS[clip.name] = splitClip(c, lowerSet); CLIPS[clip.name].clean = c; }
  LOWER = new Set([...lowerSet, ...[...lowerSet].map(n => n.toLowerCase())]);
  // basic-attack animations made with Tripo (attack-anims.js): authored on another skeleton, retargeted per body
  try {
    await loadAttackAnims();
    if (animSource()) TRIPO_ON_UAL = analyse(GL.Male_Ranger.scene, animSource().rest);
    for (const [n, c] of Object.entries(ANIM_CLIPS)) {
      const cc = cleanClip(c); CLIPS[n] = splitClip(cc, lowerSet); CLIPS[n].clean = cc;
      CLIPS[n].src = 'tripo'; CLIPS[n].speed = c.userData.speed; IMPACT[n] = c.userData.impact;
      const rc = cleanClip(RAW_CLIPS[n]); CLIPS['raw:' + n] = splitClip(rc, lowerSet); CLIPS['raw:' + n].clean = rc; CLIPS['raw:' + n].src = 'tripo';
    }
  } catch (e) { console.warn('attack animations failed, using the library clips', e); }
  // remodel clips from the animation manifest (docs/ATTACK_ANIMATIONS.md "Manifest-driven clips"): each set file has
  // its own source skeleton; markers come from the manifest (strike / release -> IMPACT)
  try {
    await loadManifest();
    for (const [n, c] of Object.entries(MANIFEST_CLIPS)) {
      const m = clipMeta(n), source = clipSource(n);
      const cc = cleanClip(c); CLIPS[n] = splitClip(cc, lowerSet); Object.assign(CLIPS[n], { clean: cc, src: 'tripo', speed: m.speed, source, manifestSrc: c });
      if (m.impact != null) IMPACT[n] = m.impact;
      const rc = cleanClip(MANIFEST_RAW[n]); CLIPS['raw:' + n] = splitClip(rc, lowerSet); Object.assign(CLIPS['raw:' + n], { clean: rc, src: 'tripo', source });
    }
  } catch (e) { console.warn('animation manifest failed, using the old clips', e); }
  const tl = new THREE.TextureLoader(manager);
  TEX = { wood: texSet(tl, 'weathered_planks', 0.6), metal: texSet(tl, 'rusty_metal_02', 0.5) };
  prepareHeads();
  ready = true;
}
export const heroesReady = () => ready;
// Re-read the animation manifest (another file, or a manifest object: tests, the viewer) and make its clips playable.
// Champions built afterwards see the new clips and sets; ids that existed before keep their cached retargets.
export async function reloadManifest(url, data) {
  await loadManifest(url, data);
  for (const [n, c] of Object.entries(MANIFEST_CLIPS)) {
    if (CLIPS[n] && (CLIPS[n].manifestSrc === c || (!CLIPS[n].manifestSrc && CLIPS[n].src === 'tripo'))) continue; // registered at load / earlier
    const m = clipMeta(n), source = clipSource(n), cc = cleanClip(c);
    CLIPS[n] = splitClip(cc, LOWER); Object.assign(CLIPS[n], { clean: cc, src: 'tripo', speed: m.speed, source, manifestSrc: c });
    if (m.impact != null) IMPACT[n] = m.impact;
    delete TRIPO_UAL_CLIPS[n];
  }
  return MANIFEST;
}
let TRIPO_ON_UAL = null;          // retarget of the Tripo animation skeleton onto the UAL body (code-built champions)
const TRIPO_UAL_CLIPS = {};       // its clips, retargeted once
const TRIPO_ON = {};              // other animation skeletons (manifest set files) onto the UAL body, by source key
const has = n => !!CLIPS[n];      // for the manifest's resolve helpers: names this module can play
// The basics every champion needs (loadHeroAssets), with two more tries when the line fails: without them each
// champion would be the oldest procedural figure until the page is reloaded. heroesPending: they can still come.
let basics = 'idle';
export const heroesPending = () => !ready && basics === 'loading';
export async function startHeroes(onProgress) {
  basics = 'loading';
  for (let i = 0; ; i++) {
    try { await loadHeroAssets(onProgress); return; }
    catch (e) { if (i >= 2) { basics = 'failed'; throw e; } console.info('champion basics: trying again', String(e?.message || e?.type || e)); await new Promise(r => setTimeout(r, 700 * (i + 1) ** 2)); }
  }
}

// ---- the generated models (modelstore.js). A champion whose model has not arrived yet is a shell (see Character)
const modelFile = k => !!(CHAMPION_MODELS[k] || CREATURE_MODELS[k]);
// every model these fighters ({ cls, spec }) can need in a match: their own, their pet's, a druid's forms (the tree and
// the undead are built in code)
export function championKeysFor(roster) {
  const out = new Set();
  for (const r of roster) {
    if (!r || !specsOf(r.cls).length) continue;
    const spec = validSpec(r.cls, r.spec), K = kit(r.cls, spec);
    out.add(r.cls + ':' + spec);
    if (K.passive?.pet) out.add(K.passive.pet.kind);
    if (K.defaultForm) { out.add('cat'); out.add('bear'); }
  }
  return [...out].filter(modelFile);
}
// Load these models before all others. Resolves (never rejects) when each one is ready to be drawn or given up on;
// onProgress(0..1) by bytes. Works before loadHeroAssets, so the downloads can start with the page.
export async function ensureChampions(keys, onProgress) {
  const L = [...new Set(keys)].filter(modelFile), tell = onProgress && (() => { try { onProgress(progressOf(L)); } catch (e) { console.error(e); } });
  const stop = tell && watch(tell);
  try { await Promise.all(L.map((_, i) => request(L[L.length - 1 - i]))); } finally { if (stop) stop(); } // (the last one asked for goes first)
  if (tell) tell();
  return { ready: L.filter(getModel), failed: L.filter(k => !getModel(k)) };
}
// All models: `first` at once, the others in the background — the pets and forms, the other specs of those classes, the
// rest. In a match the background downloads one at a time and decodes nothing. Resolves when all are there (or given up).
export async function preloadChampions(first = []) {
  const head = first.filter(modelFile), cls = head.map(k => k.split(':')[0]), all = Object.keys(CHAMPION_MODELS);
  const rest = ['gorilla', ...Object.keys(CREATURE_MODELS), ...all.filter(k => cls.includes(k.split(':')[0])), ...all].filter(k => !head.includes(k));
  await Promise.all([ensureChampions(head), ...[...new Set(rest)].map(k => request(k, PRIO.BACK))]);
}
export const loadChampionNow = key => (modelFile(key) ? request(key) : Promise.resolve(null));

// Base-body heads: keep only triangles skinned to the neck/head so the head can sit on any outfit.
const HEADS = {};
function prepareHeads() {
  for (const name of ['Superhero_Male_FullBody', 'Superhero_Female_FullBody']) {
    const out = [];
    GL[name].scene.traverse(o => {
      if (!o.isSkinnedMesh) return;
      if (/Eye/i.test(o.name)) { out.push({ src: o, geo: o.geometry }); return; }
      const bones = o.skeleton.bones;
      const keep = new Set(bones.map((b, i) => (b.name === 'Head' || b.name === 'neck_01') ? i : -1).filter(i => i >= 0));
      const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
      const vOk = new Uint8Array(si.count);
      for (let v = 0; v < si.count; v++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (keep.has(si.getComponent(v, k))) w += sw.getComponent(v, k);
        vOk[v] = w > 0.5 ? 1 : 0;
      }
      const idx = o.geometry.index.array, kept = [];
      for (let t = 0; t < idx.length; t += 3) if (vOk[idx[t]] && vOk[idx[t + 1]] && vOk[idx[t + 2]]) kept.push(idx[t], idx[t + 1], idx[t + 2]);
      const geo = o.geometry.clone(); geo.setIndex(kept);
      out.push({ src: o, geo });
    });
    HEADS[name] = out;
  }
}

// ------------------------------------------------------------------ materials
// Colour-grade an outfit texture toward a class tint while keeping its detail.
function gradeMaterial(mat, tint, amt) {
  const m = mat.clone();
  m.userData.grade = { tint: new THREE.Color(...tint), amt };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTint = { value: m.userData.grade.tint }; sh.uniforms.uAmt = { value: amt };
    sh.fragmentShader = 'uniform vec3 uTint; uniform float uAmt;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 graded = uTint * (0.35 + l * 1.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, graded, uAmt); }`);
  };
  m.customProgramCacheKey = () => 'grade' + tint.join(',') + amt;
  return m;
}

function metalMat(color, rough = 0.35, metal = 1) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, map: TEX.metal.map, normalMap: TEX.metal.normalMap, roughnessMap: TEX.metal.arm, metalnessMap: TEX.metal.arm, envMapIntensity: 1.2 });
}
function woodMat(color = 0x6a4a32) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, map: TEX.wood.map, normalMap: TEX.wood.normalMap, normalScale: new THREE.Vector2(0.6, 0.6) });
}
function glowMat(color, intensity = 3) { return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.2, metalness: 0 }); }
function addGlow(color, opacity = 0.35) { return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }); }

// ------------------------------------------------------------------ weapons (props + crafted)
function propClone(name, gradeTint) {
  const g = GL[name].scene.clone(true);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.material = gradeTint ? gradeMaterial(o.material, gradeTint, 0.55) : o.material.clone(); } });
  return g;
}
export function makeWeapon(kind, look) {
  if (ARMORY_KINDS.has(kind)) return makeClassWeapon(kind, makeMaterials(TEX), look);
  const g = new THREE.Group();
  let tip = new THREE.Object3D();
  switch (kind) {
    case 'sword': { const s = propClone('Sword_Bronze', [0.62, 0.64, 0.68]); s.rotation.set(0, 0, 0); s.position.set(0, -0.12, 0); g.add(s); tip.position.set(0, 0.95, 0); break; }
    case 'shield': { const s = propClone('Shield_Wooden', [0.36, 0.24, 0.18]); g.add(s); break; }
    case 'axe': case 'axeL': { const s = propClone('Axe_Bronze', look.axeTint || null); s.position.set(0, -0.2, 0); g.add(s); tip.position.set(0, 0.6, 0); break; }
    case 'daggerR': case 'daggerL': {
      const shape = new THREE.Shape(); shape.moveTo(-0.022, 0); shape.lineTo(0.022, 0); shape.lineTo(0.016, 0.24); shape.lineTo(0, 0.31); shape.lineTo(-0.016, 0.24); shape.lineTo(-0.022, 0);
      const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.004, bevelSegments: 1 }), new THREE.MeshStandardMaterial({ color: 0xb8bec8, roughness: 0.22, metalness: 1, envMapIntensity: 1.5 }));
      blade.position.set(0, 0.06, -0.003); blade.castShadow = true; g.add(blade);
      const edge = new THREE.Mesh(blade.geometry, addGlow(0x6aff4a, 0.25)); edge.position.copy(blade.position); edge.scale.set(1.15, 1.02, 1.6); g.add(edge);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.028), metalMat(0x2a2a30, 0.4)); guard.position.y = 0.055; g.add(guard);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.11, 8), new THREE.MeshStandardMaterial({ color: 0x1e1612, roughness: 0.9 })); grip.position.y = 0; g.add(grip);
      const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), metalMat(0x2a2a30, 0.4)); pommel.position.y = -0.06; g.add(pommel);
      tip.position.set(0, 0.37, 0); break; }
    case 'staff': {
      const pts = []; for (let i = 0; i <= 10; i++) { const u = i / 10; pts.push(new THREE.Vector3(Math.sin(u * 7) * 0.018, -0.55 + u * 1.75, Math.cos(u * 5) * 0.015)); }
      const shaft = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.024, 7), woodMat(0x5a4030)); shaft.castShadow = true; g.add(shaft);
      // twisted wooden claws cradling the crystal
      for (let k = 0; k < 3; k++) {
        const a = k / 3 * Math.PI * 2, cp = [];
        for (let i = 0; i <= 6; i++) { const u = i / 6; cp.push(new THREE.Vector3(Math.sin(a) * (0.03 + Math.sin(u * Math.PI) * 0.09), 1.12 + u * 0.3, Math.cos(a) * (0.03 + Math.sin(u * Math.PI) * 0.09))); }
        g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cp), 12, 0.012, 5), woodMat(0x4a3424)));
      }
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), new THREE.MeshPhysicalMaterial({ color: look.glow, emissive: look.glow, emissiveIntensity: 2.2, roughness: 0.05, metalness: 0, clearcoat: 1 }));
      crystal.scale.set(0.8, 1.6, 0.8); crystal.position.y = 1.27; g.add(crystal);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), addGlow(look.glow, 0.18)); halo.position.y = 1.27; g.add(halo);
      g.userData.pulse = halo; g.userData.crystal = crystal;
      tip.position.set(0, 1.27, 0); break; }
    case 'mace': {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.62, 10), woodMat(0x3a2a20)); shaft.position.y = 0.16; g.add(shaft);
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.16, 10), new THREE.MeshStandardMaterial({ color: 0x2a1e18, roughness: 0.95 })); wrap.position.y = -0.04; g.add(wrap);
      const gold = metalMat(0xd4a752, 0.3);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), gold); head.position.y = 0.52; head.castShadow = true; g.add(head);
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; const fl = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.13, 0.07), gold); fl.position.set(Math.sin(a) * 0.065, 0.52, Math.cos(a) * 0.065); fl.rotation.y = a; g.add(fl); }
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), glowMat(look.glow, 3)); core.position.y = 0.6; g.add(core);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), addGlow(look.glow, 0.16)); halo.position.y = 0.55; g.add(halo);
      g.userData.pulse = halo;
      tip.position.set(0, 0.56, 0); break; }
    case 'fireOrb': {
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), glowMat(0xff8a2a, 4)); g.add(core);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), addGlow(0xff6a1a, 0.4)); g.add(halo);
      g.userData.pulse = halo; g.userData.fire = true; break; }
  }
  g.add(tip); g.userData.tip = tip;
  return g;
}

// How each weapon is held, in WORLD terms at the idle pose of a champion facing +Z:
//   dir  = where the weapon's +Y (blade / shaft) points,  side = where its +X points,
//   palm = offset from the bone toward the fingers (m),   up/fwd = extra world offsets.
export const ARMORY_KINDS = new Set(['orcaxe', 'longbow', 'frostwand', 'firewand', 'tome', 'stormmace', 'relic', 'sunhammer', 'holysword', 'towershield', 'cleaver', 'orcshield', 'flamestaff', 'runesword', 'kiteshield', 'warAxe', 'warAxeL', 'greatAxe', 'greatsword', 'stormaxeL', 'bow', 'crossbow', 'bonestaff', 'druidstaff', 'fang', 'fangL', 'archstaff', 'sunmace', 'stormaxe', 'runeswordL']);
const GRIP = {
  sword: { bone: 'hand_r', dir: [0, 0.55, 1], side: [-1, 0, 0], palm: 0.085 },
  axe: { bone: 'hand_r', dir: [0, 0.35, 1], side: [-1, 0, 0], palm: 0.085 },
  axeL: { bone: 'hand_l', dir: [0, 0.35, 1], side: [1, 0, 0], palm: 0.085 },
  mace: { bone: 'hand_r', dir: [0, 0.8, 0.6], side: [-1, 0, 0], palm: 0.085 },
  staff: { bone: 'hand_r', dir: [0, 1, 0.12], side: [-1, 0, 0], palm: 0.085 },
  daggerR: { bone: 'hand_r', dir: [0.15, -0.15, 1], side: [-1, 0, 0], palm: 0.08 },
  daggerL: { bone: 'hand_l', dir: [-0.15, -0.15, 1], side: [-1, 0, 0], palm: 0.08 },
  shield: { bone: 'lowerarm_l', dir: [0, 1, 0], side: [0, 0, -1], palm: 0.14, out: [0.14, 0, 0.05] },
  fireOrb: { bone: 'hand_l', dir: [0, 1, 0], side: [1, 0, 0], palm: 0.06, up: 0.05 },
};
Object.assign(GRIP, { runesword: GRIP.sword, kiteshield: GRIP.shield, holysword: GRIP.sword, towershield: GRIP.shield, cleaver: GRIP.sword, orcshield: GRIP.shield, flamestaff: GRIP.staff,
  sunhammer: { bone: 'hand_r', dir: [0, 0.92, 0.3], side: [-1, 0, 0.35], palm: 0.085 }, fang: GRIP.daggerR, fangL: GRIP.daggerL, archstaff: GRIP.staff, sunmace: GRIP.mace, 
  // axes held upright-forward with the cutting edge facing the enemy
  warAxe: { bone: 'hand_r', dir: [0, 0.75, 0.65], side: [0, -0.3, 1], palm: 0.085 }, warAxeL: { bone: 'hand_l', dir: [0, 0.75, 0.65], side: [0, -0.3, 1], palm: 0.085 },
  stormaxe: { bone: 'hand_r', dir: [0, 0.75, 0.65], side: [0, -0.3, 1], palm: 0.085 },
  // two-handed executioner axe: haft up through the fist, blade turned outward so its crescent reads
  greatAxe: { bone: 'hand_r', dir: [0, 0.92, 0.3], side: [-1, 0, 0.35], palm: 0.085 },
  greatsword: { bone: 'hand_r', dir: [0, 0.92, 0.3], side: [-1, 0, 0.35], palm: 0.085 },
  stormaxeL: { bone: 'hand_l', dir: [0, 0.75, 0.65], side: [0, -0.3, 1], palm: 0.085 },
  frostwand: { bone: 'hand_r', dir: [0, 0.6, 0.8], side: [-1, 0, 0], palm: 0.075 }, firewand: { bone: 'hand_r', dir: [0, 0.6, 0.8], side: [-1, 0, 0], palm: 0.075 },
  tome: { bone: 'hand_l', dir: [0, 1, 0.1], side: [1, 0, 0.25], palm: 0.06 }, relic: { bone: 'hand_l', dir: [0, 1, 0.2], side: [1, 0, 0], palm: 0.07 },
  stormmace: { bone: 'hand_r', dir: [0, 0.8, 0.6], side: [-1, 0, 0], palm: 0.085 },
  bow: { bone: 'hand_l', dir: [0, 1, 0.08], side: [0, 0, 1], palm: 0.07 }, longbow: { bone: 'hand_l', dir: [0, 1, 0.08], side: [0, 0, 1], palm: 0.07 }, orcaxe: { bone: 'hand_r', dir: [0, 0.75, 0.65], side: [0, -0.3, 1], palm: 0.085 }, crossbow: { bone: 'hand_r', dir: [0, 0.05, 1], side: [-1, 0, 0], palm: 0.07 },
  bonestaff: { bone: 'hand_r', dir: [0, 1, 0.12], side: [-1, 0, 0], palm: 0.085 }, druidstaff: { bone: 'hand_r', dir: [0, 1, 0.12], side: [-1, 0, 0], palm: 0.085 },
  runeswordL: { bone: 'hand_l', dir: [0, 0.55, 1], side: [1, 0, 0], palm: 0.085 } });
export const GRIPS = GRIP; // exposed for tuning
export let TROLL_KNEE = -0.22; // knee crouch for jungle trolls (bone-local X in the base skeleton's axes)
export const setTrollKnee = v => { TROLL_KNEE = v; };
// generated champions (champions.js) have their own sculpted forearms and gauntlets: shields are fitted to
// the measured arm instead of a fixed grip (fitShield)
const SHIELDS = new Set(['shield', 'orcshield', 'kiteshield', 'towershield']);
const GRIP_GEN = {};
// code-built two-handed weapons (armory.js: origin = the right fist, +Y = the haft toward the head): the centre of the
// left fist on the haft, m along +Y. An empty `grip2` there is the two-hand IK's target (only with HAND_LAYER.ikCodeBuilt)
const GRIP2 = { greatAxe: -0.25, sunhammer: -0.2, greatsword: -0.2, bonestaff: -0.35, druidstaff: -0.35 };

// ------------------------------------------------------------------ assembled champions: hand poses (docs/remodel/03 §5)
// An assembled champion (tools/assemble-champion.mjs) has its items merged into its skin on socket joints, so the
// fingers are posed around them by a layer after the mixer. Flexion in degrees (positive = toward the palm) of the
// 01 / 02 / 03 joints of index, middle, ring, pinky; spread turns the 01 joints about the palm normal (positive = away
// from the middle finger); thumb = [opposition of thumb_01 toward the palm about the hand's long axis, 02, 03].
export const HAND_POSES = {
  fist_1h: { f: [[70, 95, 55], [75, 95, 55], [80, 95, 55], [85, 95, 55]], spread: -4, thumb: [45, 25, 35] },
  trigger: { f: [[10, 20, 10], [75, 95, 55], [80, 95, 55], [85, 95, 55]], spread: -4, thumb: [45, 25, 35] }, // gun hand: index along the trigger guard
  fist_2h: { f: [[62, 85, 50], [66, 88, 50], [70, 88, 50], [75, 88, 50]], spread: -4, thumb: [40, 25, 30] },
  wand_pinch: { f: [[25, 30, 15], [55, 70, 40], [75, 90, 50], [85, 90, 50]], spread: 0, thumb: [50, 20, 25] },
  bow_grip: { f: [[55, 78, 45], [60, 82, 45], [65, 82, 45], [70, 82, 45]], spread: -2, thumb: [35, 30, 30] },
  bow_draw: { f: [[20, 80, 40], [20, 80, 40], [20, 80, 40], [80, 90, 60]], spread: 0, thumb: [30, 40, 40] },
  tome: { f: [[10, 15, 10], [10, 15, 10], [12, 15, 10], [15, 18, 10]], spread: 3, thumb: [10, 40, 20] },
  orb_cup: { f: [[30, 35, 25], [30, 35, 25], [32, 35, 25], [35, 38, 25]], spread: 8, thumb: [20, 15, 15] },
  spell_open: { f: [[8, 10, 5], [8, 10, 5], [10, 10, 5], [12, 12, 5]], spread: 15, thumb: [0, 5, 5] },
  claw: { f: [[-10, 60, 70], [-10, 60, 70], [-10, 60, 70], [-10, 60, 70]], spread: 15, thumb: [10, 40, 50] },
  fist_unarmed: { f: [[90, 100, 70], [90, 100, 70], [92, 100, 70], [95, 100, 70]], spread: -4, thumb: [60, 40, 40] },
  relaxed: { f: [[15, 22, 12], [18, 25, 12], [22, 28, 14], [26, 30, 16]], spread: 2, thumb: [15, 15, 10] },
};
// tuning: blend time (s) when a hand's pose changes, wrist-lock strength with a shield (03 §4.2), how much of the
// curl the model already has at rest is taken off the table's angles (1 = the table's angles are from a straight finger),
// and how far a shield is rolled on the forearm so its top stays up and its tip points down (0 = rigid on the socket).
// Two-hand IK (03 §6): reach limit (share of the arm's length), weight blend time (s), and whether code-built weapons
// (an empty `grip2` from GRIP2) get it too — off: the live game keeps today's look until assembled two-handers ship.
export const HAND_LAYER = { blend: 0.08, wristLock: 0.8, restComp: 1, shieldUpright: 1, ikReach: 0.98, ikBlend: 0.12, ikCodeBuilt: false };
// shields turned about the forearm toward the champion's front, at most this many ° (per 'cls:spec'): the orc's round
// shield is fitted on the forearm's outer side, so the sns takes (left forearm down-forward along the body) showed its
// edge to the front (grip verify 2026-11-29). Upright poses only (faceShield).
export const SHIELD_FACE = { 'warrior:protection': 75 };
const FINGERS = ['index', 'middle', 'ring', 'pinky'], SPREAD_K = [1, 0, -0.5, -1]; // spread share, + = toward the thumb side
const DEG = Math.PI / 180;
// the hand pose an item asks for (an item entry of the GLB may name its own)
function itemPose(id, it) {
  if (it && HAND_POSES[it.pose]) return it.pose;
  const n = String(it?.name || id).toLowerCase(); // the item's own name: a look id can be an old stand-in (the priests' sunmace is a staff)
  if (/wand/.test(n)) return 'wand_pinch';
  if (/blunderbuss|rifle|musket|gun/.test(n)) return 'trigger';
  if (/crossbow/.test(n)) return 'fist_1h';
  if (/bow/.test(n)) return 'bow_grip';
  if (/tome|book/.test(n)) return 'tome';
  if (/relic|orb/.test(n)) return 'orb_cup';
  if (/staff|great|hammer|headsman|2h/.test(n)) return 'fist_2h';
  return 'fist_1h'; // swords, axes, maces, scepters, daggers, shield handles
}
// the socket a look weapon sits on (03 §3.1)
const socketOf = w => (SHIELDS.has(w) ? 'shield_l' : /_l$/.test(GRIP[w]?.bone || '') ? 'grip_l' : 'grip_r');

// Rest-pose rig of one hand for the finger layer. nodes: lower-case name -> node, world matrices at rest (bind pose).
// Per finger / thumb joint: its rest local rotation and, in its own local frame, the flex axis (boneDir × N: a positive
// angle curls toward the palm), the spread axis (01 joints) and the thumb's opposition axis (thumb_01).
// Palm normal N = ±normalize((middle_01 − hand) × (index_01 − pinky_01)), − for the right hand, + for the left
// (fingers × thumb side is the back of a right hand and the palm of a left one). Checked on every champion GLB:
// N ≈ −Y in the palms-down T-pose, the thumb lies on the +N side, and a 90° flex moves middle_03 onto the palm side.
function restHand(nodes, s) {
  const V = THREE.Vector3, at = o => new V().setFromMatrixPosition(o.matrixWorld);
  const hand = nodes['hand_' + s], m1 = nodes['middle_01_' + s] || nodes['ring_01_' + s], i1 = nodes['index_01_' + s], p1 = nodes['pinky_01_' + s] || nodes['ring_01_' + s];
  if (!hand || !m1 || !i1 || !p1 || i1 === p1) return null;
  const H = at(hand), L = at(m1).sub(H);
  if (L.lengthSq() < 1e-12) return null; L.normalize();                     // wrist -> knuckles
  const W = at(i1).sub(at(p1)); W.addScaledVector(L, -W.dot(L));
  if (W.lengthSq() < 1e-12) return null; W.normalize();                     // thumb side
  const N = new V().crossVectors(L, W).normalize().multiplyScalar(s === 'r' ? -1 : 1);
  const oppAxis = new V().crossVectors(W, N).normalize();                   // turns the thumb (on +W) toward the palm (+N)
  const wq = new THREE.Quaternion(), tv = new V(), ts = new V();
  const toLocal = (o, v) => { o.matrixWorld.decompose(tv, wq, ts); return v.clone().applyQuaternion(wq.invert()).normalize(); };
  const joints = [];
  for (let d = 0; d < 5; d++) {
    const name = d < 4 ? FINGERS[d] : 'thumb';
    for (let j = 1; j <= 3; j++) {
      const node = nodes[`${name}_0${j}_${s}`]; if (!node) continue;
      const P = at(node), next = nodes[`${name}_0${j + 1}_${s}`];
      const prev = j > 1 ? nodes[`${name}_0${j - 1}_${s}`] : (nodes[`${name}_metacarpal_${s}`] || hand);
      // bone direction: toward the next joint; the last joint continues the segment that leads to it
      const dir = next ? at(next).sub(P) : prev ? P.clone().sub(at(prev)) : L.clone();
      if (dir.lengthSq() < 1e-12) dir.copy(L); dir.normalize();
      const flex = new V().crossVectors(dir, N); if (flex.lengthSq() < 0.04) flex.crossVectors(L, N); flex.normalize();
      // curl the model already has at this joint (Tripo hands are often modelled half closed), from the segment before it
      let restFlex = 0;
      if (next && prev && (d < 4 || j > 1)) {
        const a = P.clone().sub(at(prev)), b = dir.clone();
        a.addScaledVector(flex, -a.dot(flex)); b.addScaledVector(flex, -b.dot(flex));
        if (a.lengthSq() > 1e-12 && b.lengthSq() > 1e-12) { a.normalize(); b.normalize(); restFlex = THREE.MathUtils.clamp(Math.atan2(new V().crossVectors(a, b).dot(flex), a.dot(b)), -0.5, 0.8); }
      }
      const spread = d < 4 && j === 1 ? new V().crossVectors(dir, W) : null; // a positive angle swings the finger toward the thumb side
      joints.push({ node, d, j, rest: node.quaternion.clone(), restFlex, flex: toLocal(node, flex),
        spread: spread && spread.lengthSq() > 0.04 ? toLocal(node, spread) : null,
        opp: d === 4 && j === 1 ? toLocal(node, oppAxis) : null });
    }
  }
  return joints.length ? { joints } : null;
}
// flexion / spread / opposition (radians) of one rest joint in a pose
function poseAngles(p, J, out) {
  const comp = HAND_LAYER.restComp;
  if (J.d < 4) { out[0] = p.f[J.d][J.j - 1] * DEG - J.restFlex * comp; out[1] = J.j === 1 ? p.spread * SPREAD_K[J.d] * DEG : 0; out[2] = 0; }
  else { out[0] = J.j === 1 ? 0 : p.thumb[J.j - 1] * DEG - J.restFlex * comp; out[1] = 0; out[2] = J.j === 1 ? p.thumb[0] * DEG : 0; }
  return out;
}
const _hq = new THREE.Quaternion(), _hr = new THREE.Quaternion(), _ha = [0, 0, 0];
const _g2q = new THREE.Quaternion(), _g2v = new THREE.Vector3(); // (placeGrip2)
const _gwP = new THREE.Quaternion(), _gwR = new THREE.Quaternion(), _gwT = new THREE.Quaternion(), _gwS = new THREE.Quaternion(), _gwW = new THREE.Quaternion(), _gwA = new THREE.Vector3(); // (turnGrips)
const _sq = new THREE.Quaternion(), _sx = new THREE.Vector3(), _sy = new THREE.Vector3(), _sz = new THREE.Vector3(), _su = new THREE.Vector3(), _Z = new THREE.Vector3(0, 0, 1), _Yax = new THREE.Vector3(0, 1, 0);
const _fq = new THREE.Quaternion(), _fa = new THREE.Vector3(), _ff = new THREE.Vector3(), _ft = new THREE.Vector3(), _fc = new THREE.Vector3(), _fp = new THREE.Vector3(); // (faceShield)
// the manifest grip modes as turns of a weapon socket (grip_r / grip_l: +X the knuckles, +Y the haft toward the thumb,
// +Z the palm axis): [z, y, x] °, turned about Z, then Y, then X; a value may also be such an array itself. 'rev' turns
// the weapon over (it leaves the fist on the little-finger side), 'flip' turns it about the haft (only the edge turns
// round), 'revflip' both (π about X: the head the other way, the edge as fitted), 'pinch' a wand along the index finger
// (the Tripo wands are fitted like a hammer handle, 81–89° off — Phase 4 QA). Cached per value.
const GRIP_DEG = { fist: [0, 0, 0], rev: [180, 0, 0], flip: [0, 180, 0], revflip: [180, 180, 0], pinch: [-90, 0, 0] }, _gripQ = new Map(), _Xax = new THREE.Vector3(1, 0, 0);
function gripQuat(m) {
  const key = Array.isArray(m) ? m.join(',') : String(m);
  let q = _gripQ.get(key);
  if (!q) {
    const d = (Array.isArray(m) ? m : GRIP_DEG[m] || GRIP_DEG.fist).map(x => THREE.MathUtils.degToRad(+x || 0)), t = new THREE.Quaternion();
    q = new THREE.Quaternion().setFromAxisAngle(_Z, d[0] || 0).multiply(t.setFromAxisAngle(_Yax, d[1] || 0)).multiply(t.setFromAxisAngle(_Xax, d[2] || 0));
    _gripQ.set(key, q);
  }
  return q;
}
const _fwT = new THREE.Quaternion(), _fwB = new THREE.Quaternion(), _fwQ = new THREE.Quaternion(); // (fistWeapons in update)
// two-hand IK scratch (no allocation per frame)
const _iA = new THREE.Vector3(), _iB = new THREE.Vector3(), _iC = new THREE.Vector3(), _iT = new THREE.Vector3(), _iD = new THREE.Vector3(), _iP = new THREE.Vector3();
const _iE = new THREE.Vector3(), _iW = new THREE.Vector3(), _iV = new THREE.Vector3(), _iV2 = new THREE.Vector3(), _iS = new THREE.Vector3(), _iS2 = new THREE.Vector3();
const _iQt = new THREE.Quaternion(), _iQh = new THREE.Quaternion(), _iQ1 = new THREE.Quaternion(), _iQ2 = new THREE.Quaternion();
const _iQu = new THREE.Quaternion(), _iQp = new THREE.Quaternion(), _iQl = new THREE.Quaternion(), _iQl2 = new THREE.Quaternion(), _iQh2 = new THREE.Quaternion();
// one hand of the finger layer
const handState = (side, rig) => { const n = rig.joints.length; return { side, joints: rig.joints, pose: null, w: 0, t: 1, tracked: false, from: new Float32Array(n * 3), cur: new Float32Array(n * 3) }; };
// the two-hand IK weight a clip asks for at time t (s into the trimmed clip): manifest ikL (0 without it; 1 when only
// markers are given), 0 from an ikL_off marker to an ikL_on marker (05 §2.5)
function ikOf(id, t) {
  const m = id ? clipMeta(id) : null; if (!m) return 0;
  const off = m.markers.ikL_off, on = m.markers.ikL_on, w = m.ikL ?? (off != null || on != null ? 1 : 0);
  if (off == null && on == null) return w;
  if (off != null && on != null) return (off < on ? t >= off && t < on : t < on || t >= off) ? 0 : w;
  return (off != null ? t >= off : t < on) ? 0 : w;
}
// a manifest clip on the 'additive' layer (05 §2.6): made additive against its own first frame once it is retargeted
// (retargetClip needs absolute rotations); the upper / lower parts share the full clip's tracks
function additive(name, set) {
  if (!set || clipMeta(name)?.layer !== 'additive') return set;
  THREE.AnimationUtils.makeClipAdditive(set.full);
  set.upper.blendMode = set.lower.blendMode = THREE.AdditiveAnimationBlendMode;
  return set;
}

// Strap a shield along the OUTER side of the left forearm, held by the fist behind it: measure the skinned
// forearm + hand + fingers in the rest pose, then place the shield's back just outside that surface.
function fitShield(ch, wp) {
  const B = ch.bones, el = B.lowerarm_l, wr = B.hand_l; if (!el || !wr) return null;
  const E = el.getWorldPosition(new THREE.Vector3()), W = wr.getWorldPosition(new THREE.Vector3());
  const a = W.clone().sub(E), len = a.length(); a.normalize();
  const C = (B.spine_03 || B.spine_02 || B.pelvis).getWorldPosition(new THREE.Vector3());
  const n = E.clone().lerp(W, 0.5).sub(C); n.addScaledVector(a, -n.dot(a)).normalize(); // away from the body
  let t = 0.04;
  const ARM = /^(lowerarm|hand|index|middle|ring|pinky|thumb)(_twist_\d+)?(_\d+|_metacarpal)?_l$/i;
  ch.body.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const set = new Set(o.skeleton.bones.map((b, i) => ARM.test(b.name) ? i : -1).filter(i => i >= 0)); if (!set.size) return;
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, p = new THREE.Vector3();
    for (let v = 0; v < si.count; v++) {
      let w = 0; for (let k = 0; k < 4; k++) if (set.has(si.getComponent(v, k))) w += sw.getComponent(v, k);
      if (w < 0.5) continue;
      o.getVertexPosition(v, p); p.applyMatrix4(o.matrixWorld).sub(E);
      const ax = p.dot(a); if (ax < -0.1 * len || ax > 1.6 * len) continue;
      t = Math.max(t, p.addScaledVector(a, -ax).dot(n));
    }
  });
  const box = new THREE.Box3().setFromObject(wp), back = Math.max(0.01, -box.min.z); // shield face is local +Z
  const centre = E.clone().addScaledVector(a, len * 0.82).addScaledVector(n, t + back + 0.012);
  const y = a.clone(), z = n.clone(), x = new THREE.Vector3().crossVectors(y, z).normalize();
  y.crossVectors(z, x).normalize();
  const worldQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  wp.quaternion.copy(el.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(worldQ));
  wp.position.copy(el.worldToLocal(centre));
  const s = el.getWorldScale(new THREE.Vector3()); wp.scale.set(1 / s.x, 1 / s.y, 1 / s.z);
  return el;
}

const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
function solveGrip(wp, bone, gp, bones) {
  const y = _v.set(...gp.dir).normalize();
  const x = _v2.set(...gp.side); x.addScaledVector(y, -x.dot(y)).normalize();
  const z = _v3.crossVectors(x, y).normalize();
  const worldQ = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(x, y, z));
  const boneQ = bone.getWorldQuaternion(_q);
  wp.quaternion.copy(boneQ.clone().invert().multiply(worldQ));
  // position: from the bone toward the fingers (palm), plus optional world offsets
  const bp = bone.getWorldPosition(new THREE.Vector3());
  const child = bone.name.startsWith('hand') ? (bones['middle_01_' + bone.name.slice(-1)] || bone.children[0]) : (bones['hand_' + bone.name.slice(-1)] || bone.children[0]);
  const target = bp.clone();
  if (child) { const cp = child.getWorldPosition(new THREE.Vector3()); target.addScaledVector(cp.sub(bp).normalize(), gp.palm); }
  if (gp.up) target.y += gp.up;
  if (gp.out) target.add(new THREE.Vector3(...gp.out));
  const local = bone.worldToLocal(target.clone());
  wp.position.copy(local);
  // cancel any bone scale (skeletons exported from engines often carry 0.01 / 100 factors)
  const s = bone.getWorldScale(new THREE.Vector3());
  wp.scale.set(1 / s.x, 1 / s.y, 1 / s.z);
}

// ------------------------------------------------------------------ grounding (05 §10 QA fixes)
// The lowest point of a champion over a clip, measured on its own skinned mesh: feet (foot / ball / toe joints) and the
// rest of the body (no items: their vertices sit on socket joints). Vertex picks are cached per geometry, the body
// thinned to ~3000 vertices; clones share the geometry.
const FOOT_RE = /^(foot|ball|toe)/i, BODY_RE = /^(pelvis|spine|neck|head|clavicle|upperarm|lowerarm|hand|thigh|calf|index|middle|ring|pinky|thumb)/i;
const GVERTS = new WeakMap(), GCURVES = {}; // geometry → { feet, body }; code-built bodies' clip lifts by look
function groundVerts(mesh) {
  let s = GVERTS.get(mesh.geometry); if (s) return s;
  const kind = mesh.skeleton.bones.map(b => (FOOT_RE.test(b.name) ? 1 : BODY_RE.test(b.name) ? 2 : 0));
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight, feet = [], body = [];
  const n = si ? si.count : 0, step = Math.max(1, Math.floor(n / 3000));
  for (let v = 0; v < n; v++) {
    let best = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bw) { bw = w; best = si.getComponent(v, k); } }
    const k = kind[best]; if (k === 1) feet.push(v); else if (k === 2 && v % step === 0) body.push(v);
  }
  s = { feet: Int32Array.from(feet), body: Int32Array.from(body) }; GVERTS.set(mesh.geometry, s);
  return s;
}
const _gp = new THREE.Vector3();

// ------------------------------------------------------------------ champion
// A character whose model is still on its way is a shell: the same object with the same root, answering every call, but
// without a body (nothing is drawn; world.js shows motes in the class colour). When the model arrives, world.js has it
// filled in place (fill, then reveal), so whoever holds the character or its root has nothing to swap. The old
// code-built body appears only when the model was given up on, and is replaced too if the model turns up after all.
const WAITING = new Set(); // shells, and code-built bodies whose model may still come
export const waitingChars = () => WAITING;
export const forgetChar = c => { WAITING.delete(c); }; // it left the scene
const CARRY = new Set(['form', 'stopT', 'wantYaw', 'lastAb', 'lastBlow', 'pendingHit', 'lastSide', 'onShow']); // what a new body takes over
export class Character {
  constructor(cls, spec) {
    const lookKey = spec && LOOKS[cls + ':' + spec] ? cls + ':' + spec : cls;
    const look = LOOKS[lookKey] || LOOKS.warrior;
    this.cls = cls; this.spec = spec; this.lookKey = lookKey; this.look = look;
    this.act = null; this.opacity = 1; this.time = Math.random() * 10; this.side = 0;
    this.root = new THREE.Group();
    // a generated model for this spec (champions.js) replaces body, race and code armor
    let ck = null; try { ck = CHAMPION_MODELS[cls] ? cls : cls + ':' + validSpec(cls, spec); } catch (e) { ck = null; } // pets (gorilla) are keyed by kind
    this.race = look.race || RACE_OF[cls] || 'human'; this.raceDef = RACES[this.race] || RACES.human;
    this.modelKey = ck; this.built = 0; this.shown = true; // built: how many bodies it has had (fx/trails.js binds again)
    this.hold = new THREE.Object3D(); this.hold.position.y = 1.4; this.root.add(this.hold); // a shell's hand and weapon tip
    this.blank();
    this.base = new Set(Object.keys(this)).add('base');
    const state = ready ? championState(ck) : 'pending';
    if (state === 'ready' || this.codeBody(state)) { this.build(); if (state === 'failed') WAITING.add(this); }
    else { WAITING.add(this); this.showRoot(); }
  }
  // no body yet: what the callers may read
  blank() {
    this.waiting = true;
    this.materials = []; this.bones = {}; this.weapons = {}; this.actions = {}; this.sides = {}; this.lw = new Map();
    this.loco = { name: null, prev: null, fade: 1 }; this.cur = this.act = null; this.deadT = 0;
    this.focus = this.tipR = this.tipL = this.hold;
  }
  // may this one be built in code? (the lost gorilla is a jungle cat instead: minions.js)
  codeBody(state) { return state === 'none' || (state === 'failed' && this.modelKey !== 'gorilla'); }
  // the body, from the model if it is there, else from the CC0 parts. The root must stand at the origin, unturned.
  build(champ = this.modelKey && championModel(this.modelKey)) {
    const { cls, spec, look } = this;
    // stance set (manifest `sets`) and whether it is on (its idle + an attack have shipped): a set's clips play only then
    this.set = setOf(cls, spec); this.liveSet = this.set && setIsOn(this.set) ? this.set : null;
    this.on = id => clipOn(id, this.liveSet);
    this.idle = idleFor(cls, spec, { has, on: this.on }) || look.idle; // the stance set's idle (animation manifest), else the look's
    this.materials = []; this.waiting = false;
    let body;
    if (champ) body = this.buildGenerated(champ, look);
    else {
    body = SkeletonUtils.clone(GL[look.outfit].scene);
    body.scale.setScalar(look.scale);
    this.body = body; this.root.add(body);
    this.bones = {};
    body.traverse(o => { if (o.isBone) this.bones[o.name] = o; });
    const skinMats = new Map();
    const skin = m => { if (!skinMats.has(m)) { const c = m.clone(); c.color.setRGB(...look.skinTint); skinMats.set(m, c); this.skinMat = this.skinMat || c; } return skinMats.get(m); };
    const gradedMats = new Map(); // one graded copy per source material, so the pieces can merge into one draw
    const graded = m => { if (!gradedMats.has(m)) gradedMats.set(m, gradeMaterial(m, look.tint, look.tintAmt)); return gradedMats.get(m); };
    // outfit meshes: grade cloth, keep skin, hide parts
    body.traverse(o => {
      if (!o.isSkinnedMesh) return;
      o.frustumCulled = false; o.castShadow = true; o.receiveShadow = true;
      if (look.hide.some(h => o.name.includes(h))) { o.visible = false; return; }
      const isSkin = /Regular|Superhero/i.test(o.material.name);
      if (/Hair|Eye/i.test(o.material.name)) { o.material = o.material.clone(); if (look.hairTint && /Hair/i.test(o.material.name)) o.material.color.setRGB(...look.hairTint); return; }
      o.material = isSkin ? skin(o.material) : graded(o.material);
    });
    // transplant head (+ eyes) and hair onto the outfit skeleton
    const holder = body.children.find(c => c.isSkinnedMesh)?.parent || body;
    const attach = (srcMesh, geo, mat) => {
      const m = new THREE.SkinnedMesh(geo, mat);
      m.name = srcMesh.name; m.frustumCulled = false; m.castShadow = true;
      m.position.copy(srcMesh.position); m.quaternion.copy(srcMesh.quaternion); m.scale.copy(srcMesh.scale);
      holder.add(m);
      const bones = srcMesh.skeleton.bones.map(b => this.bones[b.name]);
      m.bind(new THREE.Skeleton(bones, srcMesh.skeleton.boneInverses), srcMesh.bindMatrix);
      return m;
    };
    if (look.head) for (const h of HEADS[look.head]) attach(h.src, h.geo, /Eye/i.test(h.src.name) ? h.src.material : skin(h.src.material));
    // extra clothing pieces borrowed from other outfits (e.g. trousers + boots on a bare body)
    for (const part of look.parts || []) GL[part.src].scene.traverse(o => {
      if (o.isSkinnedMesh && part.only.some(n => o.name.includes(n))) attach(o, o.geometry, graded(o.material));
    });
    for (const hn of look.hair) GL[hn].scene.traverse(o => { if (o.isSkinnedMesh) { const mat = o.material.clone(); if (look.hairTint) mat.color.setRGB(...look.hairTint); attach(o, o.geometry, mat); } });
    // RACE: bake the race's proportions and face into this champion's bind pose (see races.js)
    const { lift } = applyRace(this, this.race, look.outfit);
    if (lift) body.position.y -= lift * look.scale;
    }
    // weapons: grips are solved from the hand's pose in the idle clip, so a weapon points
    // the intended world direction at rest and then simply follows the hand bone.
    this.weapons = {};
    // an assembled champion already carries (some of) its items in its skin: those get no code-built weapon
    const merged = this.assembled ? this.mergedItems(look) : {};
    // and its items are its weapons: a look weapon without an item in the skin is not built in code (it would be a second
    // weapon), and a hand item no look weapon names joins under its own name (the Sharpshooter's blunderbuss: the look
    // still says longbow for the live model)
    const wlook = this.assembled ? { ...look, weapons: this.itemWeapons(look, merged) } : look;
    this.offHand = wlook.weapons.some(w => /shield|tome|relic|fireOrb/i.test(w) || /tome|relic|orb/i.test(merged[w]?.name || '')); // the left hand holds something that stays in guard
    this.mixer0 = new THREE.AnimationMixer(body);
    const rest = this.mixer0.clipAction(this.clip(look.idle).full); rest.play(); this.mixer0.update(0.01);
    this.root.updateMatrixWorld(true);
    for (const w of wlook.weapons) {
      if (merged[w]) { this.weapons[w] = this.itemMarker(w, merged[w]); continue; }
      const wp = makeWeapon(w, look), gp = (this.generated && GRIP_GEN[w]) || GRIP[w];
      if (GRIP2[w] !== undefined) { const g2 = new THREE.Object3D(); g2.name = 'grip2'; g2.position.y = GRIP2[w]; wp.add(g2); wp.userData.grip2 = g2; } // two-hand IK target
      let bone = (this.generated && SHIELDS.has(w)) ? fitShield(this, wp) : null;
      if (!bone) { bone = this.bones[gp.bone] || this.bones.hand_r; solveGrip(wp, bone, gp, this.bones); }
      if (look.weaponScale) wp.scale.multiplyScalar(look.weaponScale);
      // static weapon parts fold into the champion mesh (consolidate.js); pulsing / spinning parts stay separate
      const U = wp.userData; if (U.fire) U.noMerge = true; else for (const p of [U.pulse, U.crystal, U.spin, U.drop]) if (p) p.userData.noMerge = true;
      bone.add(wp);
      this.weapons[w] = wp;
    }
    this.fistGrips(wlook);
    if (this.assembled) this.setupHands(wlook, merged);
    if (this.assembled) this.bow = BowRig.from(this); // a rigged bow in the skin: string, limbs and arrow follow the draw (bow.js)
    this.setupIK(merged);
    if (this.assembled) this.th2 = TwoHandReady.from(this); // a two-hander's ready hold while standing (twohand.js; reads the IK's grip2)
    if (this.assembled) this.gun = GunAim.from(this); // a gun in the skin (the Sharpshooter's blunderbuss): shouldered and fired (gun.js; reads the IK's grip2)
    if (this.assembled) this.fix = AimFix.from(this); // the correction layer over the AI clips (aimfix.js: aim, two-hand grip, carries, look-at, cast strain)
    // class armor, fitted to this body in the same rest pose
    this.armor = (look.noArmor || champ) ? null : equipArmor(this, cls, makeMaterials(TEX), spec);
    rest.stop(); this.mixer0.uncacheRoot(body); this.mixer0 = null;
    if (this.generated) this.groundFeet(); // stand on the floor in its own idle (a generated body can sink: the orc's toes 16 cm)
    // a stance's own hand pose without items (manifest `hands`: Druid Feral's humanoid holds dw_idle with claws)
    const hp = this.liveSet && MANIFEST.hands && MANIFEST.hands[cls + ':' + validSpec(cls, spec)];
    if (hp && this.hands && HAND_POSES[hp]) for (const s of ['r', 'l']) if (!this.handWant?.[s]) { this.setHandPose(s, hp); (this.handWant ||= {})[s] = hp; }
    if (look.halo) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.008, 6, 40), glowMat(0xffe2a0, 2.5));
      const glowR = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 6, 40), addGlow(0xffd27a, 0.22));
      const h = new THREE.Group(); h.add(ring, glowR); h.position.set(0, 0.26, -0.06); h.rotation.x = Math.PI / 2 - 0.25;
      const head = this.bones.Head;
      if (this.generated) { // generated rigs: different bone axes and scale — place the ring in world terms above the head
        this.root.updateMatrixWorld(true);
        const hp = head.getWorldPosition(new THREE.Vector3()), top = hp.clone().add(new THREE.Vector3(0, 0.27 * look.scale, -0.05));
        const wq = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 - 0.25, 0, 0));
        h.quaternion.copy(head.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(wq));
        h.position.copy(head.worldToLocal(top));
        const s = head.getWorldScale(new THREE.Vector3()); h.scale.set(1 / s.x, 1 / s.y, 1 / s.z);
      }
      head.add(h); this.halo = h; h.userData.noMerge = true;
    }
    // fold the body, outfit, head, hair and rigid armor into one skinned mesh per material (draw calls). An assembled
    // champion's skin (body + items) is already one draw per material: it stays as loaded (its geometry shared by
    // every champion of that spec); only code-built extras are folded.
    let keep; if (this.assembled) { keep = new Set(); body.traverse(o => { if (o.isSkinnedMesh) keep.add(o); }); }
    this.drawGroups = consolidate(this, keep);
    this.root.traverse(o => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const mm of ms) if (!this.materials.includes(mm)) { mm.userData.baseOpacity = mm.opacity; mm.userData.baseTransparent = mm.transparent; this.materials.push(mm); if (!mm.transparent && !this.generated) addRim(mm); } } });

    // ---- animation
    this.mixer = new THREE.AnimationMixer(body);
    this.actions = {};
    this.loco = { name: null, prev: null, fade: 1 }; // the dominant locomotion clip (bow.js, the IK and the grips read it)
    this.lw = new Map();  // locomotion layer: clip → { w, tgt, rate, once, sync, up } (crossfaded; see locoTo)
    this.phase = 0; this.fadeDur = 0.2; // shared phase (0..1) of a direction blend's members
    this.cur = null;   // active one-shot { kind, name, t, dur, full, weight }
    this.deadT = 0; this.vic = false; this.hitT = 0; this.hitBig = 0;
    this.sides = {}; // attack / ability alternation counters, one per action kind (05 §10.2)
    // lying clips: measured in idle time, one per callback (~0.5 ms per sample), not on the first death
    const gq = GROUND_IDS.filter(id => this.on(id)), idle = globalThis.requestIdleCallback || (f => setTimeout(f, 30));
    const warm = () => { const id = gq.shift(); if (!id) return; this.groundCurve(id); idle(warm); };
    if (gq.length) idle(warm);
    const W = this.weapons, tipOf = k => W[k] && (W[k].userData.tip || W[k]);
    this.focus = ['frostwand', 'firewand', 'stormmace', 'relic', 'archstaff', 'flamestaff', 'sunhammer', 'holysword', 'cleaver', 'sunmace', 'fireOrb', 'bonestaff', 'druidstaff', 'blunderbuss', 'crossbow', 'bow', 'longbow', 'orcaxe', 'stormaxe', 'runesword', 'greatsword', 'warAxe', 'greatAxe', 'fang'].map(tipOf).find(Boolean) || this.bones.hand_r;
    this.tipR = ['orcaxe', 'frostwand', 'firewand', 'stormmace', 'runesword', 'sunhammer', 'holysword', 'cleaver', 'greatsword', 'warAxe', 'greatAxe', 'fang', 'stormaxe', 'sunmace', 'archstaff', 'bonestaff', 'druidstaff', 'blunderbuss'].map(k => W[k]?.userData.tip).find(Boolean);
    this.tipL = (W.fangL || W.warAxeL || W.stormaxeL || W.runeswordL)?.userData.tip;
    this.tmpQ = new THREE.Quaternion(); this.tmpE = new THREE.Euler();
    this.setLoco(this.idle, 0);
    this.built++; this.parts = this.root.children.filter(o => o !== this.hold); // (what fill takes away again)
  }

  // ---- a model that arrives late
  // 'fill': its model is here now; 'code': given up on, the old body it is; null: nothing to do yet
  due() {
    if (!ready) return null;
    const s = championState(this.modelKey);
    return s === 'ready' && !this.broken ? 'fill' : this.waiting && this.codeBody(this.broken ? 'failed' : s) ? 'code' : null;
  }
  // Build the body now (out of sight until reveal). Everything the body's state machine needs comes back by itself with
  // the next update (cast, crowd control, movement); a corpse lies there already instead of falling late.
  fill() {
    const R = this.root, up = R.parent, P = R.position.clone(), Q = R.quaternion.clone(), dead = this.deadT, a = this.opacity;
    const kids = R.children.filter(o => o !== this.hold && !this.parts?.includes(o)), code = this.due() !== 'fill';
    // (built like any other: at the origin, unturned, alone — the grips are solved in world terms, and effects or a
    // druid's form hanging on the root must not count as parts of the body)
    if (up) up.remove(R);
    R.remove(...kids, ...(this.parts || [])); R.position.set(0, 0, 0); R.quaternion.identity();
    const fresh = () => { R.remove(...R.children.filter(o => o !== this.hold)); for (const k of Object.keys(this)) if (!this.base.has(k) && !CARRY.has(k)) delete this[k]; this.blank(); };
    try {
      fresh();
      try { this.build(code ? null : undefined); }
      catch (e) { if (code) throw e; console.warn('champion model unusable, using the old body:', this.modelKey, e); fresh(); this.broken = true; this.base.add('broken'); this.build(null); }
    } finally {
      R.position.copy(P); R.quaternion.copy(Q); if (kids.length) R.add(...kids); if (up) up.add(R);
    }
    if (this.generated || this.broken || championState(this.modelKey) === 'none') WAITING.delete(this);
    this.opacity = 1; this.setOpacity(a); // (the new materials start opaque: a stealthed enemy must not flash up)
    if (dead > 0) {
      const F = this.form, t = this.time; this.form = null; this.die(); this.deadT = 1e-4;
      this.update(Math.min(dead, 3), { dead: true }); this.form = F; this.time = t; this.deadT = dead;
    }
    if (this.form && this.form.model) this.body.visible = false;
    this.shown = false; this.showRoot();
  }
  reveal() { this.shown = true; this.showRoot(); if (this.onShow) { const f = this.onShow; this.onShow = null; f(); } }
  // drawn: not faded away, and there is something to see (a body, or a druid's form while the body is on its way)
  showRoot() { this.root.visible = this.opacity > 0.02 && ((!this.waiting && this.shown) || !!(this.form && this.form.model)); }
  // a shell's frame: time, death and the druid's form go on
  idleShell(dt, st) {
    const fk = st.tree ? 'tree' : (st.form || null);
    if (fk || this.form) (this.form ||= new FormController(this)).update(dt, st, fk);
    this.time += dt; if (this.stopT > 0) this.stopT -= dt;
    this.deadT = st.dead ? this.deadT + Math.max(dt, 1e-4) : 0;
    this.showRoot();
  }

  // The weapons' idle grips are set by eye for the hanging idle hand. The Tripo attack motions hold a weapon the real
  // way: through the fist, the shaft along the thumb side of the hand, the edge where the knuckles point. For every
  // held weapon this works out that "fist grip" in the hand's own frame; during a Tripo attack the weapon turns
  // into it (and back to the idle grip as the attack fades), so a thrust points the staff at the enemy, a cut leads
  // with the edge.
  fistGrips(look) {
    const B = this.bones, V = THREE.Vector3;
    for (const [w, wp] of Object.entries(this.weapons)) {
      if (/shield|tome|relic|fireOrb/i.test(w) || wp.userData.assembled) continue; // merged items never turn in the hand
      const hand = wp.parent; if (!hand || !/^hand_[lr]$/i.test(Object.keys(B).find(k => B[k] === hand) || hand.name)) continue;
      const s = /_l$/i.test(Object.keys(B).find(k => B[k] === hand) || hand.name) ? 'l' : 'r';
      // the fingers' direction, and the thumb side (from the thumb, or index minus little / ring finger: some rigs lack one)
      const idx = B['index_01_' + s], pin = B['pinky_01_' + s] || B['ring_01_' + s], mid = B['middle_01_' + s] || idx, th = B['thumb_01_' + s];
      if (!mid || !(th || (idx && pin))) continue;
      const local = o => hand.worldToLocal(o.getWorldPosition(new V()));
      const f = local(mid).normalize(), l = idx && pin ? local(idx).sub(local(pin)) : local(th);
      const Y = l.addScaledVector(f, -l.dot(f)).normalize();            // the fist's tube, toward the thumb
      let X = f.clone();                                                   // the edge leads where the knuckles point
      if (/bow/i.test(w)) X.crossVectors(Y, f).normalize();               // a bow faces the target, square to the fingers
      const Z = new V().crossVectors(X, Y).normalize();
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
      wp.userData.idleQ = wp.quaternion.clone(); wp.userData.fistQ = q; wp.userData.side = s;
      wp.userData.revQ = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new V(0, 0, 1), Math.PI)); // turned over in the fist
      // 'palm': the shaft along the palm's normal — a bow held in a hand whose thumb points at the target stands upright
      const n = new V().crossVectors(f, Y).normalize(), px = new V().crossVectors(n, f).normalize();
      wp.userData.palmQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(px, n, new V().crossVectors(px, n).normalize()));
      wp.userData.palmRevQ = wp.userData.palmQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new V(0, 0, 1), Math.PI));
      wp.userData.noMerge = true; // it turns in the hand, so it can't be folded into the body mesh (consolidate.js)
      (this.fistWeapons || (this.fistWeapons = [])).push(wp);
    }
  }
  // generated champion: clone the rigged GLB, fit it to the base body's height and analyse its rest pose once
  buildGenerated(champ, look) {
    const body = SkeletonUtils.clone(champ.scene);
    if (!champ.fit) {
      // an assembled model's merged items would stretch its bounding box: it states the body's own height instead
      const hb = champ.remodel ? Number(champ.remodel.bodyHeightScene) : 0;
      const h = hb > 0 && Number.isFinite(hb) ? hb : new THREE.Box3().setFromObject(champ.scene).getSize(new THREE.Vector3()).y;
      const hs = new THREE.Box3().setFromObject(GL.Male_Ranger.scene).getSize(new THREE.Vector3()).y;
      champ.fit = hs / Math.max(0.01, h);
    }
    this.body = body; this.root.add(body);
    this.bones = {};
    body.traverse(o => {
      if (o.isBone) this.bones[o.name] = o;
      // each champion gets its own copy of the model's material (textures stay shared): otherwise two
      // champions of the same spec would share one material, and a stealth fade or hit flash on one would show on both
      // LOD meshes (champions.js markLods): LOD0 leaves the shadow to the proxy (the last LOD, on SHADOW_LAYER)
      if (o.isMesh) { o.frustumCulled = false; o.castShadow = !o.userData.noShadow; o.receiveShadow = !o.userData.shadowProxy; o.material = o.material.clone(); (this.flashMats || (this.flashMats = [])).push(o.material); }
      if (o.isMesh && o.userData.lod !== undefined) (this.lods || (this.lods = []))[o.userData.lod] = o;
    });
    if (!champ.A) champ.A = analyse(body); // rest-pose frames are scale-free (relative to the body)
    // gameplay code addresses bones by the base skeleton's names (hand_r, spine_03, Head …): alias them
    const byLc = {}; for (const [n, b] of Object.entries(this.bones)) byLc[n.toLowerCase()] = b;
    for (const [s, t] of Object.entries(champ.A.map)) { const b = byLc[t]; if (b) { this.bones[s] = b; if (s === 'head') this.bones.Head = b; } }
    if (byLc.head) this.bones.Head = byLc.head;
    body.scale.setScalar(champ.fit * look.scale * (RACE_HEIGHT[this.race] || 1));
    if (look.genLift) body.position.y += look.genLift; // generated model whose feet sink into the floor in the idle
    this.retarget = champ.A; this.clipCache = champ.clips; this.champ = champ;
    this.generated = true;
    if (champ.remodel) {
      // assembled (tools/assemble-champion.mjs): items merged into the skin on socket joints (grip_r, grip_l, shield_l)
      // with their marker empties (<item>_tip, <item>_fx_core …). The hand rig is read here, while the body is at rest.
      this.assembled = true;
      const nodes = this.nodesLc = {};
      body.traverse(o => { const n = (o.name || '').toLowerCase(); if (n && !(n in nodes)) nodes[n] = o; });
      body.updateMatrixWorld(true);
      this.handRest = { r: restHand(nodes, 'r'), l: restHand(nodes, 'l'), wristL: nodes.hand_l ? nodes.hand_l.quaternion.clone() : null };
    }
    return body;
  }

  // ---- assembled champions
  // look weapon id -> the GLB's item entry: the same id first, then a still unmatched item on the socket that weapon uses
  mergedItems(look) {
    const items = (Array.isArray(this.champ?.remodel?.items) ? this.champ.remodel.items : []).filter(it => it && it.name);
    const lc = s => String(s || '').toLowerCase(), out = {}, used = new Set();
    for (const w of look.weapons) { const it = items.find(i => !used.has(i) && lc(i.name) === lc(w)); if (it) { out[w] = it; used.add(it); } }
    for (const it of items) {
      if (used.has(it)) continue;
      const w = look.weapons.find(k => !out[k] && socketOf(k) === lc(it.socket)); if (w) { out[w] = it; used.add(it); }
    }
    return out;
  }
  // the weapon list of an assembled champion: the look's weapons that found an item in the skin, then every hand item
  // (grip_* / shield_*) no look weapon took, under its own name. Items on other sockets (the arrow on nock_r) stay out.
  itemWeapons(look, merged) {
    const items = (Array.isArray(this.champ?.remodel?.items) ? this.champ.remodel.items : []).filter(it => it && it.name);
    const taken = new Set(Object.values(merged)), out = look.weapons.filter(w => merged[w]);
    for (const it of items) if (!taken.has(it) && /^(grip|shield)_[lr]$/i.test(String(it.socket || '')) && !merged[it.name]) { merged[it.name] = it; out.push(it.name); }
    return out;
  }
  // a merged item's stand-in in this.weapons: an empty on its socket joint whose userData.tip is the item's tip empty
  // (its fx_core for shields / items without a tip), so focus, tipR / tipL, weaponTipWorld and trails keep working
  itemMarker(w, it) {
    const lc = s => String(s || '').toLowerCase(), nodes = this.nodesLc || {};
    const sock = nodes[lc(it.socket || socketOf(w))] || null, pre = lc(it.name) + '_', markers = {};
    const scan = root => root.traverse(o => { const n = lc(o.name); if (o !== sock && !o.isBone && n.startsWith(pre) && !markers[n.slice(pre.length)]) markers[n.slice(pre.length)] = o; });
    if (sock) scan(sock);
    if (!Object.keys(markers).length) scan(this.body);
    const holder = sock || this.bones[GRIP[w]?.bone] || this.bones.hand_r || this.body;
    const wp = new THREE.Object3D(); wp.name = 'item_' + w; holder.add(wp);
    wp.userData = { assembled: true, item: it.name, socket: sock ? sock.name : null, markers, noMerge: true,
      tip: markers.tip || markers.muzzle || markers.fx_core || markers.rim_top || wp }; // a gun's muzzle is its tip (03 §4.5)
    return wp;
  }
  // Finger layer (03 §5) and shield wrist lock (03 §4.2), assembled champions only: every hand that holds an item
  // gets that item's pose; an empty hand keeps the animation's fingers.
  setupHands(look, merged) {
    const R = this.handRest; if (!R) return;
    const lc = s => String(s || '').toLowerCase(), want = {};
    for (const w of look.weapons) {
      const it = merged[w], side = /_l$/.test(lc(it ? it.socket || socketOf(w) : socketOf(w))) ? 'l' : 'r';
      if (!want[side]) want[side] = itemPose(w, it);
    }
    // the bones this layer writes: their animated value is put back before the mixer runs, because the mixer only
    // writes a bone whose value changed since its last frame (a held clip would otherwise build on the posed value)
    this.layerSaved = [];
    // a shield's strap holds the fist on its handle: hand_l is pulled toward its rest (bind) rotation each frame
    const shield = Object.entries(merged).some(([w, it]) => lc(it.socket || socketOf(w)) === 'shield_l');
    const hl = this.nodesLc.hand_l;
    this.wristLock = shield && hl && R.wristL ? { node: hl, rest: R.wristL } : null;
    if (this.wristLock) this.layerSaved.push({ node: hl, q: hl.quaternion.clone() });
    // the shield's socket joint (no animation track): rolled about its face normal each frame, from its bind rotation
    const sn = shield && this.nodesLc.shield_l;
    this.shieldUp = sn ? { node: sn, rest: sn.quaternion.clone(), base: sn.quaternion.clone(), pos: sn.position.clone(), face: SHIELD_FACE[this.cls + ':' + this.spec] || 0, tw: null } : null;
    // weapon sockets (grip_r / grip_l with a merged weapon): turned in the fist by the playing clips' manifest grip
    // (gripMode / turnGrips), each by its own hand's value, blended, so the motions' hand roll fits the blade
    this.baseGrip = clipMeta(this.idle)?.grip || 'fist';
    this.gripTurn = ['grip_r', 'grip_l'].map(s => this.nodesLc[s]).filter(n => n && Object.entries(merged).some(([w, it]) => !SHIELDS.has(w) && !/tome|book|relic|orb|idol/i.test(it.name || w) && lc(it.socket || socketOf(w)) === lc(n.name)))
      .map(n => ({ node: n, rest: n.quaternion.clone(), side: /_l$/i.test(n.name) ? 'l' : 'r', off: null })); // off: the turn now (null: the first frame's, no blend in)
    this.hands = []; this.handWant = want; // want: each hand's item pose (the two-hand IK returns to it)
    for (const s of ['r', 'l']) {
      const rig = R[s]; if (!rig) continue;
      const h = handState(s, rig);
      this.hands.push(h);
      if (want[s]) { this.setHandPose(s, want[s]); h.w = 1; } // held from the first frame, no blend in
    }
  }
  // change a hand's pose ('fist_1h', 'bow_draw' …, or null to hand the fingers back to the animation): blended in HAND_LAYER.blend s
  setHandPose(side, pose) {
    const h = this.hands && this.hands.find(x => x.side === side); if (!h) return;
    pose = pose && HAND_POSES[pose] ? pose : null; if (h.pose === pose) return;
    if (pose && !h.tracked) { h.tracked = true; for (const J of h.joints) this.layerSaved.push({ node: J.node, q: J.node.quaternion.clone() }); }
    h.from.set(h.cur); h.t = pose && h.w > 0 ? 0 : 1; h.pose = pose;
  }
  // Order: wrist lock (hand_l's local pull toward its rest, the animation-level fix) → grip turn (moves the weapon, so
  // grip2, in the right fist) → two-hand IK (reads grip2; writes upperarm_l / lowerarm_l / hand_l, so it overrides the
  // wrist lock by its weight) → shield roll (reads the forearm's world rotation, which the IK may have moved) → fingers
  // (local rotations under the hands, independent of the arm). The body's procedural layers that run after this
  // (hunch, hit jolt, stun sway on spine / head, strafe yaw) turn both arms together, so the hands stay on the haft.
  // late: called from update(), whose bow layer runs after the body's procedural layers (below) instead of here
  handLayer(dt, late = false) {
    for (const S of this.layerSaved) S.q.copy(S.node.quaternion); // the animation's own values (restored before the next mixer update)
    if (this.wristLock) this.wristLock.node.quaternion.slerp(this.wristLock.rest, HAND_LAYER.wristLock);
    if (this.gripTurn?.length) { this.turnGrips(dt); this.placeGrip2(this.fix?.slid || 0); }
    if (this.fix) this.fix.hand(dt); // two-handers: the run carry, the weapon moved into the left hand's reach (aimfix.js)
    if (this.ik) this.armIK(dt);
    if (this.shieldUp) this.uprightShield(dt);
    if (this.bow && !late) this.bow.update(dt); // a still pose (viewer): string → the right hand's nock, limbs, arrow (bow.js)
    if (this.gun && !late) this.gun.update(dt); // a still pose (viewer): an rf clip's stock on the shoulder (gun.js)
    if (this.fix && !late) this.fix.update(dt); // a still pose (viewer, tools): the aim / upright corrections (aimfix.js)
    const bt = Math.max(1e-3, HAND_LAYER.blend), q = _hq, r = _hr, a = _ha;
    for (const h of this.hands || []) {
      const P = h.pose && HAND_POSES[h.pose];
      h.w = P ? Math.min(1, h.w + dt / bt) : Math.max(0, h.w - dt / bt);
      if (h.w <= 0) continue;
      if (h.t < 1) h.t = Math.min(1, h.t + dt / bt);
      const k = h.t * h.t * (3 - 2 * h.t), J = h.joints, cur = h.cur, from = h.from;
      for (let i = 0; i < J.length; i++) {
        const e = J[i], o = i * 3;
        if (P) { poseAngles(P, e, a); for (let c = 0; c < 3; c++) cur[o + c] = from[o + c] + (a[c] - from[o + c]) * k; }
        q.copy(e.rest);
        if (cur[o + 1] && e.spread) q.multiply(r.setFromAxisAngle(e.spread, cur[o + 1]));
        if (cur[o + 2] && e.opp) q.multiply(r.setFromAxisAngle(e.opp, cur[o + 2]));
        if (cur[o]) q.multiply(r.setFromAxisAngle(e.flex, cur[o]));
        if (h.w < 1) e.node.quaternion.slerp(q, h.w); else e.node.quaternion.copy(q);
      }
    }
  }

  // ---- two-hand IK (docs/remodel/03 §6): the left hand is snapped onto the two-handed item's `grip2` — an assembled
  // item's <item>_grip2 empty, or GRIP2's empty on a code-built weapon (only with HAND_LAYER.ikCodeBuilt). The left
  // hand's grip frame (03 §3.1: +X knuckles, +Y thumb side, origin in the fist's channel) is the model's grip_l socket
  // when it has one, else it is built from the hand's bones the way grip_r sits in the right hand. Read in the rest pose.
  setupIK(merged) {
    const B = this.bones, U = B.upperarm_l, Lo = B.lowerarm_l, Hd = B.hand_l; if (!U || !Lo || !Hd) return;
    const under = (o, p) => { for (let x = o.parent; x; x = x.parent) if (x === p) return true; return false; };
    if (!under(Lo, U) || !under(Hd, Lo)) return;
    let target = null, code = false;
    for (const [w, wp] of Object.entries(this.weapons)) {
      const g2 = SHIELDS.has(w) ? null : merged[w] ? wp.userData.markers?.grip2 : wp.userData.grip2;
      if (g2 && !under(g2, Hd)) { target = g2; code = !merged[w]; break; } // not an item in the left hand itself
    }
    if (!target) return;
    this.root.updateMatrixWorld(true);
    const V = THREE.Vector3, at = o => new V().setFromMatrixPosition(o.matrixWorld), ph = new V(), qh = new THREE.Quaternion(), pg = new V(), qg = new THREE.Quaternion();
    Hd.matrixWorld.decompose(ph, qh, new V());
    const gl = this.nodesLc?.grip_l;
    if (gl && under(gl, Hd)) gl.matrixWorld.decompose(pg, qg, new V());
    else {
      // a hand's frame from its bones: X = wrist → middle knuckle, Y = thumb side, N = palm normal (as restHand)
      const frame = s => {
        const h = B['hand_' + s], m = B['middle_01_' + s] || B['ring_01_' + s], i = B['index_01_' + s], p = B['pinky_01_' + s] || B['ring_01_' + s];
        if (!h || !m || !i || !p || i === p) return null;
        const H = at(h), X = at(m).sub(H).normalize(), Y = at(i).sub(at(p)); Y.addScaledVector(X, -Y.dot(X)).normalize();
        return { H, X, Y, N: new V().crossVectors(X, Y).multiplyScalar(s === 'r' ? -1 : 1) };
      };
      const F = frame('l'); if (!F) return;
      const gr = this.nodesLc?.grip_r, R = gr && frame('r'), mir = k => F.X.clone().multiplyScalar(k.dot(R.X)).addScaledVector(F.Y, k.dot(R.Y)).addScaledVector(F.N, k.dot(R.N));
      if (R) { // grip_r mirrored: its place and axes in the right hand's bone frame, laid into the left's (paladin: 9 mm, 3° from the fitted grip_l)
        const q = new THREE.Quaternion(); gr.matrixWorld.decompose(new V(), q, new V());
        const X = mir(new V(1, 0, 0).applyQuaternion(q)).normalize(), Y = mir(new V(0, 1, 0).applyQuaternion(q)); Y.addScaledVector(X, -Y.dot(X)).normalize();
        pg.copy(F.H).add(mir(at(gr).sub(R.H)));
        qg.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, new V().crossVectors(X, Y)));
      } else { // as the code-built weapons sit in the right fist (solveGrip: 0.085 m toward the fingers; fistGrips' axes)
        pg.copy(F.H).addScaledVector(F.X, 0.085);
        qg.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.X, F.Y, new V().crossVectors(F.X, F.Y)));
      }
    }
    const A = at(U), D = at(Hd).sub(A).normalize(), pole = at(Lo).sub(A); pole.addScaledVector(D, -pole.dot(D));
    if (pole.lengthSq() < 1e-12) pole.set(0, -1, 0);
    this.ik = { upper: U, lower: Lo, hand: Hd, target, code, w: 0, want: 0, posed: false, short: 0, live: false,
      relInv: qg.clone().invert().multiply(qh),                 // hand world = grip2 world · relInv
      off: pg.clone().sub(ph).applyQuaternion(qh.clone().invert()), // wrist → the grip's centre, in the hand's frame (world units)
      pole: pole.normalize(), qU: new THREE.Quaternion(), qL: new THREE.Quaternion(), qH: new THREE.Quaternion() };
    // the arm joins the layer's restore-before-mixer list; a body without the finger layer (code-built weapon) gets a
    // hand rig for the IK's fist_2h only (no item poses)
    this.layerSaved = this.layerSaved || [];
    for (const n of [U, Lo, Hd]) if (!this.layerSaved.some(S => S.node === n)) this.layerSaved.push({ node: n, q: n.quaternion.clone() });
    if (!this.hands) {
      const nodes = {}; for (const [n, b] of Object.entries(B)) { const k = n.toLowerCase(); if (!(k in nodes)) nodes[k] = b; }
      this.hands = []; this.handWant = {};
      for (const s of ['r', 'l']) { const rig = restHand(nodes, s); if (rig) this.hands.push(handState(s, rig)); }
    }
  }
  // the IK weight the playing clips ask for: the action over the cast pose over the locomotion, by their blend weights
  ikWant(c, actW, castName, castA) {
    if (this.ik.code && !HAND_LAYER.ikCodeBuilt) return 0;
    const L = this.loco, cw = this.castW || 0;
    let w = ikOf(L.name, L.a ? L.a.time : 0);
    if (cw > 0) w += (ikOf(castName, castA ? castA.time : 0) - w) * cw;
    if (c && actW > 0) w += (ikOf(c.id || c.name, c.a.time) - w) * actW;
    return w;
  }
  // analytic two-bone IK: upperarm_l → lowerarm_l with the clip's own elbow as the pole, then hand_l turned so its grip
  // frame lies on grip2; the wrist stops at HAND_LAYER.ikReach × the arm's length (no stretched arm: ik.short > 0)
  armIK(dt) {
    const K = this.ik, step = Math.max(dt, 0) / Math.max(1e-3, HAND_LAYER.ikBlend);
    K.w += Math.max(-step, Math.min(step, K.want - K.w)); if (K.w < 1e-4) K.w = 0;
    const on = K.w > 0;
    if (on !== K.posed) { // both hands fist_2h while the left hand is on the haft (03 §6); back to the items' poses after
      K.posed = on; const W = this.handWant || {};
      this.setHandPose('l', on ? 'fist_2h' : W.l || null); this.setHandPose('r', W.r || (on ? 'fist_2h' : null));
    }
    if (!on) { K.short = 0; K.live = false; return; }
    const U = K.upper, Lo = K.lower, Hd = K.hand, A = _iA, Bp = _iB, C = _iC, T = _iT, D = _iD, P = _iP, E = _iE, Wr = _iW;
    Hd.updateWorldMatrix(true, false); K.target.updateWorldMatrix(true, false); // the arm as animated, grip2 after the grip turn
    A.setFromMatrixPosition(U.matrixWorld); Bp.setFromMatrixPosition(Lo.matrixWorld); C.setFromMatrixPosition(Hd.matrixWorld);
    K.target.matrixWorld.decompose(T, _iQt, _iS2);
    const Qh = _iQh.copy(_iQt).multiply(K.relInv);   // the hand's world rotation with its grip frame on grip2 …
    T.sub(_iV.copy(K.off).applyQuaternion(Qh));      // … and the wrist's place then
    const l1 = A.distanceTo(Bp), l2 = Bp.distanceTo(C);
    D.subVectors(T, A); const d = D.length(); if (!(d > 1e-6 && l1 > 1e-6 && l2 > 1e-6)) return;
    D.multiplyScalar(1 / d);
    const reach = (l1 + l2) * HAND_LAYER.ikReach, dc = Math.min(reach, Math.max(Math.abs(l1 - l2) * 1.02 + 1e-4, d));
    K.short = Math.max(0, d - reach);
    // pole: the clip's own elbow bend (the elbow's offset from the animated shoulder → wrist line; measured against the
    // line to the target it flips whenever that line sweeps past the elbow), a little of last frame's for an almost
    // straight arm, then square to the line to the target
    _iV.subVectors(C, A).normalize(); P.subVectors(Bp, A); P.addScaledVector(_iV, -P.dot(_iV));
    P.addScaledVector(K.pole, l1 * 0.05); P.addScaledVector(D, -P.dot(D));
    if (P.lengthSq() < 1e-12) { P.set(0, -1, 0).addScaledVector(D, D.y); if (P.lengthSq() < 1e-12) P.set(1, 0, 0); }
    P.normalize();
    // the elbow's plane turns at most 720°/s (no pop when an out-of-reach target's line swings past the elbow); it
    // snaps when the IK comes on
    const turn = K.live ? P.angleTo(K.pole) : 0, mx = Math.max(dt, 0) * 4 * Math.PI;
    if (turn > mx) {
      _iV.crossVectors(K.pole, P); if (_iV.lengthSq() < 1e-12) _iV.copy(D);
      _iV2.copy(P); P.copy(K.pole).applyAxisAngle(_iV.normalize(), mx); P.addScaledVector(D, -P.dot(D));
      if (P.lengthSq() < 1e-6) P.copy(_iV2); P.normalize();
    }
    K.pole.copy(P); K.live = true;
    const ca = Math.min(1, Math.max(-1, (l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc))), sa = Math.sqrt(1 - ca * ca);
    E.copy(A).addScaledVector(D, ca * l1).addScaledVector(P, sa * l1); // the new elbow
    Wr.copy(A).addScaledVector(D, dc);                                // the new wrist
    const q1 = _iQ1.setFromUnitVectors(_iV.subVectors(Bp, A).normalize(), _iV2.subVectors(E, A).normalize()); // swing the upper arm
    C.sub(A).applyQuaternion(q1).add(A);                                                                          // the wrist after it
    const q2 = _iQ2.setFromUnitVectors(_iV.subVectors(C, E).normalize(), _iV2.subVectors(Wr, E).normalize());   // swing the forearm
    // world swings → local rotations: a bone's new world = swing · old world, and so is its parent's below the swung bone
    U.parent.matrixWorld.decompose(_iS, _iQp, _iS2); U.matrixWorld.decompose(_iS, _iQu, _iS2); Lo.matrixWorld.decompose(_iS, _iQl, _iS2);
    const Pl = Lo.parent === U ? _iQu : (Lo.parent.matrixWorld.decompose(_iS, _iQl2, _iS2), _iQl2);
    const Ph = Hd.parent === Lo ? _iQl : (Hd.parent.matrixWorld.decompose(_iS, _iQh2, _iS2), _iQh2);
    K.qU.copy(_iQp).invert().multiply(q1).multiply(_iQu);
    K.qL.copy(q1).multiply(Pl).invert().multiply(q2).multiply(q1).multiply(_iQl);
    K.qH.copy(q2).multiply(q1).multiply(Ph).invert().multiply(Qh);
    if (K.w >= 1) { U.quaternion.copy(K.qU); Lo.quaternion.copy(K.qL); Hd.quaternion.copy(K.qH); }
    else { U.quaternion.slerp(K.qU, K.w); Lo.quaternion.slerp(K.qL, K.w); Hd.quaternion.slerp(K.qH, K.w); }
  }
  // an additive one-shot (manifest layer 'additive', 05 §2.6): its upper body is added on top of whatever plays (a hit
  // jolt during an attack); in over 0.05 s, out over its last 0.1 s
  playAdditive(name, ts = 1) {
    const a = this.action(name, 'upper'); if (!a) return false;
    a.blendMode = THREE.AdditiveAnimationBlendMode;
    a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.timeScale = ts; a.play();
    const L = this.adds || (this.adds = []);
    let s = L.find(x => x.a === a); if (!s) L.push(s = { a, t: 0, len: 0, w: 0 });
    s.t = 0; s.len = this.clip(name).full.duration / ts;
    return true;
  }

  // The shield sits on the forearm (socket shield_l, +Y = its top, +Z = its face). Its bind frame follows the thumb,
  // which is only "up" with the forearm held level across the chest; in every other pose (arm hanging, swinging, a clip's
  // own guard) the shield would lie on its side. Roll it about its face normal so +Y points as close to world up as
  // the face allows: the face direction (what the shield covers) stays the forearm's. Fades out when the face points
  // up or down (no "up" left in the shield's plane).
  // the grip a merged weapon needs now: the playing attack's manifest grip once it is mostly in, else the cast pose's
  // while it holds the arms, else the locomotion's arms clip's (<set>_run_up / _sprint_up: the legs clip that leads the
  // locomotion carries none), else the locomotion clip's, else the idle's. A library clip (no manifest entry: a fallback
  // ability action, the cast pose Spell_Simple_Idle_Loop) takes the stance idle entry's `gripLib` when it has one
  // (th: 'fist', the old look), else it falls through like a clip without a grip.
  // A clip's manifest grip, resolved per champion { default, 'warrior': …, 'paladin:protection': … }, then per hand
  // { r, l } (a missing hand: 'fist'), then a mode or [z, y, x] ° (gripQuat). Returns the champion's value (turnGrips
  // takes each hand's part). only: 'act' the playing action's own grip, 'prev' the grip of the action fading out under
  // it (null: none), 'base' the grip without the action (turnGrips' blend).
  gripMode(only = null) {
    const pick = v => (v && typeof v === 'object' && !Array.isArray(v) && !('r' in v || 'l' in v) ? v[this.cls + ':' + this.spec] ?? v[this.cls] ?? v.default ?? null : v);
    const lib = pick(clipMeta(this.idle)?.gripLib ?? null);
    const g = n => { if (!n) return null; const m = clipMeta(n.split('|')[0]); return m ? pick(m.grip ?? null) : lib; };
    const c = this.cur, up = this.lw?.get(this.loco.name)?.up;
    const cast = this.castW > 0.5 ? this.castLoop || this.look.castPose || 'Spell_Simple_Idle_Loop' : null;
    if (only === 'act') return c ? g(c.name) : null;
    if (only === 'prev') { const p = this.prevAct; return p && p !== c && p.w > 0 ? g(p.name) : null; }
    return (only !== 'base' && c && c.w > 0.5 && g(c.name)) || g(cast) || g(up) || g(this.loco.name) || pick(this.baseGrip);
  }
  // each socket turned to its hand's grip (gripQuat), at π per 0.12 s, the shortest way round (rev → pinch turns 90°,
  // not 270°). While the playing action blends in or out its grip turns with the blend weight instead, from the grip
  // it blends over (the action fading out under it, else the locomotion's), so the grip's turn and the wrist's own
  // turn into the take run together and cancel (the th takes hold the axe opposite to th_idle, 'flip' vs 'revflip':
  // a half turn that swung the head down to the floor and back for 0.1 s at every swing). The way round is the one
  // that moves the weapon least in the world since the last frame (picked on the blend's first frame, kept for it).
  turnGrips(dt) {
    const c = this.cur, act = c && c.w > 0 && c.w < 1 ? this.gripMode('act') : null;
    const v = this.gripMode(), from = act && (this.gripMode('prev') || this.gripMode('base'));
    const step = (Math.max(dt, 0) / 0.12) * Math.PI, side = (x, s) => gripQuat(x && typeof x === 'object' && !Array.isArray(x) ? x[s] ?? 'fist' : x);
    for (const G of this.gripTurn) {
      const par = G.node.parent; par.updateWorldMatrix(true, false); par.getWorldQuaternion(_gwP);
      if (act) {
        const F = side(from, G.side), rel = _gwR.copy(F).invert().multiply(side(act, G.side));
        if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
        const ang = 2 * Math.acos(Math.min(1, rel.w)), ax = _gwA.set(rel.x, rel.y, rel.z);
        if (ax.lengthSq() < 1e-10) G.off = (G.off || new THREE.Quaternion()).copy(F); // the same grip
        else {
          ax.normalize();
          if (G.wayOf !== c) { // +1: the short way, -1: the long way round the same axis
            G.wayOf = c; G.way = 1;
            if (G.last) { const d = s => _gwT.copy(F).multiply(_gwS.setFromAxisAngle(ax, (s > 0 ? ang : ang - 2 * Math.PI) * c.w)).premultiply(_gwW.copy(_gwP).multiply(G.rest)).angleTo(G.last); G.way = d(1) <= d(-1) ? 1 : -1; }
          }
          G.off = (G.off || new THREE.Quaternion()).copy(F).multiply(_gwS.setFromAxisAngle(ax, (G.way > 0 ? ang : ang - 2 * Math.PI) * c.w));
        }
      } else {
        const T = side(v, G.side);
        if (!G.off) G.off = T.clone(); else G.off.rotateTowards(T, step);
      }
      G.node.quaternion.copy(G.rest).multiply(G.off);
      (G.last ||= new THREE.Quaternion()).copy(_gwP).multiply(G.node.quaternion); // the socket's world turn (the next blend's way)
    }
  }
  // the two-hand IK's grip2 (a marker on grip_r: the left fist's place on the haft) after the grip turn. A grip that
  // turns the haft end for end ('rev', 'revflip', an angle past 90°) would carry it past the pommel, 30–90 cm beyond
  // the left arm (th_idle); it is placed with the turn undone instead — where the clip's left hand is, on the same haft
  // line, between the right fist and the head now. s: m the aimfix twoHand layer slides it up the haft
  placeGrip2(s = 0) {
    const K = this.ik, T = K && K.target, G = T && this.gripTurn?.find(x => x.node === T.parent); if (!G) return;
    const u = T.userData; if (!u.g2p) { u.g2p = T.position.clone(); u.g2q = T.quaternion.clone(); }
    _g2q.copy(G.rest).invert().multiply(G.node.quaternion);              // the grip's turn (socket frame)
    T.position.copy(u.g2p); T.quaternion.copy(u.g2q);
    if (_g2v.set(0, 1, 0).applyQuaternion(_g2q).y < 0) { _g2q.invert(); T.position.applyQuaternion(_g2q); T.quaternion.premultiply(_g2q); }
    if (s) { G.node.updateWorldMatrix(true, false); _g2v.setFromMatrixScale(G.node.matrixWorld); T.position.y += s / (_g2v.y || 1); }
  }
  // SHIELD_FACE: the shield turned about its forearm (the socket's parent's +Y) so that its face (+Z) comes as close to
  // the champion's forward as the limit allows; S.rest then carries the turn into the roll below. Fades out while the
  // forearm points at the front (no way round left) and while the body is not upright (falling, lying: the face would
  // turn into the body or the floor); eased at 12/s, set at once on the first frame.
  faceShield(dt) {
    const S = this.shieldUp, pel = this.nodesLc.pelvis, nk = this.nodesLc.neck_01 || this.nodesLc.head;
    S.node.parent.getWorldQuaternion(_fq); _fa.set(0, 1, 0).applyQuaternion(_fq);  // the forearm
    _ff.set(0, 0, 1).applyQuaternion(_fq.multiply(S.base));                         // the face, unturned
    this.body.getWorldQuaternion(_fq); _ft.set(0, 0, 1).applyQuaternion(_fq);       // the champion's forward
    _ff.addScaledVector(_fa, -_ff.dot(_fa)); _ft.addScaledVector(_fa, -_ft.dot(_fa));
    const up = pel && nk ? _fp.setFromMatrixPosition(nk.matrixWorld).sub(_fc.setFromMatrixPosition(pel.matrixWorld)).normalize().y : 1;
    let deg = 0;
    if (_ft.lengthSq() > 1e-4 && _ff.lengthSq() > 1e-4) {
      const th = Math.atan2(_fc.crossVectors(_fa, _ff).dot(_ft), _ff.dot(_ft)) / DEG;
      deg = Math.max(-S.face, Math.min(S.face, th)) * THREE.MathUtils.smoothstep(_ft.length(), 0.2, 0.5) * THREE.MathUtils.smoothstep(up, 0.55, 0.8);
    }
    S.tw = S.tw == null ? deg : S.tw + (deg - S.tw) * Math.min(1, Math.max(dt, 0) * 12);
    _fq.setFromAxisAngle(_Yax, S.tw * DEG);
    S.rest.copy(_fq).multiply(S.base); S.node.position.copy(S.pos).applyQuaternion(_fq);
  }
  uprightShield(dt = 0) {
    const S = this.shieldUp, n = S.node, k = HAND_LAYER.shieldUpright;
    if (S.face) this.faceShield(dt);
    if (!(k > 0) || !n.parent) { n.quaternion.copy(S.rest); return; }
    n.parent.getWorldQuaternion(_sq).multiply(S.rest);                 // the shield's world rotation, unrolled
    _sz.set(0, 0, 1).applyQuaternion(_sq); _sy.set(0, 1, 0).applyQuaternion(_sq);
    _su.set(0, 1, 0).addScaledVector(_sz, -_sz.y); const l = _su.length(); // world up in the shield's plane
    const w = k * THREE.MathUtils.smoothstep(l, 0.15, 0.45);
    if (w <= 0) { n.quaternion.copy(S.rest); return; }
    _su.multiplyScalar(1 / l);
    const ang = Math.atan2(_sz.dot(_sx.crossVectors(_sy, _su)), _sy.dot(_su));
    n.quaternion.copy(S.rest).multiply(_hr.setFromAxisAngle(_Z, ang * w));
  }

  // clip set { full, upper, lower } for this champion (retargeted + cached per generated model)
  clip(name) {
    // "<clip>|offL": the clip with the left arm held in the idle pose — a shield, tome or relic stays in guard while
    // the right arm attacks (the generated motions swing the free arm for balance)
    if (name.endsWith('|offL')) {
      const cache = this.retarget ? this.clipCache : (this.offCache || (this.offCache = {}));
      const key = name + ':' + this.idle;
      if (key in cache) return cache[key];
      const base = this.clip(name.slice(0, -5)), idle = this.clip(this.idle);
      if (!base || !idle) return (cache[key] = base);
      const LEFT = /^(clavicle|upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)(_twist)?(_\d+|_metacarpal)?(_\d+)?_l$/i;
      const hold = (clip, from) => {
        const d = clip.duration, tracks = clip.tracks.filter(t => !LEFT.test(t.name.slice(0, t.name.lastIndexOf('.'))));
        for (const t of from.tracks) {
          const bone = t.name.slice(0, t.name.lastIndexOf('.'));
          if (!LEFT.test(bone) || !t.name.endsWith('.quaternion')) continue;
          const v = t.values.slice(0, 4);
          tracks.push(new THREE.QuaternionKeyframeTrack(t.name, [0, d], [...v, ...v]));
        }
        return new THREE.AnimationClip(clip.name + '|offL', d, tracks);
      };
      return (cache[key] = { full: hold(base.full, idle.full), upper: hold(base.upper, idle.upper), lower: base.lower });
    }
    const S = CLIPS[name];
    if (S && S.src === 'tripo') { // authored on a Tripo animation skeleton: retarget onto this body (cached per model)
      const src = S.source || animSource(), sk = src && src.key !== 'attacks' ? src.key : null; // sk: a manifest set's own skeleton
      if (!this.retarget) {
        if (!(name in TRIPO_UAL_CLIPS)) {
          const on = sk ? (TRIPO_ON[sk] ||= analyse(GL.Male_Ranger.scene, src.rest)) : TRIPO_ON_UAL;
          TRIPO_UAL_CLIPS[name] = on ? additive(name, splitClip(retargetClip(S.clean, on), LOWER)) : null;
        }
        return TRIPO_UAL_CLIPS[name];
      }
      const cache = this.clipCache, key = 'tripo:' + name;
      if (key in cache) return cache[key];
      const champ = this.champ;
      const AT = sk ? ((champ.ATs ||= {})[sk] ||= analyse(champ.scene, src.rest)) : (champ.AT ||= analyse(champ.scene, animSource().rest));
      return (cache[key] = additive(name, splitClip(retargetClip(S.clean, AT), LOWER)));
    }
    if (!this.retarget) return CLIPS[name];
    const cache = this.clipCache;
    if (name in cache) return cache[name];
    const src = CLIPS[name];
    return (cache[name] = src ? splitClip(retargetClip(src.clean, this.retarget), LOWER) : null);
  }

  // get (or create) an action for clip `name`, part = 'full' | 'upper' | 'lower'
  action(name, part) {
    const key = name + ':' + part;
    if (this.actions[key]) return this.actions[key];
    const c = this.clip(name); if (!c) return null;
    const a = this.mixer.clipAction(c[part]);
    a.enabled = true; a.setEffectiveWeight(0); a.play();
    this.actions[key] = a;
    return a;
  }

  setLoco(name, fade = 0.18) { this.locoTo({ members: [[name, 1, 1]], fade }); }

  // The locomotion layer (05 §5.1–5.2) moves toward pose P = { members: [[clip, weight, rate]], fade, once, sync, up }.
  // A single clip crossfades exactly as before the remodel: the new clip comes in from 0 at the old one's normalised time
  // (the stride's phase carries over) while the old one goes out from full weight and any third one is cut; a one-shot
  // (`once`: a death, a getup) starts at its start. A direction blend's members (`sync`) share one phase and their
  // weights move linearly to their targets in `fade` s. Weights are normalised to sum 1. `up`: the clip whose upper body
  // plays over these legs (a stance's run arms; else each clip's own).
  locoTo(P) {
    const M = this.lw, lead = P.members[0] && P.members[0][0];
    if (!lead || !this.clip(lead)) return;
    for (const e of M.values()) e.tgt = 0;
    const prev = this.loco.name, pa = prev && this.actions[prev + ':lower'], pd = prev && this.clip(prev)?.full.duration;
    const u = pa && pd && !M.get(prev)?.once ? pa.time / pd : 0; // after a one-shot (a getup) a loop starts at its start
    for (const [name, w, rate] of P.members) {
      if (!(w > 0) || !this.clip(name)) continue;
      let e = M.get(name);
      const enters = !e || e.w <= 0;
      if (!e) M.set(name, e = { name, w: 0, tgt: 0, rate: 1 });
      const lo = this.action(name, 'lower'), up = this.action(name, 'upper');
      const lead1 = name === lead && prev !== lead && !P.sync; // a switch to a new single clip
      if (enters || lead1 || (P.once && !e.once)) {
        if (P.once) { for (const a of [lo, up]) { a.reset(); a.time = 0; } }
        else if (!P.sync) { lo.time = up.time = u * this.clip(name).full.duration; }
      }
      if (lead1) { // exactly as before the remodel (setLoco): the old clip out from full weight, every other one cut
        for (const [n, x] of M) if (n !== prev && n !== name) x.w = 0;
        const pe = M.get(prev); if (pe) pe.w = 1;
        e.w = (P.fade ?? 0.2) > 0 ? 0 : 1;
      }
      e.tgt += w; e.rate = rate ?? 1; e.once = !!P.once; e.sync = !!P.sync; e.up = P.up && P.up !== name && this.clip(P.up) ? P.up : null;
      if (e.up) this.action(e.up, 'upper');
      for (const a of [lo, up]) { if (e.once) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; } else a.setLoop(THREE.LoopRepeat, Infinity); }
    }
    if (P.sync && !M.get(lead)?.syncOn) { this.phase = u; } // a direction blend starts in the old clip's phase
    for (const e of M.values()) e.syncOn = e.sync && e.tgt > 0;
    this.fadeDur = P.fade ?? 0.2;
    if (prev !== lead) { this.loco.prev = prev; this.loco.name = lead; this.loco.fade = 0; this.loco.fadeDur = this.fadeDur; }
    this.loco.a = this.action(lead, 'upper'); // (its time: the IK's markers, bow.js)
  }

  // hitAt (basic melee swings, and instant melee abilities under R1 — sim.js strikeDelay): s from now at which the
  // sim lands the blow. The clip is started / paced so its impact frame falls exactly there. Other abilities take
  // effect at once, so without hitAt the clip starts just before its impact frame (STRIKE_LEAD).
  // ability (optional): the ability's id — its own clip from the manifest's `abilities` table replaces the kind's ACTIONS
  // clip (kind may then be unknown); kind 'caststart' plays the start of its cast (the first of two `cast` clips)
  // manifest clip `id` if it plays on this champion now, or the closest fallback of it that does (a disorient → the
  // stun loop, a back death → the front one), else null
  R(id) { return id ? resolveClip(id, NO_LIB, new Set(), this.on) : null; }
  // manifest clip `id` itself if it plays on this champion now (no fallback: a state with a clip of its own)
  X(id) { return id && this.on(id) ? id : null; }
  // an ability's own clips that play on this champion now (05 §7 `abilities`, by its stance set): { release, cast: [],
  // charge: [start, loop, hit], leap: [start, air, land], loop } with null for each one that hasn't shipped
  abOwn(ab) {
    const e = abilityEntry(ab, this.set); if (!e) return null;
    const on = x => (typeof x === 'string' && this.on(x) ? x : null), L = k => (Array.isArray(e[k]) ? e[k].map(on) : []);
    const o = { release: on(typeof e === 'string' ? e : e.release), cast: L('cast'), charge: L('charge'), leap: L('leap'), loop: on(e.loop) };
    o.any = !!(o.release || o.loop || [...o.cast, ...o.charge, ...o.leap].some(Boolean));
    return o;
  }
  // the cast clips for ability `ab` (05 §6): its own [start, loop], else the stance's <set>_pre_start / _pre_loop
  castClips(ab) {
    const o = ab ? this.abOwn(ab) : null, c = o ? o.cast : NONE;
    let loop = c.length ? c[c.length - 1] : null, start = c.length > 1 ? c[0] : null;
    if (!loop && ab && this.liveSet && !(o && o.any)) { loop = this.X(this.liveSet + '_pre_loop'); start = loop ? this.X(this.liveSet + '_pre_start') : null; }
    return { start, loop: loop && this.clip(loop) ? loop : null };
  }

  play(kind, dur = 0.5, hitAt, ability) {
    if (this.form) this.form.play(kind, dur, hitAt, ability); // a druid form plays its own action (forms.js)
    if (this.waiting) return;
    if (kind === 'flinch') { this.hit(1); return; }
    if (this.deadT > 0) return; // a corpse plays nothing (05 §6: every other action stops)
    if (kind === 'attack' && !ability && R1_PLAY.queue) { const k = this.cur; if (k && !k.out && k.r1 && k.t < k.strikeT) { this.queued = { dur, hitAt, at: this.time }; return; } } // R1: after the ability's strike (update)
    const abc = ability ? this.abOwn(ability) : null;
    const own = kind === 'caststart' ? this.castClips(ability).start : abc ? abc.release : null;
    if (kind === 'caststart' && !own) return;
    const spec = ACTIONS[kind] || (own ? {} : null); if (!spec) return;
    // the stance set's attacks (animation manifest): a flat list picks at random without repeating the last one,
    // a nested list ([[right], [left]], dual wield) alternates its sub-lists on its own counter (05 §4.3 / §4.5)
    const man = !own && kind === 'attack' && attacksFor(this.cls, this.spec, { has, on: this.on });
    let list = own ? [own] : man || spec[this.lookKey] || spec[this.cls] || spec.any; if (!list) return;
    if (kind === 'attack' && !man && !own && !CLIPS[list[0]]) list = ATTACK_FALLBACK[this.lookKey] || ATTACK_FALLBACK[this.cls] || list;
    let base, side = 0;
    if (own) base = own; // (an ability's clip leaves the attack counters alone)
    else if (man) {
      if (Array.isArray(list[0])) { const i = this.dwSide || 0; this.dwSide = 1 - i; list = list[i % list.length]; side = i; } // right first, then left (05 §4.5)
      const pool = list.length > 1 ? list.filter(x => x !== this.lastAtk) : list;
      base = this.lastAtk = pool[Math.floor(Math.random() * pool.length)];
    } else { side = this.sides[kind] = 1 - (this.sides[kind] ?? 0); base = list[side % list.length]; } // each kind alternates on its own (05 §10.2)
    const m = clipMeta(base);
    if (m && m.layer === 'additive' && MANIFEST_CLIPS[base]) { this.playAdditive(base); return; } // on top: the action goes on
    // a Tripo right-hand attack keeps a shield / tome / relic in the left hand still (manifest clips say so: offL)
    const name = CLIPS[base]?.src === 'tripo' && this.offHand && (m ? m.offL : ATTACK_ANIMS[base]?.hand !== 'l') ? base + '|offL' : base;
    const clip = this.clip(name); if (!clip) return;
    if (this.cur) { this.cur.out = true; }
    // a manifest 'full' clip owns the legs only while standing (05 §5.3: its legs come in through fullA below); the
    // movement kinds (dash, charge) own them always
    const full = !!spec.full;
    const a = this.action(name, full ? 'full' : 'upper');
    a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.play();
    // fit the clip into roughly the requested time (attacks follow the swing timer)
    const len = clip.full.duration;
    const want = Math.max(dur, 0.25);
    // Tripo attack animations are already cut to one attack and play at their natural speed (real-world timing)
    const natural = CLIPS[base]?.speed;
    const ts = natural || Math.max(0.8, Math.min(2.4, len / Math.max(want, len * 0.45)));
    const I = IMPACT[base];
    let t0 = 0, pre = 0, lead = 0;
    if (I !== undefined && natural) {
      // Tripo attacks: the whole wind-up is shown, sped up (≤ 2.2×) so the blow lands at hitAt; strike, follow-through
      // and recovery then run at natural speed. A ranged shot leaves at the click, so its release is played a moment
      // after it (RANGED_LEAD) — the bolt and the flick read as one motion.
      lead = hitAt !== undefined ? hitAt : (kind === 'attack' ? RANGED_LEAD : STRIKE_LEAD);
      const ws = Math.min(ability && hitAt !== undefined ? 2.0 : 2.2, Math.max(ts, I / lead)); // an R1 ability strike: ≤ 2.0× (05 §6)
      t0 = Math.max(0, I - lead * ws); pre = ws;
    } else if (I !== undefined) {
      lead = hitAt !== undefined ? hitAt : STRIKE_LEAD;
      if (I / ts > lead) t0 = I - lead * ts;               // long wind-up: start part-way into it
      else if (I / ts < lead - 0.02) pre = I / lead;       // short wind-up: play it slower up to the blow
    }
    a.time = t0; a.timeScale = pre || ts;
    const fullA = full ? null : this.action(name, 'full');
    if (fullA) { fullA.reset(); fullA.setLoop(THREE.LoopOnce, 1); fullA.clampWhenFinished = true; fullA.time = t0; fullA.timeScale = a.timeScale; fullA.play(); }
    this.prevAct = this.cur;
    this.cur = { kind, name, id: base, t: 0, len: pre ? lead + (len - I) / ts : (len - t0) / ts, a, fullA, full, legs: full, w: 0, ts, pre: pre ? lead : 0,
      strikeT: I !== undefined ? lead : null, r1: !!(ability && hitAt !== undefined && I !== undefined) }; // strikeT: s from now to its strike / release
    if (R1_PLAY.stopGuard && this.cur.strikeT != null) this.stopT = 0; // (a timed wind-up starts unfrozen)
    if (this.bow) { this.cur.bowEv = bowEvents(base, I ?? null, kind === 'attack'); this.cur.bowRel = this.cur.bowEv?.release ?? null; } // bow.js: draw / release markers
    if (this.gun) { this.cur.gunEv = gunEvents(base, I ?? null, kind === 'attack'); this.cur.gunRel = this.cur.gunEv?.release ?? null; } // gun.js: the shot (an rf clip's release, else the impact)
    this.act = this.cur;
    // the hand whose weapon tip the trails / VFX follow: the clip's own (manifest hand, attacks.json hand), else the side
    this.lastSide = m ? (m.hand === 'l' ? 1 : 0) : ATTACK_ANIMS[base] ? (ATTACK_ANIMS[base].hand === 'l' ? 1 : 0) : side;
  }

  // Play manifest clip `name` as the one-shot action (05 §5.3). o.legs: it owns the legs even while moving (dashes,
  // charges, leaps, heavy reactions; a full clip without it takes the legs only while standing); o.loop: held until the
  // next clip replaces it (a charge's travel); o.ts: playback rate; o.then: called when it ends (a chain: start → loop);
  // o.fadeOut: 0 for a chain link (the next clip takes over at full weight).
  playClip(name, o = {}) {
    const clip = !this.waiting && this.clip(name); if (!clip || this.deadT > 0) return null;
    const m = clipMeta(name), full = m ? m.layer !== 'upper' && m.layer !== 'additive' : true, legs = !!o.legs && full;
    if (this.cur) this.cur.out = true;
    const mk = a => { a.reset(); a.setLoop(o.loop ? THREE.LoopRepeat : THREE.LoopOnce, o.loop ? Infinity : 1); a.clampWhenFinished = true; a.timeScale = o.ts || 1; a.time = o.t0 || 0; a.play(); return a; };
    const a = mk(this.action(name, legs ? 'full' : 'upper'));
    const fullA = full && !legs ? mk(this.action(name, 'full')) : null; // standing: the clip's own legs (stillFull)
    this.prevAct = this.cur;
    this.cur = { kind: o.kind || 'clip', name, id: name, t: 0, len: o.loop ? (o.max ?? Infinity) : (clip.full.duration - (o.t0 || 0)) / (o.ts || 1),
      a, fullA, full: legs, legs, w: o.fadeIn === 0 ? 1 : 0, ts: o.ts || 1, pre: 0, then: o.then || null, fadeIn: o.fadeIn, fadeOut: o.fadeOut };
    this.act = this.cur;
    this.groundCurve(name);
    return this.cur;
  }
  endAction() { if (this.cur) { this.cur.out = true; this.cur.then = null; } this.move = null; }

  // A dash / charge / leap of ability `ab` began (the sim's `dash` event; dur: the dash's length in s when known).
  // Plays its own clips (05 §6): a dash at rate clip / dur, a charge or leap start → loop until dashEnd. false: none
  // shipped (world.js plays today's Roll / Shield_Dash).
  dashAnim(ab, dur) {
    if (this.waiting) return true;
    const o = this.abOwn(ab); if (!o || this.deadT > 0) return false;
    const seq = o.charge.some(Boolean) ? o.charge : o.leap.some(Boolean) ? o.leap : null;
    if (seq) {
      const [s, l, h] = seq; if (!l && !s) return false;
      this.move = { kind: seq === o.charge ? 'charge' : 'leap', end: h || null, t: this.time };
      const hold = () => (l ? this.playClip(l, { legs: true, loop: true, max: 2.5, fadeIn: 0.06 }) : null);
      if (s) this.playClip(s, { legs: true, fadeOut: 0, then: hold }); else hold();
      return true;
    }
    if (!o.release) return false;
    const len = this.clip(o.release)?.full.duration || 0.3;
    this.playClip(o.release, { legs: true, ts: dur > 0 ? Math.max(0.5, Math.min(2.5, len / dur)) : 1, fadeIn: 0.05 });
    this.move = { kind: 'dash', t: this.time };
    return true;
  }
  // the sim's dashEnd: a charge hits, a leap lands (its strike 0.06 s later, where the landing VFX fires)
  dashEnd() {
    const M = this.move; this.move = null; if (!M) return;
    if (M.kind === 'leap') this.leapEndT = this.time;
    if (M.end) this.playClip(M.end, { legs: true, fadeIn: 0.05 });
    else if (this.cur && this.cur.len === Infinity) this.cur.len = this.cur.t + 0.15; // no hit clip: the loop fades out
  }
  // cast interrupted / fizzled (05 §6): the hands fly apart (the pre-loop stops with the cast)
  interrupted() { if (this.waiting) return; const n = this.X('cm_interrupt'); if (n && !this.deadT) this.playClip(n, { kind: 'interrupt' }); }
  silenced() { if (this.waiting) return; const n = this.X('cm_silence_add'); if (n && !this.deadT) this.playAdditive(n); }
  // the blow that hit this champion last (world.js, from the sim's dmg event): its direction and size choose the
  // reaction and, if it kills, the death (05 §4.2)
  blow(info) { this.lastBlow = { ...info, t: this.time }; }
  hitAddOn() { return !this.waiting && !!this.X('cm_hit_add'); }
  die() {
    this.endAction(); this.tr = null; this.cc = null;
    for (const s of this.adds || []) { s.len = 0; s.w = 0; s.a.setEffectiveWeight(0); }
    const b = this.lastBlow && this.time - this.lastBlow.t < 2 ? this.lastBlow : null;
    this.deathName = this.R(b && b.crit ? 'cm_death_heavy' : b && b.back ? 'cm_death_back' : 'cm_death_front') || 'Death01';
  }

  // strength: 2 = a crit (today's knockback); info (world.js): { back, heavy, crit, tick }
  hit(strength = 1, info = null) {
    if (this.deadT > 0 || this.iced) return; // iced (Freezing Trap): no flinch clip, no jolt — the pose holds
    if (info && info.tick) return; // DoT / HoT / zone ticks: no body reaction (05 §6)
    if (this.form) this.form.hit(strength); // the form flinches too (additive, also during its attacks)
    if (this.waiting) return;
    this.hitT = 0.3; this.hitBig = strength >= 2 ? 1 : 0;
    if (!this.cur || this.cur.kind === 'hit') {
      const heavy = (info ? info.heavy : strength >= 2) && this.X('cm_hit_heavy');
      if (heavy) { this.playClip(heavy, { kind: 'hit', legs: true }); return; }
      const back = info && info.back ? this.X('cm_hit_back') : null;
      const base = back || (strength >= 2 ? 'Hit_Knockback' : MANIFEST_CLIPS.cm_hit_front ? 'cm_hit_front' : Math.random() < 0.5 ? 'Hit_Chest' : 'Hit_Head');
      if (MANIFEST_CLIPS[base] && clipMeta(base).layer === 'additive') { this.playAdditive(base, 1.4); return; }
      // a shield / tome / relic stays in guard through a manifest flinch (its elbow bend would push the forearm into the shield)
      const name = MANIFEST_CLIPS[base] && this.offHand ? base + '|offL' : base;
      const a = this.action(name, 'upper'); if (!a) return;
      a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.timeScale = 1.4; a.play();
      if (this.cur) this.cur.out = true;
      this.cur = { kind: 'hit', name, t: 0, len: this.clip(name).full.duration / 1.4, a, fullA: null, full: false, w: 0 };
    } else if (MANIFEST_CLIPS.cm_hit_add && clipMeta('cm_hit_add').layer === 'additive') this.playAdditive('cm_hit_add'); // 05 §4.2: a jolt on top of the action (else swallowed)
  }

  hitStop(t) { const k = this.cur; if (R1_PLAY.stopGuard && k && !k.out && k.strikeT != null && k.t < k.strikeT - 0.04) return; this.stopT = Math.max(this.stopT || 0, t); } // (R1_PLAY)
  hasAbilityClip(ab) { return !this.waiting && !!this.abOwn(ab)?.release; } // this ability's own clip has shipped (world.js)
  flash(k = 1) { if (this.form) this.form.flash(k); if (this.flashMats && this.opacity > 0.9) this.flashK = Math.max(this.flashK || 0, k); }

  setOpacity(a) {
    if (Math.abs(a - this.opacity) < 0.01) return;
    this.opacity = a;
    // armor materials are shared by every champion: the first fade gives this champion its own copies
    if (a < 0.999 && !this.privateMats) {
      this.privateMats = true; const map = new Map();
      this.root.traverse(o => {
        if (!o.material || Array.isArray(o.material) || !o.material.userData.shared) return;
        let c = map.get(o.material);
        if (!c) { const s = o.material; c = s.clone(); c.userData.shared = false; c.userData.baseOpacity = s.userData.baseOpacity ?? s.opacity; c.userData.baseTransparent = s.userData.baseTransparent ?? s.transparent; map.set(s, c); }
        o.material = c;
      });
      this.materials = this.materials.map(m => map.get(m) || m);
    }
    for (const m of this.materials) {
      const tr = a < 0.999 || !!m.userData.baseTransparent;
      if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } // three r170 compiles opaque materials with alpha forced to 1
      m.opacity = m.userData.baseOpacity * a;
      m.depthWrite = a > 0.99 && !m.userData.baseTransparent;
    }
    if (this.form) this.form.setOpacity(a); // a druid form fades with the champion
    this.showRoot();
  }

  // st: { speed, v (m/s), back, strafe, moveAng (movement − facing, rad, + = left), yaw, y, vy, air, wantMove (a move key
  //       is held: root struggle), casting, castProgress, castAb, stunned, disoriented, dead, victory, defeat, tempest,
  //       buffs, form, tree }
  update(dt, st = {}) {
    if (this.waiting) { this.idleShell(dt, st); return; }
    if (!this.shown) this.showRoot();
    // Druid shapeshift (cat / bear) and Tree of Life: forms.js swaps the humanoid for the form's model (cover burst,
    // shift-in) and runs the form's own state machine; it takes this.stopT's hit-stop slow-down like the body below
    const fk = st.tree ? 'tree' : (st.form || null);
    if (fk || this.form) (this.form ||= new FormController(this)).update(dt, st, fk);
    this.time += dt;
    // hit flash: a short warm glow on the body when a blow lands on this champion
    if (this.flashK > 0) { this.flashK = Math.max(0, this.flashK - dt * 5.5); const k = this.flashK * this.flashK * 0.42; for (const m of this.flashMats || []) m.emissive.setRGB(k, k * 0.82, k * 0.62); }
    // hit-stop: the body holds for a few frames on the moment its weapon connects
    if (this.stopT > 0) { this.stopT -= dt; dt *= 0.06; }
    const speed = st.speed || 0, dying = !!st.dead, buffs = st.buffs || NONE;
    // frozen solid (Freezing Trap, 05 §4.2 cm_frozen): no clip — the pose holds where it is; a frost root holds the legs
    const frozen = !dying && buffNamed(buffs, FROZEN_SOLID);
    if (frozen) dt = 0;
    this.iced = frozen; // (hit(): the block of ice holds the pose)
    const legsFrozen = !dying && !frozen && buffNamed(buffs, FROZEN_ROOT, 'root');
    // death (05 §6): every other action stops on the first dead frame and deadT runs (no flinch overlays the fall)
    if (dying) { if (!(this.deadT > 0)) this.die(); this.deadT += Math.max(dt, 1e-4); }
    else if (this.deadT > 0) { this.deadT = 0; this.deathName = null; }
    // cast clips (st.castAb = the ability being cast, 05 §6): the start plays as a one-shot, the loop replaces the cast
    // pose (standing: the whole body); without its own clips the stance's <set>_pre_start / _pre_loop
    if ((st.castAb || null) !== (this.castAb || null)) {
      this.castAb = st.castAb || null;
      const cc = this.castClips(this.castAb);
      this.castLoop = cc.loop;
      if (cc.start && cc.loop) this.play('caststart', 0.3, undefined, this.castAb);
    }
    // ---- air (05 §4.1): take-off, airborne, landing — a leap is an action of its own (dashAnim)
    const air = !!st.air && !dying;
    const leaping = !!(this.move && this.move.kind === 'leap') || this.time - (this.leapEndT ?? -9) < 0.3;
    if (air) {
      if (!this.inAir) {
        this.inAir = true; this.airT = 0; this.peakY = st.y ?? 0;
        const js = !leaping && (st.vy ?? 0) > 1 && this.X('cm_jump_start'); if (js) this.transient(js, true);
      }
      this.airT += dt; if (st.y !== undefined) this.peakY = Math.max(this.peakY, st.y);
    } else if (this.inAir) {
      this.inAir = false;
      const fallH = (this.peakY ?? 0) - (st.y ?? this.peakY ?? 0);
      if (!leaping && !dying) {
        const hv = fallH > HEAVY_FALL && this.X('cm_land_heavy'), ld = !hv && this.airT > 0.2 && speed < WALK_BELOW && this.X('cm_land');
        if (hv) this.playClip(hv, { legs: true, kind: 'land' }); else if (ld) this.transient(ld);
      }
    }
    // ---- standing turn (05 §4.1): the feet shuffle round when the facing swings more than TURN_AT
    const standing = !dying && !air && speed <= 0.08 && !st.victory && !st.defeat && !st.tempest;
    if (standing && st.yaw !== undefined && this.turnRef !== undefined) {
      const d = wrapA(st.yaw - this.turnRef);
      if (Math.abs(d) > TURN_AT) { const tn = !this.tr && this.X(d > 0 ? 'cm_turn_l' : 'cm_turn_r'); this.turnRef = st.yaw; if (tn) this.transient(tn); }
    } else this.turnRef = st.yaw;
    if (this.tr) { const T = this.tr; T.t += dt; if (T.t >= T.len || T.air !== air || dying || (!T.air && speed > (T.turn ? 0.08 : WALK_BELOW))) this.tr = null; }
    // ---- crowd control with its own clips (knockdown → down → getup, stun, disorient, root struggle)
    const ccp = dying || frozen ? null : this.ccPose(dt, st, buffs);

    // ---- choose the locomotion / pose clips
    const set = this.liveSet, upStance = set || this.look.carry ? this.idle : null; // (look.carry: the look's idle arms)
    // stealthed (Fade): the stance's sneak idle / crouch walk once they ship (dg_stealth_idle / _walk)
    const sneak = set && buffs.some(b => b.type === 'stealth') ? this.X(set + '_stealth_idle') : null, sneakW = sneak && this.X(set + '_stealth_walk');
    let P;
    if (dying) P = { members: [[this.deathName || 'Death01', 1, 1]], once: true, fade: 0.15 };
    else if (ccp) P = ccp;
    else if (st.victory) { const v = set && this.X(set + '_victory'); P = v ? { members: [[v, 1, 1]], once: true, fade: 0.25 } : { members: [[this.cls === 'warrior' ? 'Sword_Idle' : 'Dance_Loop', 1, 1]] }; }
    else if (st.defeat && this.X('cm_defeat')) P = { members: [[this.X('cm_defeat'), 1, 1]], once: true, fade: 0.3 };
    else if (st.tempest) { const w = this.whirl(buffs); P = w ? { members: [[w, 1, 1]], fade: 0.12 } : { members: [['Sword_Regular_Combo', 1, 1.6]] }; }
    else if (this.tr) P = { members: [[this.tr.name, 1, 1]], once: true, fade: 0.08, up: clipMeta(this.tr.name)?.layer === 'lower' ? upStance : null };
    else if (air) { const ja = this.R('cm_jump_air'), fa = this.R('cm_fall'), n = (this.airT >= FALL_AFTER && fa) || ja || fa; P = n ? { members: [[n, 1, 1]], fade: 0.15, up: upStance } : { members: [['Jump_Loop', 1, 1]], up: set ? null : upStance }; }
    else if (speed > 0.08) P = sneakW ? { members: [[sneakW, 1, this.strideRate(sneakW, st.v) ?? Math.max(0.55, speed)]], up: sneak } : this.movePose(st, speed);
    else if (st.casting) P = { members: [[this.castLoop || this.look.castPose || 'Spell_Simple_Idle_Loop', 1, 1]] };
    else P = { members: [[sneak || this.idle, 1, 1]] };
    this.whirlOn = !!st.tempest && !dying && !ccp && P.members[0][0] !== 'Sword_Regular_Combo';
    if (speed <= 0.08 || air || dying) this.dirSet = false;
    P.fade ??= dying ? 0.15 : 0.2;
    this.locoTo(P);

    // ---- one-shot layer
    const c = this.cur;
    let actW = 0;
    if (c) {
      c.t += dt;
      if (c.pre && c.t >= c.pre) { c.a.timeScale = c.ts; if (c.fullA) c.fullA.timeScale = c.ts; c.pre = 0; } // slowed wind-up is over: follow through at full speed
      const fadeIn = c.fadeIn ?? 0.08, fadeOut = c.fadeOut ?? Math.min(0.2, c.len * 0.35);
      c.w = c.out ? Math.max(0, c.w - dt / 0.12) : fadeIn > 0 && c.t < fadeIn ? c.t / fadeIn : fadeOut > 0 && c.t > c.len - fadeOut ? Math.max(0, (c.len - c.t) / fadeOut) : 1;
      if (c.t >= c.len || (c.out && c.w <= 0)) {
        const next = !c.out && c.then; c.then = null;
        if (this.cur === c) { this.cur = null; this.act = null; }
        if (next) next(); // a chain (charge start → loop): the next link fades in while this one fades out as prevAct
        if (next && this.cur && this.cur !== c) { this.prevAct = c; c.w = 1; }
        else { c.a.setEffectiveWeight(0); c.fullA && c.fullA.setEffectiveWeight(0); }
        if (c.fullA) c.fullA.setEffectiveWeight(0);
      } else actW = c.w;
    }
    // R1: a basic swing that waited for an ability's strike (play) starts once it has struck, timed to its own blow
    if (this.queued) { const q = this.queued, k = this.cur; if (!k || k.out || !k.r1 || k.t >= k.strikeT) { this.queued = null; const left = q.hitAt !== undefined ? q.hitAt - (this.time - q.at) : undefined; if (!dying && !frozen && !ccp && !st.stunned && !(left < -0.15)) { this.play('attack', q.dur, left !== undefined ? Math.max(0.04, left) : undefined); if (this.cur && this.cur !== k) this.cur.t += dt; } } } // (as if pressed at this frame's start, like an event)
    const C = this.cur;
    if (C !== c) actW = C ? C.w : 0;
    if (this.prevAct && this.prevAct !== C) { const p = this.prevAct; p.w = Math.max(0, p.w - dt / 0.1); p.a.setEffectiveWeight(p.w); p.fullA && p.fullA.setEffectiveWeight(0); if (p.w <= 0) this.prevAct = null; }
    // casting holds the spell pose on the upper body even while moving
    const castPose = this.castLoop || this.look.castPose || 'Spell_Simple_Idle_Loop';
    const castW = st.casting && !dying && this.loco.name !== castPose ? 1 : 0;
    const castA = this.action(castPose, 'upper');
    this.castW = (this.castW || 0) + (castW - (this.castW || 0)) * Math.min(1, dt * 10);

    // ---- weights: the locomotion clips fade toward their targets; an action takes the upper body (and the legs while
    // standing, through its full-body copy, or always: dashes, charges, heavy reactions); the cast pose the upper body
    const step = this.fadeDur > 0 ? dt / this.fadeDur : 1;
    let sum = 0;
    for (const [n, e] of this.lw) { e.w += Math.max(-step, Math.min(step, e.tgt - e.w)); if (e.w <= 1e-4 && e.tgt <= 0) this.lw.delete(n); else sum += e.w; }
    sum = sum || 1;
    if (this.loco.fade < 1) this.loco.fade = Math.min(1, this.loco.fade + step);
    const stillFull = !!(C && !C.legs && C.fullA && speed < 0.08 && !air && !dying); // standing: let the action drive the legs too
    const lowerK = C && (C.legs || stillFull) ? 1 - actW : 1, upperK = (1 - actW) * (1 - this.castW);
    const Wt = this._wt || (this._wt = new Map()); Wt.clear();
    const add = (k, w) => { if (w > 0) Wt.set(k, (Wt.get(k) || 0) + w); };
    for (const e of this.lw.values()) { const w = e.w / sum; add(e.name + ':lower', w * lowerK); add((e.up || e.name) + ':upper', w * upperK); }
    add(castPose + ':upper', this.castW * (1 - actW));
    const P0 = this.prevAct;
    for (const [key, a] of Object.entries(this.actions)) {
      if (C && (a === C.a || a === C.fullA)) continue;
      if (P0 && a === P0.a) continue;
      if (a.blendMode === THREE.AdditiveAnimationBlendMode) continue; // additive one-shots: weighted below
      a.setEffectiveWeight(Wt.get(key) || 0);
    }
    if (C) { C.a.setEffectiveWeight(actW); if (C.fullA) C.fullA.setEffectiveWeight(stillFull ? actW * 0.999 : 0); }
    // locomotion rates; a direction blend's members share one phase (left foot down at 0), set here, not advanced by
    // the mixer; a stance's run arms follow their legs' phase
    let dph = 0;
    for (const e of this.lw.values()) if (e.sync) dph += (e.w / sum) * e.rate / this.clip(e.name).full.duration;
    if (dph) { this.phase = (this.phase + dph * dt) % 1; if (this.phase < 0) this.phase += 1; }
    for (const e of this.lw.values()) {
      const d = this.clip(e.name).full.duration;
      for (const part of ['lower', 'upper']) {
        const a = this.actions[e.name + ':' + part]; if (!a) continue;
        if (e.sync) { a.timeScale = 0; a.time = this.phase * d; } else a.timeScale = part === 'lower' && legsFrozen ? 0 : e.rate;
      }
      if (e.up && clipMeta(e.up.split('|')[0])?.layer === 'upper') {
        const ua = this.actions[e.up + ':upper'], lo = this.actions[e.name + ':lower'];
        if (ua && lo) { ua.timeScale = 0; const u = lo.time / d; ua.time = (u - Math.floor(u)) * this.clip(e.up).full.duration; }
      }
    }
    if (this.adds) for (let i = 0; i < this.adds.length; i++) { // additive one-shots on top (playAdditive)
      const s = this.adds[i]; if (!(s.len > 0)) continue;
      s.t += dt;
      if (dying || s.t >= s.len) { s.len = 0; s.w = 0; } else s.w = Math.min(1, s.t / 0.05, (s.len - s.t) / 0.1);
      s.a.setEffectiveWeight(s.w);
    }
    if (this.layerSaved) for (const S of this.layerSaved) S.node.quaternion.copy(S.q); // hand layer: back to the animated values
    this.mixer.update(dt);
    // lying / kneeling clips: lift the body so nothing goes through the floor (05 QA: Tripo keeps the pelvis 2–6 cm up)
    let lift = 0;
    for (const e of this.lw.values()) { const g = this.groundCurve(e.name); if (g) lift += (e.w / sum) * this.liftAt(g, this.actions[e.name + ':lower']?.time || 0); }
    if (C && (C.legs || stillFull)) { const g = this.groundCurve(C.id); if (g) lift += actW * this.liftAt(g, C.a.time); }
    this.groundLift = lift;
    // weapons turn in the fist (see fistWeapons) by the grip of the clips that move the arms: the locomotion clips' (a
    // stance's / carry's arms over the legs: that clip's), blended by their weights, then the action fading in (or out) over
    // them. A clip's grip: the look's own (clipGrip: library clips too), else its manifest grip (per champion), else
    // attacks.json's, else 'fist' for a Tripo clip and the idle hold for a library one; per hand { r, l } (a missing hand:
    // 'fist'); 'idle', 'palm', 'palmRev', or a manifest mode / [z, y, x] ° turned from the fist grip (gripQuat, as on a
    // socket: 'rev' is the old revQ). The weapon turns toward it at most π per 0.12 s (as turnGrips): a clip change never
    // flips the blade through the body in one frame.
    if (this.fistWeapons) {
      const who = v => (v && typeof v === 'object' && !Array.isArray(v) && !('r' in v || 'l' in v) ? v[this.cls + ':' + this.spec] ?? v[this.cls] ?? v.default ?? null : v);
      const gripOf = n => { const id = n && n.split('|')[0]; if (!id) return null; const own = this.look.clipGrip?.[id]; if (own !== undefined) return own; return CLIPS[id]?.src === 'tripo' ? who(clipMeta(id)?.grip ?? ATTACK_ANIMS[id]?.grip ?? null) || 'fist' : null; };
      const a = gripOf(C?.name) ? C : gripOf(this.prevAct?.name) ? this.prevAct : null, am = a && gripOf(a.name), aw = a === C ? actW : a ? a.w : 0;
      const step = (Math.max(dt, 0) / 0.12) * Math.PI;
      for (const wp of this.fistWeapons) {
        const U = wp.userData, T = (m, q) => { const h = m && typeof m === 'object' && !Array.isArray(m) ? m[U.side] ?? 'fist' : m; return q.copy(!h || h === 'idle' ? U.idleQ : h === 'palm' ? U.palmQ : h === 'palmRev' ? U.palmRevQ : _fwT.copy(U.fistQ).multiply(gripQuat(h))); };
        let acc = 0;
        for (const e of this.lw.values()) { if (!(e.w > 0)) continue; T(gripOf(e.up || e.name), _fwB); acc += e.w; if (acc === e.w) _fwQ.copy(_fwB); else _fwQ.slerp(_fwB, e.w / acc); }
        if (!acc) _fwQ.copy(U.idleQ);
        if (am) _fwQ.slerp(T(am, _fwB), aw);
        else if (this.adds) for (const s of this.adds) { const g = s.w > 0 && this.look.clipGrip?.[s.a.getClip().name.replace(/_U$/, '')]; if (g) _fwQ.slerp(T(g, _fwB), s.w); } // an additive jolt's own grip (the look's only), by its weight
        wp.quaternion.rotateTowards(_fwQ, step);
      }
    }
    // hand layer (assembled champions: fingers on the merged items, shield wrist lock; two-hand IK): after the weapons'
    // turn in the fist above, so the IK reads grip2 where the weapon is this frame
    if (this.ik) this.ik.want = this.ikWant(C, actW, castPose, castA);
    if (this.layerSaved) this.handLayer(dt, true);

    // ---- procedural layers on top of the animation
    const b = this.bones, cck = ccp ? ccp.cc : null;
    if (st.tempest && !this.whirlOn) this.body.rotation.y += dt * 16; else this.body.rotation.y += (this.strafeYaw(st) - this.body.rotation.y) * Math.min(1, dt * 10);
    // stun / disorient: today's procedural daze, unless their own clip plays (or the trap holds the pose)
    if (st.stunned && !dying && !frozen && cck !== 'kd' && cck !== 'stun') { this.addRot(b.Head, 0.45 + Math.sin(this.time * 3) * 0.12, 0, Math.sin(this.time * 2) * 0.2); this.addRot(b.spine_03, 0.25, 0, 0); }
    if (st.disoriented && !dying && !frozen && cck !== 'dis') { this.addRot(b.Head, -0.2, Math.sin(this.time * 2.4) * 0.5, 0); this.addRot(b.spine_02, 0, Math.sin(this.time * 2.4) * 0.25, 0); }
    // (frozen: dt is 0 — the jolt would add up on the held pose every frame)
    if (this.hitT > 0 && !frozen) { this.hitT -= dt; const k = Math.max(0, this.hitT / 0.3); this.addRot(b.spine_02, -0.25 * k * (1 + this.hitBig), 0, 0); }
    if (st.casting && b.hand_r) { this.addRot(b.spine_03, -0.05, 0, 0); }
    // orcs, trolls, undead and bull-folk lean into the world; the head stays level. Jungle trolls stoop the most:
    // a deep rounded back, head thrust forward and a loose crouch in the knees.
    // The silverback gorilla (look.hunch / look.knee) leans further still, on bent knees.
    const troll = this.race === 'troll';
    const hunch = this.look.hunch ?? this.raceDef.hunch * (troll ? 1.7 : 1);
    if (hunch && !dying) { this.addRot(b.spine_02, hunch * 0.45, 0, 0); this.addRot(b.spine_03, hunch * 0.55, 0, 0); this.addRot(b.neck_01, -hunch * 0.6, 0, 0); this.addRot(b.Head, -hunch * 0.35, 0, 0); }
    if (this.baseY === undefined) this.baseY = this.body.position.y;
    const knee = this.look.knee ?? (troll ? TROLL_KNEE : 0);
    const crouch = knee && !dying && !st.air;
    this.body.position.y = this.baseY - (crouch ? 0.2 * -knee * this.look.scale : 0) + this.groundLift; // keep the feet on the ground
    if (crouch) { const k = knee; this.addRot(b.thigh_l, k, 0, 0); this.addRot(b.thigh_r, k, 0, 0); this.addRot(b.calf_l, -k * 1.6, 0, 0); this.addRot(b.calf_r, -k * 1.6, 0, 0); this.addRot(b.foot_l, k * 0.6, 0, 0); this.addRot(b.foot_r, k * 0.6, 0, 0); }
    // the correction layer (aimfix.js): cast strain, the aimed item / staff upright / staff carry, look-at — on the final
    // spine, before the bow / gun (their own head and chest turns win while they draw / aim)
    if (this.fix) this.fix.update(dt, st);
    // a two-hander standing (twohand.js): both hands on the haft in guard, the right fist low by the pommel
    if (this.th2) this.th2.update(dt, st);
    // a rigged bow (bow.js): the draw — procedural (chest side-on, both arms by IK, aimed on the final spine after the
    // hunch and strafe yaw above) or a clip's own — then the string, limbs and arrow; picks the right hand's pose
    if (this.bow) this.bow.update(dt, st);
    // a gun (gun.js): shouldered, aimed and fired on top of the clip (or an rf clip's stock kept on the shoulder), on the
    // final spine as the bow
    if (this.gun) this.gun.update(dt, st);
    // props
    const T = this.time;
    for (const w of Object.values(this.weapons)) {
      if (w.userData.pulse) w.userData.pulse.scale.setScalar(1 + Math.sin(T * 4) * 0.12 + (st.casting ? 0.7 : 0));
      if (w.userData.crystal) w.userData.crystal.rotation.y += dt * 1.5;
      if (w.userData.spin) { w.userData.spin.rotation.y += dt * 1.8; w.userData.spin.rotation.z = Math.sin(T * 0.7) * 0.3; }
      if (w.userData.drop) w.userData.drop.position.y = 0.4 - ((T * 0.6) % 1) * 0.12;
      if (w.userData.fire) w.scale.setScalar(0.85 + Math.sin(T * 13) * 0.12 + Math.sin(T * 7) * 0.08);
    }
    if (this.halo) this.halo.rotation.z += dt * 0.6;
    if (this.armor) this.armor.update(dt, st, this.time);
  }

  // a lower-body one-shot over the stance (turn, land, jump start): plays as the locomotion clip until it ends
  transient(name, airborne = false) { const c = this.clip(name); if (c) this.tr = { name, t: 0, len: c.full.duration, air: airborne, turn: /_turn_/.test(name) }; }
  // the moving pose (05 §4.1 / §5.1): walk below WALK_BELOW, run, sprint above SPRINT_ABOVE (stride-matched rates), and —
  // once cm_strafe_l / _r and cm_run_back have all shipped — an 8-direction blend by the movement's angle to the facing
  // (forward ≤ 30°, strafe 60–120°, back ≥ 150°, linear between). Until then today's run: forward, or played backwards
  // for a backpedal, the body turned while strafing (strafeYaw). The stance's run / sprint arms (<set>_run_up, _sprint_up)
  // play over the legs once they ship.
  movePose(st, speed) {
    const set = this.liveSet, v = st.v, walkLook = !!this.look.walk;
    const wk = !walkLook && this.X('cm_walk'), spr = !walkLook && this.X('cm_sprint');
    // the run's legs: the long-stride take (cm_sprint, 2.92 m a loop) — cm_run's 1.89 m stride turned the legs at
    // 7 steps / s at a class's run speed (6.8–7.8 m/s); cm_run stays for a champion without it
    const run = this.look.walk || spr || resolveClip('cm_run', has, new Set(), this.on) || 'Jog_Fwd_Loop';
    // (a clip with manifest offL keeps the shield / tome / relic arm in guard, as the attacks do: '<clip>|offL')
    const offUp = n => (n && this.offHand && clipMeta(n)?.offL ? n + '|offL' : n);
    const runUp = set ? offUp(this.X(set + '_run_up')) : this.look.carry ? this.idle : null, sprUp = set ? offUp(this.X(set + '_sprint_up')) : null;
    const a = Math.abs(st.moveAng || 0), ahead = a < Math.PI / 3, sprinting = speed > SPRINT_ABOVE;
    const rateOf = n => this.strideRate(n, v) ?? Math.max(0.55, speed);
    const sL = !walkLook && this.X('cm_strafe_l'), sR = sL && this.X('cm_strafe_r'), bk = sR && this.X('cm_run_back');
    if (bk && MANIFEST_CLIPS[run]) {
      this.dirSet = true;
      const D = Math.PI / 6, k = x => Math.max(0, Math.min(1, x));
      const wf = a <= 2 * D ? 1 - k((a - D) / D) : 0, wb = a >= 4 * D ? k((a - 4 * D) / D) : 0, ws = 1 - wf - wb;
      const f = sprinting && spr ? spr : speed < WALK_BELOW && wk ? wk : run, side = (st.moveAng || 0) > 0 ? sL : sR;
      const members = [[f, wf, sprinting && f === spr ? this.strideRate(f, v, SPRINT_RATE_MAX) ?? speed / 1.3 : rateOf(f)], [side, ws, rateOf(side)], [bk, wb, rateOf(bk)]].filter(m => m[1] > 1e-3);
      return { members, sync: true, up: f === wk ? upOrNull((set || this.look.carry) && this.idle) : (sprinting && sprUp) || runUp || null };
    }
    this.dirSet = false;
    if (sprinting) return spr && ahead ? { members: [[spr, 1, this.strideRate(spr, v, SPRINT_RATE_MAX) ?? speed / 1.3]], up: sprUp || runUp || null } : { members: [['Sprint_Loop', 1, speed / 1.3]], up: sprUp || runUp || null };
    if (wk && speed < WALK_BELOW && !st.back && ahead) return { members: [[wk, 1, rateOf(wk)]], up: upOrNull((set || this.look.carry) && this.idle) };
    const sr = this.strideRate(run, v);
    return { members: [[run, 1, (sr ?? Math.max(0.55, speed)) * (st.back ? -0.85 : 1)]], up: runUp || null };
  }
  // a manifest run clip's playback rate = ground speed / (stride × height / 1.95) (the feet don't slide; capped: a
  // short-strided clip on a fast champion would spin its legs, it slides a little instead); null: no stride / speed
  strideRate(name, v, max = RUN_RATE_MAX) {
    const rm = clipMeta(name); if (!rm?.stride || !v) return null;
    const h = 1.865 * (this.look.scale || 1) * (RACE_HEIGHT[this.race] || 1);
    return Math.min(max, Math.max(0.55, v * this.clip(name).full.duration / (rm.stride * h / 1.95)));
  }
  // the spin clip of the tempest buff's ability (Steel Tempest / Bladestorm: `abilities[id].loop`), null until it ships
  whirl(buffs) {
    for (const b of buffs) if (b.type === 'tempest') { const o = this.abOwn(TEMPEST_AB[b.name] || 'steel_tempest'); return o && o.loop && this.clip(o.loop) ? o.loop : null; }
    return null;
  }
  // Crowd control with its own clips (05 §4.2, §6) → a locomotion pose, or null (no CC, or none of its clips has
  // shipped: today's procedural daze plays over the idle). Knockdown stuns (KNOCKDOWN names): cm_knockdown → cm_down_loop
  // → cm_getup, which starts when the stun has its length left; stun: cm_stun_start → cm_stun_loop; disorient (not the
  // Freezing Trap: frozen): cm_disorient_loop; rooted and pushing a move key: cm_root_struggle on the legs. A CC that
  // plays its own clip ends the action that was playing.
  ccPose(dt, st, buffs) {
    let kind = null, left = 0;
    for (const b of buffs) if (b.type === 'stun') { left = Math.max(left, b.t || 0); kind = KNOCKDOWN.has(b.name) ? 'kd' : kind || 'stun'; }
    if (!kind && buffs.some(b => b.type === 'disorient' && b.name !== FROZEN_SOLID)) kind = 'dis';
    if (!kind && st.wantMove && buffs.some(b => b.type === 'root' && b.name !== FROZEN_ROOT)) kind = 'root';
    const S = this.cc || (this.cc = { kind: null, t: 0, ph: 0 });
    if (kind !== S.kind) { S.kind = kind; S.t = 0; S.ph = 0; S.acted = false; }
    if (!kind) return null;
    S.t += dt;
    const len = n => (n ? this.clip(n).full.duration : 0);
    const once = (n, fade) => ({ members: [[n, 1, 1]], once: true, fade }), loop = (n, fade) => ({ members: [[n, 1, 1]], fade });
    let P = null;
    if (kind === 'kd') {
      const K = this.R('cm_knockdown'), D = this.R('cm_down_loop'), G = this.R('cm_getup');
      if (!K && !D) return null;
      if (S.ph === 0 && !(K && S.t < len(K))) S.ph = 1;
      if (S.ph === 1 && G && left <= len(G) + 0.02) S.ph = 2;
      P = S.ph === 0 ? once(K, 0.08) : S.ph === 2 ? once(G, 0.1) : D ? loop(D, 0.1) : once(K, 0.08);
    } else if (kind === 'stun') {
      const A = this.X('cm_stun_start'), L = this.X('cm_stun_loop'); if (!A && !L) return null;
      P = A && (S.t < len(A) || !L) ? once(A, 0.08) : loop(L, 0.1);
    } else if (kind === 'dis') { const L = this.R('cm_disorient_loop'); if (!L) return null; P = loop(L, 0.15); }
    else { const L = this.X('cm_root_struggle'); if (!L) return null; P = { ...loop(L, 0.15), up: upOrNull((this.liveSet || this.look.carry) && this.idle) }; }
    if (!S.acted && kind !== 'root') { S.acted = true; this.endAction(); }
    P.cc = kind;
    return P;
  }

  // ---- grounding (05 QA): measured on this champion's own skinned mesh, cached per model
  // the lowest feet / body vertex (m above this champion's floor) at n times over clip `name`; bonesOnly: the pelvis's
  // height instead (cheap)
  sampleLow(name, n, bonesOnly = false) {
    const set = this.clip(name); if (!set || !set.full) return null;
    const clip = set.full, body = this.body, saved = [], meshes = [];
    body.traverse(o => { if (o.isBone) saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); if (o.isSkinnedMesh && o.geometry?.attributes.skinIndex && (o.userData.lod === undefined || o.userData.lod === 0)) meshes.push(o); });
    const y0 = body.position.y; if (this.baseY !== undefined) body.position.y = this.baseY;
    const mx = new THREE.AnimationMixer(body), a = mx.clipAction(clip); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.play(); // (the last sample is the last frame, not the first)
    const out = [], pel = this.bones.pelvis;
    try {
      for (let s = 0; s < n; s++) {
        mx.setTime(clip.duration * (n > 1 ? s / (n - 1) : 0)); this.root.updateMatrixWorld(true);
        const ry = this.root.getWorldPosition(_gp).y;
        if (bonesOnly) { out.push(pel ? pel.getWorldPosition(_gp).y - ry : 1); continue; }
        let lf = Infinity, lb = Infinity;
        for (const m of meshes) {
          const V = groundVerts(m);
          for (let i = 0; i < V.feet.length; i++) { m.getVertexPosition(V.feet[i], _gp).applyMatrix4(m.matrixWorld); if (_gp.y < lf) lf = _gp.y; }
          for (let i = 0; i < V.body.length; i++) { m.getVertexPosition(V.body[i], _gp).applyMatrix4(m.matrixWorld); if (_gp.y < lb) lb = _gp.y; }
        }
        out.push([lf - ry, lb - ry]);
      }
    } finally {
      a.stop(); mx.uncacheRoot(body);
      for (const [o, P, Q, S] of saved) { o.position.copy(P); o.quaternion.copy(Q); o.scale.copy(S); }
      body.position.y = y0; this.root.updateMatrixWorld(true);
    }
    return out;
  }
  // Feet: a generated body whose own idle sinks its lowest foot vertex more than GROUND_TOL into the floor is lifted by
  // the excess (the v2 orc: 0.16 → 0.10 m). feetSink: what stays below (≤ GROUND_TOL; the lying-clip lift allows it).
  groundFeet() {
    const C = this.champ && (this.champ.feet ||= {}), key = this.idle + '@' + this.body.scale.x.toFixed(4) + '@' + this.body.position.y.toFixed(3);
    let r = C ? C[key] : undefined;
    if (r === undefined) { const S = this.sampleLow(this.idle, 6), low = S ? Math.min(...S.map(s => s[0])) : 0; r = Number.isFinite(low) ? low : 0; if (C) C[key] = r; }
    const lift = Math.max(0, -r - GROUND_TOL);
    this.body.position.y += lift; this.feetLift = lift; this.feetSink = Math.max(0, -(r + lift));
  }
  // A lying / kneeling clip's lift over its length ({ k: lifts at even times, dur }) or null: a loaded manifest clip
  // (not an upper-body or additive one) whose pelvis drops below 75 % of the idle's is measured on this champion — every
  // ~0.06 s the body is raised until no body vertex is under the floor and no foot vertex deeper than the idle
  // leaves it. Manifest `ground`: a number = a fixed lift (m on a 1.95 m champion), false = never.
  groundCurve(name) {
    const G = this.gc || (this.gc = new Map());
    if (G.has(name)) return G.get(name);
    let g = null; const m = clipMeta(name);
    if (m && MANIFEST_CLIPS[name] && m.ground !== false && m.layer !== 'upper' && m.layer !== 'additive' && this.clip(name)) {
      const C = this.champ ? (this.champ.gcurve ||= {}) : (GCURVES[this.lookKey] ||= {});
      const key = name + '@' + this.body.scale.x.toFixed(4) + '@' + (this.baseY ?? this.body.position.y).toFixed(3), dur = this.clip(name).full.duration;
      if (key in C) g = C[key];
      else {
        if (typeof m.ground === 'number') g = { k: [m.ground * this.heightM() / 1.95], dur };
        else {
          if (this.pelvisStand === undefined) { const s = this.sampleLow(this.idle, 1, true); this.pelvisStand = s ? s[0] : 1; }
          const n = Math.max(13, Math.min(61, Math.ceil(dur / 0.06) + 1)); // every ~0.06 s: a fall is fast
          const pv = this.sampleLow(name, n, true) || [];
          if (pv.length && Math.min(...pv) < this.pelvisStand * 0.75) {
            const S = this.sampleLow(name, n), tol = (this.feetSink ?? 0.06) + 0.01;
            const k = S ? S.map(([f, b]) => Math.max(0, Number.isFinite(b) ? -b : 0, Number.isFinite(f) ? -f - tol : 0)) : [];
            g = k.some(x => x > 0.005) ? { k, dur } : null;
          }
        }
        C[key] = g;
      }
    }
    G.set(name, g);
    return g;
  }
  liftAt(g, t) { const k = g.k, n = k.length; if (n === 1) return k[0]; const u = Math.max(0, Math.min(1, t / g.dur)) * (n - 1), i = Math.min(n - 2, Math.floor(u)); return k[i] + (k[i + 1] - k[i]) * (u - i); }
  heightM() { return 1.865 * (this.look.scale || 1) * (RACE_HEIGHT[this.race] || 1); }

  // 5v5 level of detail (docs/remodel/07 §5): LOD0 below 22 m, LOD1 to 45 m, then the last LOD (the shadow proxy,
  // which then also draws in colour); 5 % hysteresis each way. 1v1 / 2v2 never call this (LOD0 always).
  setLodDistance(d) {
    const L = this.lods; if (!L || L.length < 2) return;
    const last = L.length - 1, T = last === 2 ? [22, 45] : [45];
    let k = this.lodK || 0;
    while (k < T.length && d > T[k] * 1.05) k++;
    while (k > 0 && d < T[k - 1] * 0.95) k--;
    if (k === (this.lodK || 0)) return;
    this.lodK = k;
    L.forEach((m, i) => { if (!m) return; if (i === last) { if (k === last) m.layers.enable(0); else m.layers.disable(0); } else m.visible = i === k; });
  }

  // turn the body toward the strafe direction while running sideways (no strafe clips in the kit)
  strafeYaw(st) { return !this.dirSet && st.strafe && (st.speed || 0) > 0.08 && !st.back ? -st.strafe * 0.7 : 0; }

  addRot(bone, x, y, z) {
    if (!bone) return;
    this.tmpE.set(x, y, z); this.tmpQ.setFromEuler(this.tmpE);
    // procedural offsets are authored in the base skeleton's bone axes: convert for a generated rig
    const R = this.retarget, n = R && bone.name.toLowerCase();
    if (R && R.postT[n]) this.tmpQ.premultiply(R.postTInv[n]).multiply(R.postT[n]);
    bone.quaternion.multiply(this.tmpQ);
  }

  // a gun holder's focus is its muzzle — while the gun is down, where the shouldered muzzle will be (gun.js), so the
  // shot's flash at the click is where the gun fires from
  focusWorld(out = new THREE.Vector3()) { return this.gun ? this.gun.focusWorld(out) : (this.focus || this.root).getWorldPosition(out); }
  // a rigged bow (bow.js): true while the playing shot's arrow is still on the string (vfx.js holds its projectile
  // back until the release); arrowLaunch: where the arrow's tip was at the last release (world), else the focus.
  // A gun (gun.js): true until the shot leaves the muzzle (the procedural aim's shot, an rf clip's release); arrowLaunch:
  // the muzzle (and a point 0.1 m behind it on the bore)
  shotPending() { const c = this.cur; if (this.gun) return this.gun.pending(); return !!(this.bow && c && !c.out && c.bowRel != null && c.a.time < c.bowRel - 1e-4); }
  arrowLaunch(out = new THREE.Vector3(), outNock = null) { return this.bow && this.bow.shots ? this.bow.launchWorld(out, outNock) : this.gun && this.gun.shots ? this.gun.launchWorld(out, outNock) : this.focusWorld(out); }
  shotsFired() { return this.bow ? this.bow.shots : this.gun ? this.gun.shots : 0; }
  weaponTipWorld(out = new THREE.Vector3()) { const o = (this.lastSide === 1 && this.tipL) ? this.tipL : (this.tipR || this.bones.hand_r); return o.getWorldPosition(out); }
}
