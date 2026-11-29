// Mage — Frost and Fire (docs/remodel/06 §5.1, §5.2): arcane bolts + frost spells, fire bolts + fire spells.
// Hands / cast → delivery → impact → persistent state for every ability; school colours from 06 §3.
import { CELL } from '../atlas-layout.js';
import { MODE } from '../particles.js';
import { DFLAG } from '../decals.js';
import { look } from '../projectiles.js';
import { spray, shards, pop, mist, groundMark, cracks, streak, runeFlash, shockwave, gather, afterimage } from '../blocks.js';
import { rate } from '../states.js';

const R = Math.random, TAU = Math.PI * 2;

// ------------------------------------------------------------------ shared pieces
// the release: a school muzzle at the wand tip, aimed at the target (or along the aim of a basic attack)
function muzzle(C, ev, school, at = 'tip') {
  const p = C.at(ev.id, at), tid = ev.tid ?? -1;
  let dx, dy, dz;
  if (tid < 0 && ev.dx !== undefined) { dx = ev.dx; dy = 0; dz = ev.dz; } else { const d = C.dirTo(p, tid, ev.id); dx = d.x; dy = d.y; dz = d.z; }
  C.fx.muzzle(p.x, p.y, p.z, school, dx, dy, dz);
  return p;
}
// the floor under a hit point: the target's feet when it is a champion, else 1.2 m below
function floorY(C, ev) { return ev.id >= 0 && C.f(ev.id) ? C.pos(ev.id).y : ev.y - 1.2; }

function arcanePop(C, x, y, z, s = 1) {
  const fx = C.fx;
  fx.burst(x, y, z, { school: 'arcane', n: 18, speed: 6.5 * s, life: 0.3, size: 0.07, cell: 'spark', mode: MODE.stretch, stretch: 0.035, drag: 3, intensity: 1.9 });
  fx.burst(x, y, z, { school: 'arcane', n: 6, speed: 2.4 * s, life: 0.45, size: 0.14 * s, cell: 'star', spin: 6, drag: 3 });
  runeFlash(fx, x, y, z, 'arcane', { r: 0.22 * s, r1: 0.7 * s, dur: 0.26 });
  fx.flashSphere(x, y, z, { school: 'arcane', r0: 0.12, r1: 0.6 * s, dur: 0.16, alpha: 0.45 });
  fx.flash(x, y, z, 0xb98cff, 12 * s, 0.18, 9);
}
function frostShatter(C, ev, s = 1) {
  const fx = C.fx, x = ev.x, y = ev.y, z = ev.z, gy = floorY(C, ev);
  shards(fx, x, y, z, { school: 'frost', cell: 'frost_crystal_1', n: Math.round(28 * s), speed: 6.5 * s, size: 0.24 * s, life: 0.85, gravity: 12, spin: 10 });
  fx.burst(x, y, z, { school: 'frost', cell: 'snowflake', n: Math.round(10 * s), speed: 3 * s, life: 0.7, size: 0.14, spin: 4, drag: 2.5 });
  fx.burst(x, y, z, { school: 'frost', n: 12, speed: 5 * s, life: 0.25, size: 0.06, cell: 'spark', mode: MODE.stretch, stretch: 0.03, drag: 3, intensity: 1.8 });
  fx.flashSphere(x, y, z, { school: 'frost', r0: 0.2, r1: 1.1 * s, dur: 0.22, alpha: 0.5 });
  fx.flash(x, y, z, 0x8fd8ff, 24 * s, 0.25, 11);
  mist(fx, x, y - 0.2, z, { color: 0xe4f6ff, n: Math.round(5 * s), size: 0.9 * s, life: 1.0, opacity: 0.32, spread: 0.7 });
  cracks(fx, x, gy, z, { r: 1.2 * s, school: 'frost', dur: 1.0, fadeOut: 0.7 });
}
function fireBurst(C, ev, s = 1, scorch = 0) {
  const fx = C.fx, x = ev.x, y = ev.y, z = ev.z;
  fx.fire(x, y - 0.25 * s, z, { n: Math.round(7 * s + 2), size: 0.75 * s, spread: 0.5 * s, rise: 2.2, life: 0.5 });
  fx.burst(x, y, z, { school: 'fire', cell: 'ember', n: Math.round(22 * s), speed: 6 * s, up: 1.2, life: 0.7, size: 0.1, gravity: 4, drag: 1.5, intensity: 1.7 });
  fx.burst(x, y, z, { school: 'fire', n: Math.round(10 * s), speed: 4 * s, life: 0.3, size: 0.32 * s, drag: 3 });
  fx.flashSphere(x, y, z, { school: 'fire', r0: 0.2, r1: 1.3 * s, dur: 0.25, alpha: 0.55 });
  fx.flash(x, y, z, 0xff7a2a, 22 * s + 8, 0.3, 12);
  if (s > 0.7) mist(fx, x, y + 0.2, z, { color: 0x2a1a14, n: Math.round(5 * s), size: 0.9 * s, life: 1.3, opacity: 0.5, cell: 'smoke', rise: 0.9 });
  if (scorch) {
    const gy = floorY(C, ev);
    groundMark(fx, x, gy, z, { r: scorch, color: 0x120a06, opacity: 0.7, life: 3.2, cell: 'soft_dot', hold: 0.7 });
    groundMark(fx, x, gy, z, { r: scorch * 0.7, color: 0xff6a1a, color2: 0x8a1a08, opacity: 0.8, life: 1.4, cell: 'soft_dot', additive: true, intensity: 1.2, hold: 0.3 });
  }
}

// the arcane ward (Mana Ward, both specs): a hexagonal rune shell r 1.0 at 0.2 opacity that ripples where hits land,
// cracks at 30 % left and shatters into lilac glass when it breaks (Fire: the runes burn orange)
const manaWard = {
  start(C, id, b, h) {
    const fx = C.fx, root = C.node(id, 'root'), p = C.pos(id), fire = C.f(id)?.spec === 'fire';
    h.shell = fx.shell(p.x, p.y + 1, p.z, { school: 'arcane', r: 1.0, opacity: 0.2, cell: 'hex_pattern', repeat: 7, scroll: 0.03, spin: 0.25, follow: root, oy: 1.0, fadeIn: 0.25 });
    if (fire) h.runes = fx.shell(p.x, p.y + 1, p.z, { school: 'fire', r: 1.02, opacity: 0.14, cell: 'hex_pattern', repeat: 7, scroll: -0.03, spin: -0.2, fresnel: 4, follow: root, oy: 1.0, fadeIn: 0.25 });
    h.max = b.value || 1; h.cracked = false; h.left = b.t;
    fx.ring(p.x, p.y + 1, p.z, { school: 'arcane', r0: 1.6, r1: 1.0, dur: 0.25, thickness: 0.2, alpha: 0.8, faceCamera: true });
  },
  update(C, id, b, h, dt) {
    h.max = Math.max(h.max, b.value || 0); h.left = b.t; h.val = b.value;
    if (!h.cracked && h.max > 0 && b.value < h.max * 0.3) {
      h.cracked = true;
      const p = C.pos(id);
      h.crack = C.fx.shell(p.x, p.y + 1, p.z, { school: 'arcane', color: 0xf4e8ff, r: 1.01, opacity: 0.22, cell: 'ice_crack', repeat: 3, scroll: 0, spin: 0.25, fresnel: 1.2, follow: C.node(id, 'root'), oy: 1.0, fadeIn: 0.08 });
      shards(C.fx, p.x, p.y + 1.6, p.z, { school: 'arcane', cell: 'frost_crystal_3', n: 6, speed: 2, size: 0.14, up: 0.5, life: 0.7 });
    }
  },
  hit(C, id, h, ev) {
    if (!(ev.abs > 0)) return;
    const c = C.pos(id); c.y += 1;
    const s = ev.src >= 0 ? C.at(ev.src, 'chest') : null;
    let dx = 0, dy = 0, dz = 1;
    if (s) { dx = s.x - c.x; dy = (s.y - c.y) * 0.5; dz = s.z - c.z; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l; }
    const x = c.x + dx, y = c.y + dy, z = c.z + dz;
    C.fx.ring(x, y, z, { school: 'arcane', r0: 0.08, r1: 0.65, dur: 0.32, thickness: 0.3, alpha: 0.9, nx: dx, ny: dy, nz: dz });
    C.fx.burst(x, y, z, { school: 'arcane', n: 6, speed: 1.5, life: 0.3, size: 0.1, cell: 'hard_dot' });
  },
  end(C, id, h) {
    const broke = h.left > 0.25 || (h.val !== undefined && h.val <= 1);
    if (h.crack) h.crack.end(0.1);
    if (h.runes) h.runes.end(broke ? 0.08 : 0.35);
    h.shell.end(broke ? 0.08 : 0.35);
    if (!broke) return;
    const fx = C.fx, p = C.pos(id);
    for (let k = 0; k < 28; k++) { // lilac glass flying off the sphere's surface
      const u = R() * 2 - 1, a = R() * TAU, s = Math.sqrt(1 - u * u), P = fx.spec(); fx.colors(P, 'arcane');
      P.x = p.x + s * Math.cos(a); P.y = p.y + 1 + u; P.z = p.z + s * Math.sin(a);
      P.vx = s * Math.cos(a) * 3; P.vy = u * 3 + 1.5; P.vz = s * Math.sin(a) * 3; P.gravity = 9; P.drag = 1;
      P.life = 0.7 + R() * 0.4; P.size0 = 0.16 + R() * 0.1; P.size1 = P.size0 * 0.7; P.cell = R() < 0.5 ? CELL.frost_crystal_3 : CELL.frost_crystal_1; P.rot = R() * TAU; P.spin = (R() - 0.5) * 12; P.intensity = 1.5;
      fx.add.emit(P);
    }
    fx.flashSphere(p.x, p.y + 1, p.z, { school: 'arcane', r0: 0.9, r1: 1.5, dur: 0.2, alpha: 0.5 });
    fx.flash(p.x, p.y + 1, p.z, 0xb98cff, 22, 0.25, 10);
  },
};

// the cast that shows on the wand crystal (fx_core): frost snowflakes drifting / fire flames licking up
function snowDrift(C, id, h, prog, dt) {
  const n = rate(h.data, 's', 3 + 5 * prog, dt), fx = C.fx;
  for (let k = 0; k < n; k++) {
    const p = C.pos(id), a = R() * TAU, r = 0.6 + R() * 0.8, P = fx.spec(); fx.colors(P, 'frost');
    P.x = p.x + Math.sin(a) * r; P.y = p.y + 0.6 + R() * 1.6; P.z = p.z + Math.cos(a) * r; P.vx = (R() - 0.5) * 0.3; P.vy = -0.35; P.vz = (R() - 0.5) * 0.3; P.drag = 0.4;
    P.life = 1.4; P.size0 = 0.1 + R() * 0.06; P.size1 = P.size0 * 0.6; P.cell = CELL.snowflake; P.rot = R() * TAU; P.spin = (R() - 0.5) * 2; P.a0 = 0.9; P.a1 = 0.8; P.a2 = 0; P.intensity = 1.3;
    fx.add.emit(P);
  }
}
function flameLick(C, id, h, prog, dt) {
  const n = rate(h.data, 'f', 6 + 14 * prog, dt), fx = C.fx;
  for (let k = 0; k < n; k++) {
    const P = fx.spec(); fx.warmColors(P, 'fire');
    P.x = h.x + (R() - 0.5) * 0.08; P.y = h.y; P.z = h.z + (R() - 0.5) * 0.08; P.vy = 0.9; P.drag = 1; P.life = 0.3 + R() * 0.15;
    P.size0 = 0.12 + 0.18 * prog; P.size1 = P.size0 * 0.5; P.cell = CELL.fire; P.fps = 24; P.mode = MODE.upright; P.a0 = 1; P.a1 = 0.85; P.a2 = 0; P.intensity = 1.3;
    fx.add.emit(P);
  }
}

// ------------------------------------------------------------------ the module
export default {
  cls: 'mage',

  autos: {
    // Arcane Bolt (Frost): an arcane muzzle at the wand tip on the clip's release, the bolt leaves with it
    'mage:frost': { fire(C, ev) { C.release(ev.id, () => muzzle(C, ev, 'arcane'), { lead: 0.14, hold: true }); } },
    // Fire Bolt (Fire): a fire muzzle (it was purple)
    'mage:fire': { fire(C, ev) { C.release(ev.id, () => muzzle(C, ev, 'fire'), { lead: 0.14, hold: true }); } },
  },

  abilities: {
    // ---- Frost
    frost_lance: { school: 'frost',
      cast: { school: 'frost', at: 'fx_core', orb: [0.12, 0.42], gather: { cell: 'soft_dot', size: 0.07 }, extra: snowDrift },
      ab(C, ev) { C.release(ev.id, () => muzzle(C, ev, 'frost'), { hold: true }); } },
    frostbite: { school: 'frost', ab(C, ev) { C.release(ev.id, () => muzzle(C, ev, 'frost'), { hold: true }); } },
    glacial_nova: { school: 'frost' },   // drawn by its sim 'fx' event (fx.glacial_nova)
    arcane_shift: { school: 'arcane' },  // drawn by its 'blink' event
    // Mana Ward: the tome's sigil flares; the shell is a state (states.mana_ward)
    mana_ward: { school: 'arcane',
      ab(C, ev) {
        C.release(ev.id, () => {
          const fx = C.fx, p = C.at(ev.id, 'offhand');
          fx.disc(p.x, p.y, p.z, { cell: 'sunburst', school: 'arcane', r: 0.25, r1: 0.7, dur: 0.35, spin: 2, faceCamera: true });
          fx.burst(p.x, p.y, p.z, { school: 'arcane', n: 14, speed: 2.5, life: 0.4, size: 0.14, cell: 'star', spin: 5 });
          fx.flash(p.x, p.y, p.z, 0xb98cff, 16, 0.25, 8);
        });
      } },
    // Arcane Comet: a 1.5 m arcane circle, an orb growing above the head with two rune rings turning round it
    arcane_comet: { school: 'arcane',
      cast: { school: 'arcane', r: 1.5, at: 'above', orb: [0.2, 0.75], gather: { r: 1.0, cell: 'star', size: 0.1 },
        start(C, id, h) {
          const fx = C.fx, g = h.point(C, id);
          h.data.r1 = fx.disc(g.x, g.y, g.z, { cell: 'rune_ring_1', school: 'arcane', r: 0.5, dur: 0, spin: 2.2, fadeIn: 0.3, alpha: 0.9 });
          h.data.r2 = fx.disc(g.x, g.y, g.z, { cell: 'rune_ring_2', school: 'arcane', r: 0.62, dur: 0, spin: -1.6, fadeIn: 0.3, alpha: 0.8 });
        },
        extra(C, id, h, prog, dt) {
          const t = C.time, s = 0.6 + 0.6 * prog, D = h.data;
          D.r1.orient(h.x, h.y, h.z, Math.sin(t * 0.9) * 0.6, 1, Math.cos(t * 0.9) * 0.6, 0, 1, s);
          D.r2.orient(h.x, h.y, h.z, Math.cos(t * 0.7) * 0.8, 0.5, Math.sin(t * 0.7) * 0.8, 0, 1, s);
        },
        end(C, id, h) { h.data.r1.end(0.15); h.data.r2.end(0.15); } },
      ab(C, ev) {
        C.release(ev.id, () => {
          const fx = C.fx, p = C.at(ev.id, 'head_top'); p.y += 0.55;
          fx.burst(p.x, p.y, p.z, { school: 'arcane', n: 36, speed: 6, life: 0.5, size: 0.2, cell: 'star', spin: 6 });
          fx.flashSphere(p.x, p.y, p.z, { school: 'arcane', r0: 0.4, r1: 1.6, dur: 0.3, alpha: 0.5 });
          fx.flash(p.x, p.y, p.z, 0xb46aff, 40, 0.4, 14);
        }, { hold: true, from: 'head_top' });
      } },
    // ---- Fire
    fireball: { school: 'fire',
      cast: { school: 'fire', at: 'fx_core', orb: [0.14, 0.45], gather: { cell: 'ember', size: 0.09 }, extra: flameLick },
      ab(C, ev) { C.release(ev.id, () => { const p = muzzle(C, ev, 'fire'); mist(C.fx, p.x, p.y, p.z, { color: 0x2a1a14, n: 2, size: 0.4, life: 0.7, opacity: 0.4, cell: 'smoke', rise: 0.6 }); }, { hold: true }); } },
    flame_burst: { school: 'fire', ab(C, ev) { C.release(ev.id, () => muzzle(C, ev, 'fire'), { hold: true }); } },
    flame_ring: { school: 'fire' },     // fx.flame_ring
    blazing_step: { school: 'fire' },   // dashes.blazing_step
    // Meteor: the circle follows the running feet; on the release a pillar of fire at the caster; the rock is the zone
    meteor: { school: 'fire',
      cast: { school: 'fire', at: 'above', orb: [0.18, 0.6], gather: { r: 0.9, cell: 'ember', size: 0.1 }, extra: flameLick },
      ab(C, ev) {
        C.release(ev.id, () => {
          const fx = C.fx, p = C.pos(ev.id);
          fx.pillar(p.x, p.y, p.z, { school: 'fire', r: 0.75, h: 8, dur: 0.6, alpha: 0.8 });
          fx.fire(p.x, p.y, p.z, { n: 10, size: 0.9, spread: 0.9, rise: 3, life: 0.6 });
          const q = C.at(ev.id, 'head_top'); q.y += 0.5;
          fx.burst(q.x, q.y, q.z, { school: 'fire', cell: 'ember', n: 26, speed: 4, up: 6, life: 0.7, size: 0.12, drag: 1.2 });
          fx.flash(q.x, q.y, q.z, 0xff6a1a, 40, 0.45, 14);
        });
      } },
  },

  projectiles: {
    // a lilac core with 3 orbiting star motes and a short star trail
    arcane_bolt: { school: 'arcane', ...look({ school: 'arcane', core: 0.16, halo: 0.5, haloAlpha: 0.75, orbit: { n: 3, r: 0.2, cell: 'star', size: 0.11, speed: 13 },
        trail: [{ cell: 'star', every: 0.5, life: 0.32, size: 0.13, drift: 0.3, spin: 5 }, { cell: 'soft_dot', every: 0.18, life: 0.2, size: 0.22, shrink: 0.2 }] }),
      impact(C, ev) { arcanePop(C, ev.x, ev.y, ev.z); },
      fizzle(C, ev) { arcanePop(C, ev.x, ev.y, ev.z, 0.6); } },
    // the icicle (0.9 m), a frost glow, a mist trail
    frost_lance: { school: 'frost', ...look({ school: 'frost', core: 0.12, halo: 0.75, haloAlpha: 0.55, mesh: { kind: 'icicle', len: 0.9, spin: 7, back: 0.55 },
        trail: [{ cell: 'mist', every: 0.16, life: 0.6, size: 0.32, grow: 2.4, alpha: true, core: 0xf0faff, glow: 0xd8f0ff, dark: 0xa8d8f0, opacity: 0.38, drift: 0.25 },
          { cell: 'snowflake', every: 0.55, life: 0.55, size: 0.12, spin: 4, drift: 0.7, gravity: 2 }, { cell: 'soft_dot', every: 0.14, life: 0.22, size: 0.26 }] }),
      impact(C, ev) { frostShatter(C, ev, 1); },
      fizzle(C, ev) { shards(C.fx, ev.x, ev.y, ev.z, { school: 'frost', n: 10, speed: 3, size: 0.18 }); } },
    // the short icicle (0.5 m)
    frostbite: { school: 'frost', ...look({ school: 'frost', core: 0.1, halo: 0.5, haloAlpha: 0.55, mesh: { kind: 'icicle', len: 0.5, spin: 9, back: 0.55 },
        trail: [{ cell: 'mist', every: 0.2, life: 0.45, size: 0.25, grow: 2.2, alpha: true, core: 0xf0faff, glow: 0xd8f0ff, dark: 0xa8d8f0, opacity: 0.32, drift: 0.2 }, { cell: 'soft_dot', every: 0.16, life: 0.2, size: 0.2 }] }),
      impact(C, ev) { // frost pop
        const fx = C.fx;
        shards(fx, ev.x, ev.y, ev.z, { school: 'frost', n: 12, speed: 5, size: 0.18, life: 0.6 });
        fx.burst(ev.x, ev.y, ev.z, { school: 'frost', cell: 'snowflake', n: 6, speed: 2.5, life: 0.5, size: 0.12, spin: 4 });
        fx.flashSphere(ev.x, ev.y, ev.z, { school: 'frost', r0: 0.15, r1: 0.8, dur: 0.18, alpha: 0.45 });
        fx.flash(ev.x, ev.y, ev.z, 0x8fd8ff, 14, 0.2, 9);
        mist(fx, ev.x, ev.y - 0.2, ev.z, { color: 0xe4f6ff, n: 2, size: 0.6, life: 0.8, opacity: 0.28 });
      } },
    // a rune-ringed comet (1.05 m) with a long star trail; shatters on cover
    arcane_comet: { school: 'arcane', ...(() => {
        const L = look({ school: 'arcane', core: 0.34, halo: 1.7, haloAlpha: 0.8, from: 'head_top', blend: 0.3,
          trail: [{ cell: 'star', every: 0.35, life: 0.9, size: 0.2, drift: 0.6, spin: 4 }, { cell: 'soft_dot', every: 0.22, life: 0.7, size: 0.75, shrink: 0.15 },
            { cell: 'spark', every: 0.3, life: 0.4, size: 0.08, mode: 'stretch', stretch: 0.04, drift: 2 }, { cell: 'mist', every: 0.5, life: 1.0, size: 0.6, grow: 2, alpha: true, core: 0x4a2a8a, glow: 0x3a2070, dark: 0x1a0a30, opacity: 0.3 }] });
        // + a rune disc turning round the flight axis
        return { ...L,
          start(C, s) { L.start.call(this, C, s); s.h.disc = C.fx.disc(s.x, s.y, s.z, { cell: 'rune_ring_1', school: 'arcane', r: 0.85, dur: 0, spin: 7, fadeIn: 0.1, alpha: 0.95 }); },
          move(C, s, dt) { L.move.call(this, C, s, dt); if (s.h.disc) s.h.disc.orient(s.x, s.y, s.z, s.dx, s.dy, s.dz, 0); },
          end(C, s) { L.end.call(this, C, s); if (s.h.disc) s.h.disc.end(0.1); } };
      })(),
      impact(C, ev) { // star burst 60, rune shockwave r 8, pillar 9 high, 70-intensity flash (then the stun state)
        const fx = C.fx, x = ev.x, y = ev.y, z = ev.z, gy = floorY(C, ev);
        fx.burst(x, y, z, { school: 'arcane', cell: 'star', n: 60, speed: 12, life: 0.8, size: 0.22, drag: 2.6, spin: 8 });
        fx.burst(x, y, z, { school: 'arcane', n: 30, speed: 16, life: 0.35, size: 0.08, cell: 'spark', mode: MODE.stretch, stretch: 0.04, drag: 3, intensity: 2 });
        fx.disc(x, gy + 0.06, z, { cell: 'rune_ring_1', school: 'arcane', r: 1, r1: 8, dur: 0.7, spin: 1.2, fadeIn: 0.02, fadeOut: 0.5 });
        fx.ring(x, gy + 0.1, z, { school: 'arcane', r0: 0.5, r1: 8, dur: 0.5, thickness: 0.08 });
        fx.pillar(x, gy, z, { school: 'arcane', r: 0.85, h: 9, dur: 0.55, alpha: 0.85 });
        fx.flashSphere(x, y, z, { school: 'arcane', r0: 0.5, r1: 3, dur: 0.4, alpha: 0.6 });
        fx.flash(x, y + 1, z, 0xb46aff, 70, 0.5, 18);
        mist(fx, x, gy + 0.4, z, { color: 0x2a1a40, n: 8, size: 1.6, life: 1.4, opacity: 0.5, cell: 'smoke', spread: 2, rise: 0.8 });
        shards(fx, x, y, z, { school: 'arcane', cell: 'frost_crystal_3', n: 12, speed: 7, size: 0.2, life: 0.9 });
        C.shake(0.25, x, z);
      },
      fizzle(C, ev) { // shatters on cover: lilac glass and a rune flash
        const fx = C.fx;
        shards(fx, ev.x, ev.y, ev.z, { school: 'arcane', cell: 'frost_crystal_3', n: 26, speed: 7, size: 0.22, life: 0.9 });
        shards(fx, ev.x, ev.y, ev.z, { school: 'arcane', cell: 'frost_crystal_1', n: 14, speed: 5, size: 0.2, life: 0.8 });
        runeFlash(fx, ev.x, ev.y, ev.z, 'arcane', { r: 0.5, r1: 1.6, dur: 0.35 });
        fx.flash(ev.x, ev.y, ev.z, 0xb46aff, 30, 0.3, 12);
      } },
    // fire: a small flame-flipbook fireball (0.28) with embers
    fire_bolt: { school: 'fire', ...look({ school: 'fire', flame: 0.5, core: 0.1, halo: 0.6, haloAlpha: 0.7,
        trail: [{ cell: 'ember', every: 0.22, life: 0.45, size: 0.1, rise: 0.6, drift: 0.6 }, { cell: 'soft_dot', every: 0.16, life: 0.2, size: 0.28 }, { cell: 'smoke', every: 0.9, life: 0.7, size: 0.3, grow: 2, alpha: true, core: 0x3a2418, glow: 0x2a1a14, dark: 0x1a1210, opacity: 0.35, rise: 0.4 }] }),
      impact(C, ev) { fireBurst(C, ev, 0.55); } },
    // Fireball: flame core 0.62, smoke + ember trail
    fireball: { school: 'fire', ...look({ school: 'fire', flame: 1.05, core: 0.2, halo: 1.2, haloAlpha: 0.75,
        trail: [{ cell: 'smoke', every: 0.22, life: 1.0, size: 0.5, grow: 2.4, alpha: true, core: 0x3a2418, glow: 0x2a1a14, dark: 0x140c0a, opacity: 0.45, rise: 0.5 },
          { cell: 'ember', every: 0.1, life: 0.6, size: 0.12, rise: 0.8, drift: 1 }, { cell: 'fire', fps: 24, every: 0.2, life: 0.3, size: 0.55, shrink: 0.4 }] }),
      impact(C, ev) { fireBurst(C, ev, 1.2, 1.4); C.shake(0.08, ev.x, ev.z); } },
    // Flame Burst: a fast flame bolt 0.45
    flame_burst: { school: 'fire', ...look({ school: 'fire', flame: 0.75, core: 0.14, halo: 0.85, haloAlpha: 0.7,
        trail: [{ cell: 'ember', every: 0.14, life: 0.5, size: 0.11, rise: 0.6, drift: 0.8 }, { cell: 'fire', fps: 24, every: 0.3, life: 0.25, size: 0.4, shrink: 0.4 }] }),
      impact(C, ev) { fireBurst(C, ev, 0.8); } },
  },

  fx: {
    // Glacial Nova: a ring of ice spikes erupting outward r 0 → 9 in 0.25 s, a frost mist sweep, 60 crystals; the
    // spikes melt over 1 s; every enemy caught gets the frost root (states: root_frost)
    glacial_nova(C, ev) {
      C.release(ev.id, () => {
        const fx = C.fx, p = C.pos(ev.id), x = p.x, y = p.y, z = p.z;
        for (let k = 0; k < 6; k++) {
          const r = 1.3 + k * 1.5, n = fx.n(Math.round(4 + r * 1.6)), delay = r / 9 * 0.25;
          for (let i = 0; i < n; i++) {
            const a = (i + R() * 0.6) / n * TAU, rr = r + (R() - 0.5) * 0.7, P = fx.spec(), s = (1.75 - k * 0.15) * (0.75 + R() * 0.5);
            P.x = x + Math.sin(a) * rr; P.y = y - s * 0.22; P.z = z + Math.cos(a) * rr; P.vy = 3 * s; P.drag = 14;
            P.mode = MODE.upright; P.cell = R() < 0.5 ? CELL.frost_crystal_1 : CELL.frost_crystal_2; P.size0 = s * 0.8; P.size1 = s;
            P.life = 1.25 + R() * 0.25; P.c0 = 0xe8f8ff; P.c1 = 0x9adcff; P.c2 = 0x2a6aa8; P.a0 = 1; P.a1 = 0.92; P.a2 = 0; P.mid = 0.62; P.intensity = 1.25; P.delay = delay;
            fx.add.emit(P);
          }
          mist(fx, x, y + 0.3, z, { color: 0xe8f8ff, n: 3, size: 1.6, life: 1.1, opacity: 0.3, spread: r * 1.6, delay, rise: 0.15, drift: 1.2 });
        }
        fx.ring(x, y + 0.15, z, { school: 'frost', r0: 0.5, r1: 9, dur: 0.32, thickness: 0.16, alpha: 0.95 });
        fx.ring(x, y + 0.7, z, { school: 'frost', core: 0xeafaff, r0: 0.5, r1: 8.5, dur: 0.4, thickness: 0.06, alpha: 0.7 });
        fx.burst(x, y + 0.7, z, { school: 'frost', cell: 'frost_crystal_3', n: 60, speed: 15, flat: true, life: 0.55, size: 0.2, drag: 2.6, spin: 9 });
        fx.decal(x, y, z, { r: 9, school: 'frost', dur: 1.5, timer: 0.25, flags: DFLAG.grow, fillA: 0.12, edgeA: 0.9, fadeIn: 0.02, fadeOut: 1.0, hostile: C.enemy(ev.id) });
        cracks(fx, x, y, z, { r: 3.2, school: 'frost', dur: 1.4, fadeOut: 1.0 });
        fx.flash(x, y + 1.5, z, 0x8fd8ff, 60, 0.5, 18);
        C.shake(0.15, x, z);
      });
    },
    // Flame Ring: a ring of fire racing out to r 8 that leaves a burning circle for 1.5 s (slowed enemies: slow_fire)
    flame_ring(C, ev) {
      C.release(ev.id, () => {
        const fx = C.fx, p = C.pos(ev.id), x = p.x, y = p.y, z = p.z;
        fx.ring(x, y + 0.12, z, { school: 'fire', r0: 0.5, r1: 8, dur: 0.32, thickness: 0.2, alpha: 0.95 });
        fx.ring(x, y + 0.6, z, { school: 'fire', core: 0xffd080, r0: 0.5, r1: 8, dur: 0.38, thickness: 0.07, alpha: 0.6 });
        for (let k = 0; k < 5; k++) {
          const r = 1.6 + k * 1.6, n = fx.n(Math.round(5 + r * 2)), delay = r / 8 * 0.3;
          for (let i = 0; i < n; i++) {
            const a = (i + R()) / n * TAU, P = fx.spec(); fx.warmColors(P, 'fire');
            P.x = x + Math.sin(a) * r; P.y = y; P.z = z + Math.cos(a) * r; P.vx = Math.sin(a) * 3; P.vy = 2; P.vz = Math.cos(a) * 3; P.drag = 3;
            P.life = 0.45 + R() * 0.2; P.size0 = 0.8 + R() * 0.4; P.size1 = P.size0 * 0.5; P.cell = CELL.fire; P.fps = 22; P.mode = MODE.upright; P.a0 = 1; P.a1 = 0.85; P.a2 = 0; P.mid = 0.3; P.intensity = 1.3; P.delay = delay;
            fx.add.emit(P);
          }
        }
        // the burning circle: an edge decal + flames along it for 1.5 s
        fx.decal(x, y, z, { r: 8, school: 'fire', dur: 1.9, fillA: 0.05, edgeA: 1, fadeIn: 0.3, fadeOut: 0.6, hostile: C.enemy(ev.id) });
        const n = fx.n(56);
        for (let i = 0; i < n; i++) {
          const a = R() * TAU, P = fx.spec(); fx.warmColors(P, 'fire');
          P.x = x + Math.sin(a) * 7.9; P.y = y; P.z = z + Math.cos(a) * 7.9; P.vy = 1.4; P.drag = 1; P.life = 0.5 + R() * 0.3;
          P.size0 = 0.55 + R() * 0.35; P.size1 = P.size0 * 0.5; P.cell = CELL.fire; P.fps = 22; P.mode = MODE.upright; P.a0 = 1; P.a1 = 0.85; P.a2 = 0; P.intensity = 1.3; P.delay = 0.3 + R() * 1.3;
          fx.add.emit(P);
        }
        fx.burst(x, y + 0.4, z, { school: 'fire', cell: 'ember', n: 40, speed: 10, flat: true, life: 0.7, size: 0.1, drag: 2 });
        fx.flash(x, y + 1, z, 0xff7a1a, 45, 0.45, 18);
      });
    },
    // the meteor lands: 90 debris, a crater 3 m for 3 s, 14 rocks, a 90 flash, a pillar, burning ground 1.5 s
    meteor_impact(C, ev) {
      const fx = C.fx, x = ev.x, y = ev.y || 0, z = ev.z;
      fx.burst(x, y + 0.4, z, { school: 'fire', cell: 'ember', n: 50, speed: 13, up: 4, life: 1.0, size: 0.13, gravity: 12, drag: 0.8, intensity: 1.8 });
      fx.fire(x, y, z, { n: 16, size: 1.6, spread: 2.4, rise: 4, life: 0.7 });
      shards(fx, x, y + 0.3, z, { cell: 'stone_chip_1', alpha: true, core: 0x6a4a34, glow: 0x4a3426, dark: 0x2a1a12, n: 14, speed: 9, up: 5, size: 0.36, life: 1.3, gravity: 14, spin: 8 });
      shards(fx, x, y + 0.3, z, { cell: 'stone_chip_2', alpha: true, core: 0x5a4030, glow: 0x3a2a20, dark: 0x1a1210, n: 26, speed: 11, up: 4, size: 0.18, life: 1.1, gravity: 14, spin: 10 });
      shockwave(fx, x, y, z, { school: 'fire', r: 6.5, dur: 0.5, thickness: 0.12, dust: 16, dustColor: 0x5a4a3a });
      fx.flashSphere(x, y + 0.8, z, { school: 'fire', r0: 0.5, r1: 4, dur: 0.4, alpha: 0.6 });
      fx.pillar(x, y, z, { school: 'fire', r: 1.0, h: 8, dur: 0.5, alpha: 0.8 });
      fx.flash(x, y + 1.5, z, 0xff6a1a, 90, 0.6, 22);
      mist(fx, x, y + 0.5, z, { color: 0x2a1a12, n: 12, size: 2.2, life: 2.0, opacity: 0.6, cell: 'smoke', spread: 3, rise: 1.4, drift: 1 });
      groundMark(fx, x, y, z, { r: 3, color: 0x0e0806, opacity: 0.8, life: 3.2, cell: 'soft_dot', hold: 0.75 });
      cracks(fx, x, y, z, { r: 2.6, color: 0xff6a1a, dur: 3, fadeOut: 1.6 });
      for (let i = 0, n = fx.n(30); i < n; i++) { // burning ground, 1.5 s
        const a = R() * TAU, r = Math.sqrt(R()) * 2.6, P = fx.spec(); fx.warmColors(P, 'fire');
        P.x = x + Math.sin(a) * r; P.y = y; P.z = z + Math.cos(a) * r; P.vy = 1.2; P.drag = 1; P.life = 0.5 + R() * 0.3; P.size0 = 0.5 + R() * 0.4; P.size1 = P.size0 * 0.5;
        P.cell = CELL.fire; P.fps = 22; P.mode = MODE.upright; P.a0 = 1; P.a1 = 0.85; P.a2 = 0; P.intensity = 1.3; P.delay = 0.2 + R() * 1.3;
        fx.add.emit(P);
      }
      C.shake(0.5, x, z);
    },
  },

  blinks: {
    // Arcane Shift: a lilac afterimage where the mage stood (0.3 s), a 20-particle line, an arcane burst + rune ring at the end
    arcane_shift(C, ev) {
      const fx = C.fx, y = C.f(ev.id)?.y ?? 0;
      afterimage(fx, ev.x0, y, ev.z0, { school: 'arcane', dur: 0.32 });
      streak(fx, ev.x0, y + 1.1, ev.z0, ev.x1, y + 1.1, ev.z1, { school: 'arcane', n: 20, size: 0.24, life: 0.45, sweep: 0.12 });
      streak(fx, ev.x0, y + 1.1, ev.z0, ev.x1, y + 1.1, ev.z1, { school: 'arcane', n: 8, size: 0.14, life: 0.5, cell: 'star', jitter: 0.5 });
      fx.burst(ev.x1, y + 1.1, ev.z1, { school: 'arcane', n: 28, speed: 4.5, life: 0.5, size: 0.24 });
      fx.burst(ev.x1, y + 1.1, ev.z1, { school: 'arcane', n: 8, speed: 2.5, life: 0.5, size: 0.14, cell: 'star', spin: 6 });
      fx.disc(ev.x1, y + 0.06, ev.z1, { cell: 'rune_ring_1', school: 'arcane', r: 0.6, r1: 1.5, dur: 0.55, spin: 2.5, fadeIn: 0.03 });
      fx.flash(ev.x1, y + 1.2, ev.z1, 0xb98cff, 20, 0.3, 10);
    },
  },

  dashes: {
    // Blazing Step: a flame burst at the start, burning footprints along the path (2 s), a fire ring at the end
    blazing_step: {
      start(C, ev, h) {
        const fx = C.fx, p = C.pos(ev.id);
        fx.fire(p.x, p.y, p.z, { n: 8, size: 0.9, spread: 0.6, rise: 2.5, life: 0.5 });
        fx.burst(p.x, p.y + 0.8, p.z, { school: 'fire', cell: 'ember', n: 24, speed: 4.5, up: 1, life: 0.6, size: 0.12 });
        fx.flash(p.x, p.y + 1, p.z, 0xff7a1a, 25, 0.3, 10);
        h.lx = p.x; h.lz = p.z; h.side = 1; h.d = 0;
      },
      update(C, id, h, dt) {
        const fx = C.fx, p = C.pos(id);
        h.d += Math.hypot(p.x - h.lx, p.z - h.lz);
        const f = C.fwd(id);
        while (h.d >= 0.75) {
          h.d -= 0.75; h.side = -h.side;
          const x = p.x + f.z * 0.16 * h.side, z = p.z - f.x * 0.16 * h.side;
          groundMark(fx, x, p.y, z, { r: 0.2, color: 0xffb040, color2: 0x8a1a08, opacity: 0.9, life: 2, cell: 'flame_tongue', additive: true, intensity: 1.4, rot: Math.atan2(f.x, f.z) + Math.PI, hold: 0.5 });
          groundMark(fx, x, p.y, z, { r: 0.22, color: 0x1a0c06, opacity: 0.55, life: 2.2, cell: 'soft_dot', hold: 0.6 });
          const P = fx.spec(); fx.warmColors(P, 'fire'); P.x = x; P.y = p.y; P.z = z; P.vy = 0.8; P.life = 0.8 + R() * 0.8; P.size0 = 0.35; P.size1 = 0.15; P.cell = CELL.fire; P.fps = 20; P.mode = MODE.upright; P.a0 = 1; P.a1 = 0.8; P.a2 = 0; P.intensity = 1.3; fx.add.emit(P);
        }
        h.lx = p.x; h.lz = p.z;
      },
      end(C, ev, h) {
        const fx = C.fx, p = C.pos(ev.id);
        fx.ring(p.x, p.y + 0.12, p.z, { school: 'fire', r0: 0.3, r1: 2.6, dur: 0.35, thickness: 0.2 });
        fx.fire(p.x, p.y, p.z, { n: 10, size: 0.8, spread: 1.4, rise: 2, life: 0.45 });
        fx.burst(p.x, p.y + 0.3, p.z, { school: 'fire', cell: 'ember', n: 20, speed: 5, flat: true, life: 0.5, size: 0.1 });
      },
    },
  },

  zones: {
    // Meteor: the telegraph (hostile edge for an enemy's), a burning rock falling from 25 m with a fire + smoke tail,
    // its shadow growing on the decal; the landing is fx.meteor_impact
    meteor: {
      start(C, z, h) {
        const fx = C.fx, left = Math.max(0.05, z.dur - z.t), y = z.y || 0;
        h.tele = fx.telegraph(z.x, y, z.z, z.r, left, 'fire', C.enemy(z.owner), { pulse: true, linger: 0.1 });
        h.rock = C.meshes.alloc('rock'); h.ang = 0;
        const P = fx.spec(); P.size0 = P.size1 = 2.4; P.cell = CELL.soft_dot; P.c0 = P.c1 = P.c2 = 0xff7a2a; P.a0 = P.a1 = P.a2 = 0.9; P.intensity = 1.6; h.halo = fx.sprite(P);
        // the shadow on the decal: small and faint → full size and dark at the landing
        const S = fx.spec(); S.x = z.x; S.y = y + 0.05; S.z = z.z; S.mode = MODE.ground; S.life = left; S.size0 = 0.6; S.size1 = 3.2; S.cell = CELL.soft_dot;
        S.c0 = S.c1 = S.c2 = 0x080404; S.a0 = 0.1; S.a1 = 0.4; S.a2 = 0.75; S.mid = 0.6; fx.alphaPool.emit(S);
      },
      update(C, z, h, dt) {
        const fx = C.fx, u = Math.min(1, z.t / z.dur), y0 = z.y || 0, k = 1 - u;
        const x = z.x - 7 * k, y = y0 + 25 * k * k + 0.6, zz = z.z - 4 * k;
        h.ang += dt * 5;
        if (h.rock >= 0) C.meshes.placeTumble('rock', h.rock, x, y, zz, 0.9, h.ang, h.ang * 0.6);
        h.halo.set(x, y, zz);
        const n = rate(h, 'f', 70 * fx.q, dt);
        for (let i = 0; i < n; i++) {
          const P = fx.spec(); fx.warmColors(P, 'fire');
          P.x = x + (R() - 0.5) * 0.6; P.y = y + (R() - 0.5) * 0.6; P.z = zz + (R() - 0.5) * 0.6; P.vx = 7 * 0.5 + (R() - 0.5); P.vy = 3; P.vz = 4 * 0.5 + (R() - 0.5); P.drag = 2;
          P.life = 0.4 + R() * 0.3; P.size0 = 1.0 + R() * 0.6; P.size1 = P.size0 * 0.4; P.cell = i % 3 ? CELL.fire : CELL.soft_dot; P.fps = 24; P.a0 = 1; P.a1 = 0.8; P.a2 = 0; P.intensity = 1.3;
          fx.add.emit(P);
        }
        if (R() < dt * 18) mist(fx, x, y, zz, { color: 0x2a1a12, n: 1, size: 1.4, life: 1.4, opacity: 0.5, cell: 'smoke', rise: 0.4, drift: 0.4 });
      },
      end(C, z, h) { if (h.rock >= 0) C.meshes.free('rock', h.rock); h.halo.end(); h.tele.end(0.1); },
    },
  },

  states: { mana_ward: manaWard },
  buffs: { name: { 'Mana Ward': 'mana_ward' } },

  // fx/harness.js: stage distance per ability (m), wide framing of AoEs (radius), C-frame delay after the impact event
  harness: { dummy: ['warrior', 'protection'], dist: { glacial_nova: 4, flame_ring: 4, arcane_shift: 14, blazing_step: 14 }, wide: { glacial_nova: 9.5, flame_ring: 11, meteor: 5, arcane_shift: 3 },
    cDelay: { glacial_nova: 0.3, flame_ring: 0.32, arcane_shift: 0.12 }, views: { arcane_shift: ['start', 'pair', 'impact', 'impact'], blazing_step: ['start', 'pair', 'impact', 'impact'], mana_ward: ['caster', 'caster', 'caster', 'caster'], glacial_nova: ['caster', 'caster', 'caster', 'caster'], flame_ring: ['caster', 'caster', 'caster', 'caster'] } },
};
