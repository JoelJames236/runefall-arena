// The class effect registry (docs/remodel/06 §5): one module per class, one line each in MODULES. SpellFX
// (../spells.js) routes the sim's events and the view state to these tables; the old VFX (vfx.js) skips whatever
// they claim. A class module's default export:
//
//   export default {
//     cls: 'mage',
//     autos:       { 'mage:fire': { fire(C, ev), swing(C, ev), dmg(C, ev), miss(C, ev), trail(C, ev) → school | null }, mage: {…} },
//     abilities:   { frost_lance: { school, cast: { …CastFX def }, ab(C, ev), dmg(C, ev), miss(C, ev), trail: school | null } },
//     projectiles: { frost_lance: { ...look({…}), impact(C, ev), fizzle(C, ev) } },
//     fx:          { glacial_nova(C, ev), 'warrior:skull_leap_land'(C, ev) },   // sim 'fx' events ('cls:name' wins)
//     blinks:      { arcane_shift(C, ev) },                                      // sim 'blink' events by ev.fx
//     dashes:      { blazing_step: { start(C, ev, h), update(C, id, h, dt), end(C, ev, h) } },
//     zones:       { meteor: { start(C, z, h), update(C, z, h, dt), end(C, z, h) } },
//     states:      { mana_ward: { start(C, id, b, h), update(C, id, b, h, dt), end(C, id, h), hit(C, id, h, ev) } },
//     buffs:       { name: { 'Mana Ward': 'mana_ward' }, fx: { … }, type: { stealth: 'stealth' } }, // buff → state key
//     harness:     { dummy: ['warrior', 'protection'], dist: { bull_rush: 11 }, … },             // fx/harness.js
//   };
//
// Keys of abilities / fx / dashes may be class-qualified ('warrior:skull_leap') when two classes share a sim id.
import mage from './mage.js';
import rogue from './rogue.js';
import warrior from './warrior.js';
import berserker from './berserker.js';
import paladin from './paladin.js';
import priest from './priest.js';
import shaman from './shaman.js';
import hunter from './hunter.js';
import necromancer from './necromancer.js';
import druid from './druid.js';
import dreadknight from './dreadknight.js';

// 06 §5 order — add the next class module here (one line)
export const MODULES = [mage, rogue, warrior, berserker, paladin, priest, shaman, hunter, necromancer, druid, dreadknight];

export const REG = { classes: {}, autos: {}, abilities: {}, projectiles: {}, fx: {}, blinks: {}, dashes: {}, zones: {}, states: {}, buffByName: {}, buffByFx: {}, buffByType: {} };
const TABLES = ['autos', 'abilities', 'projectiles', 'fx', 'blinks', 'dashes', 'zones', 'states'];
for (const M of MODULES) {
  REG.classes[M.cls] = M;
  for (const t of TABLES) for (const [k, v] of Object.entries(M[t] || {})) {
    if (REG[t][k]) console.warn(`[fx] ${M.cls}: ${t}.${k} is already registered`);
    REG[t][k] = v;
  }
  const B = M.buffs || {};
  Object.assign(REG.buffByName, B.name || {}); Object.assign(REG.buffByFx, B.fx || {}); Object.assign(REG.buffByType, B.type || {});
}
