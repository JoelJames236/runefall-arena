// Arena tuning: one power factor per spec and format, applied to all damage and healing the spec deals.
//
// Ability numbers alone can't balance both formats: a kit that wins duels (self-healing, kiting, burst on one
// target) is not the kit that wins team fights (team defense, cleave, peels), so a spec tuned to 50 % in 1v1 can
// sit at 37 % or 65 % in 2v2. These factors close that gap. They were found by the balance lab (balance.html →
// "auto-tune"): run the format with hard bots, move every spec's factor against its distance from 50 %, repeat
// until the win rates stop moving. `duel` applies in 1v1, `team` whenever both teams have two or more champions,
// `bg5` on the 5v5 flag battleground (it starts as a copy of `team`: a battleground is many small team fights).
// A missing entry means 1 (untouched). docs/BALANCE.md has the win rates these produce.
// Auto-tuned 2026-11-28 with R1 on (instant melee abilities land with their blow, js/sim/sim.js SIM_FLAGS.R1):
// 8 passes of 40 rounds per pairing (1v1) / 6,000 random games (2v2), validated with 18,480 rounds / 12,000 games.
export const TUNING = {
  duel: {
    'mage:frost': 0.918, 'mage:fire': 0.963, 'rogue:subtlety': 1.016, 'rogue:assassination': 1.016,
    'warrior:protection': 1.054, 'warrior:arms': 1.049, 'berserker:fury': 1.034, 'berserker:executioner': 1.045,
    'paladin:crusader': 1.045, 'paladin:protection': 1, 'priest:discipline': 1.051, 'priest:shadow': 1.038,
    'shaman:elemental': 0.984, 'shaman:enhancement': 0.992, 'hunter:beastmaster': 0.944, 'hunter:sharpshooter': 0.967,
    'necromancer:summoner': 0.944, 'necromancer:curser': 0.892, 'druid:feral': 1.029, 'druid:restoration': 0.963,
    'dreadknight:frost': 1.051, 'dreadknight:blood': 1.015,
  },
  team: {
    'mage:frost': 1.076, 'mage:fire': 1.055, 'rogue:subtlety': 0.988, 'rogue:assassination': 0.972,
    'warrior:protection': 0.933, 'warrior:arms': 1.061, 'berserker:fury': 1.023, 'berserker:executioner': 0.996,
    'paladin:crusader': 0.973, 'paladin:protection': 1, 'priest:discipline': 0.997, 'priest:shadow': 0.937,
    'shaman:elemental': 1.077, 'shaman:enhancement': 0.971, 'hunter:beastmaster': 1.013, 'hunter:sharpshooter': 1.054,
    'necromancer:summoner': 0.984, 'necromancer:curser': 0.938, 'druid:feral': 0.949, 'druid:restoration': 0.95,
    'dreadknight:frost': 0.995, 'dreadknight:blood': 1.164,
  },
};
TUNING.bg5 = { ...TUNING.team };
export const tuningOf =(fmt, cls, spec) => TUNING[fmt]?.[cls + ':' + spec] ?? 1;
