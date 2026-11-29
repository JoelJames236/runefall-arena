// Persistent states on a champion (docs/remodel/06 §6) — buffs and debuffs drawn while they last — and the shared
// state looks of 06 §4: stun, root_<school>, slow_<school>, dot_<school>, silence, speed_<school>, overhead icons.
//
// StateFX.sync() runs every frame from SpellFX: for every fighter and every buff on it, keyOf() names the look
// ("state key"), the look's start() runs once when the key appears, update() every frame, end() when no buff with that
// key is left. One look per key per fighter (two slows from two sources = one slow look). An enemy in stealth shows
// nothing (no state may reveal him). A key nobody claims stays with the old VFX (vfx.js syncBuffs asks ownsBuff()).
//
// Keys: a class module claims buffs through its `buffs` table (by name, then fx, then type — see classes/index.js),
// else the shared rules below: stun → 'stun', silence → 'silence', root / slow / dot / speed → '<type>_<school>' with
// the school from the buff's name (the sim's names, every class: ROOT / SLOW / DOT / SPEED below), so a root is ice
// only when it is frost. Unknown names stay with the old VFX.
//
// A look: { start(C, id, b, h), update(C, id, b, h, dt), end(C, id, h), hit(C, id, h, ev) } — h is a plain object the
// look keeps its parts on (h.t: seconds since start, h.key, h.b: the newest buff). Particles are emitted per second
// with rate(h, n, dt) (no allocation); held sprites / mesh slots / decals are made in start and ended in end.
import { CELL } from './atlas-layout.js';
import { MODE } from './particles.js';
import { DFLAG } from './decals.js';
import { school as pal } from './palette.js';
import { mist, shards } from './blocks.js';
import { hasBuff } from '../../sim/sim.js';

const R = Math.random, TAU = Math.PI * 2;

// ------------------------------------------------------------------ the sim's buff names → school (all classes)
export const ROOT_SCHOOL = { Frozen: 'frost', Entangled: 'nature', Pinned: 'earth' };
export const SLOW_SCHOOL = { Chilled: 'frost', Frostbitten: 'frost', Scorched: 'fire', Concussed: 'physical', Crippled: 'physical', Crushed: 'earth', Earthbind: 'earth', Earthbound: 'earth',
  Shaken: 'earth', 'Shaken Ground': 'earth', 'Ghoul Claws': 'necrotic', Impaled: 'necrotic', 'Wolf Bite': 'storm' };
export const DOT_SCHOOL = { Ignite: 'fire', Burning: 'fire', 'Magma Burn': 'fire', 'Lava Burn': 'fire', Bleeding: 'bleed', Rake: 'bleed', Thrash: 'bleed', 'Blood Plague': 'bleed',
  'Holy Burn': 'holy', 'Serpent Sting': 'poison', 'Deadly Poison': 'poison', 'Soul Rot': 'necrotic', 'Corpse Gas': 'necrotic', 'Bone Splinters': 'necrotic',
  Moonfire: 'moon', 'Shadow Word: Pain': 'shadow', 'Curse of Agony': 'curse' };
export const SPEED_SCHOOL = { 'Shadow Haste': 'shadowstep', 'Pursuit of Justice': 'holy' };
// the same name from another class means another school (Crippling Poison vs. Crippling Slash)
const BY_CLASS = { 'Crippled:rogue': 'poison' };
// constant key strings (no string building per frame): KEYS.slow.frost === 'slow_frost'
const KEYS = {};
for (const t of ['root', 'slow', 'dot', 'speed']) { KEYS[t] = {}; for (const s of ['frost', 'fire', 'arcane', 'holy', 'shadow', 'necrotic', 'curse', 'storm', 'earth', 'nature', 'moon', 'poison', 'shadowstep', 'blood', 'physical', 'beast', 'bleed']) KEYS[t][s] = t + '_' + s; }
const TABLE = { root: ROOT_SCHOOL, slow: SLOW_SCHOOL, dot: DOT_SCHOOL, speed: SPEED_SCHOOL };
const CLS_KEY = {}; // 'Crippled' + 'rogue' → 'Crippled:rogue' without concatenating per frame
function byClass(name, cls) { let m = CLS_KEY[name]; if (!m) m = CLS_KEY[name] = {}; let k = m[cls]; if (k === undefined) k = m[cls] = BY_CLASS[name + ':' + cls] || null; return k; }

// the shared rule (after the class modules' tables): a constant key or null
export function sharedKey(b, src) {
  const t = b.type;
  if (t === 'stun') return 'stun';
  if (t === 'silence') return 'silence';
  const T = TABLE[t]; if (!T) return null;
  const s = (src && byClass(b.name, src.cls)) || T[b.name];
  return s ? KEYS[t][s] || null : null;
}
// school of a key ('slow_frost' → 'frost')
export const keySchool = key => key.slice(key.indexOf('_') + 1);

// n events at `perSec` per second this frame (fractional carry on h[slot])
export function rate(h, slot, perSec, dt) { const v = (h[slot] || 0) + perSec * dt; const n = Math.floor(v); h[slot] = v - n; return n; }

// ------------------------------------------------------------------ shared looks (06 §4)
function bodyPoint(C, id, y0, y1, r) { const p = C.pos(id); const a = R() * TAU, rr = Math.sqrt(R()) * r; p.x += Math.sin(a) * rr; p.z += Math.cos(a) * rr; p.y += y0 + R() * (y1 - y0); return p; }

const stun = {
  start(C, id, b, h) {
    const head = C.node(id, 'head_top');
    h.g = head ? C.fx.stun(head, { oy: 0.12 }) : C.fx.stun(C.node(id, 'root'), { oy: 2.15 });
    const p = C.at(id, 'head_top'); C.fx.burst(p.x, p.y + 0.1, p.z, { core: 0xfff4c0, glow: 0xffd84a, dark: 0xa87a1a, n: 10, speed: 2.4, life: 0.35, size: 0.14, cell: 'star', spin: 6 });
  },
  end(C, id, h) { h.g.end(); },
};

const silence = {
  start(C, id, b, h) {
    // over the mouth / neck: just under the eyes socket (else under head_top, else at neck height over the feet)
    const eyes = C.node(id, 'eyes'), head = C.node(id, 'head_top'), node = eyes || head || C.node(id, 'root'), oy = eyes ? -0.13 : head ? -0.32 : 1.55;
    const p = C.at(id, eyes ? 'eyes' : 'head_top'), y = eyes || head ? p.y + oy : p.y;
    h.ring = C.fx.disc(p.x, y, p.z, { cell: 'rune_ring_2', color: 0xe8d8ff, r: 0.24, dur: 0, spin: 1.1, fadeIn: 0.15, fadeOut: 0.25, follow: node, oy, alpha: 0.95 });
    C.fx.ring(p.x, y, p.z, { core: 0xd8c8ff, r0: 0.5, r1: 0.18, dur: 0.25, thickness: 0.3, alpha: 0.9 });
    C.fx.burst(p.x, y, p.z, { core: 0xffffff, glow: 0xc8b0ff, dark: 0x4a2a8a, n: 10, speed: 1.6, life: 0.4, size: 0.1, cell: 'hard_dot' });
  },
  end(C, id, h) { h.ring.end(0.2); },
};

// root_<school> (06 §4): frost — 8 ice spikes + a frost ring; nature — thorns and leaves rising to the knees + a
// green ring; earth / physical — stone shackles clamping the feet + dust. 0.25 s grow, hold, 0.3 s break.
const ROOT_LOOK = {
  frost: { cell: 'frost_crystal_1', n: 8, r: 0.42, size: 0.62, alpha: false, decal: 'ice_crack', colors: null },
  nature: { cell: 'thorn', n: 7, r: 0.36, size: 0.5, alpha: false, decal: null, colors: null },
  earth: { cell: 'stone_chip_1', n: 6, r: 0.3, size: 0.3, alpha: true, decal: null, colors: { core: 0xb8a68a, glow: 0x8a765c, dark: 0x4a3a28 } },
};
function rootLook(school) {
  const L = ROOT_LOOK[school] || ROOT_LOOK.earth;
  return {
    start(C, id, b, h) {
      const fx = C.fx, p = C.pos(id), root = C.node(id, 'root'), S = pal(school);
      h.sp = [];
      for (let k = 0; k < L.n; k++) {
        const a = k / L.n * TAU + R() * 0.3, rr = L.r * (0.85 + R() * 0.3), P = fx.spec();
        P.mode = MODE.upright; P.size0 = P.size1 = L.size * 0.2; P.cell = CELL[L.cell] + (school === 'earth' && k % 2 ? 1 : 0);
        if (L.colors) { P.c0 = P.c1 = P.c2 = L.colors.glow; } else { P.c0 = S.core; P.c1 = S.glow; P.c2 = S.glow; }
        P.a0 = P.a1 = P.a2 = L.alpha ? 0.95 : 0.9; P.intensity = L.alpha ? 1 : 1.3;
        const s = fx.sprite(P, L.alpha); s.follow(root, Math.sin(a) * rr, L.size * 0.4, Math.cos(a) * rr); s.k = 0.75 + R() * 0.5; h.sp.push(s);
      }
      h.decal = fx.decal(p.x, p.y, p.z, { r: school === 'earth' ? 0.7 : 0.85, school: school === 'earth' ? 'earth' : school, cell: L.decal ?? undefined, dur: 0, fillA: 0.16, edgeA: 0.7, follow: root, flags: L.decal ? DFLAG.runeFill : 0 });
      if (school === 'frost') { fx.burst(p.x, p.y + 0.25, p.z, { school, n: 18, speed: 2.5, life: 0.5, size: 0.16, flat: true, cell: 'snowflake', spin: 4 }); mist(fx, p.x, p.y + 0.2, p.z, { color: 0xdff4ff, n: 3, size: 0.8, life: 0.9, opacity: 0.3 }); }
      else if (school === 'earth') { mist(fx, p.x, p.y + 0.1, p.z, { color: 0x8a7a62, n: 4, size: 0.7, life: 0.8, opacity: 0.45, cell: 'dust' }); shards(fx, p.x, p.y + 0.1, p.z, { cell: 'stone_chip_2', alpha: true, core: 0xa08a6a, glow: 0x7a6a52, dark: 0x4a3a28, n: 6, speed: 2.5, size: 0.12, up: 2 }); }
      else fx.burst(p.x, p.y + 0.3, p.z, { school, n: 14, speed: 1.5, up: 1.2, life: 0.7, size: 0.18, cell: 'leaf_1', spin: 5 });
    },
    update(C, id, b, h, dt) {
      if (h.t < 0.3) { const g = Math.min(1, h.t / 0.25); for (const s of h.sp) s.size(L.size * s.k * (0.2 + 0.8 * g * (2 - g))); }
    },
    end(C, id, h) {
      const fx = C.fx, p = C.pos(id);
      for (const s of h.sp) s.end();
      h.decal.end(0.3);
      if (school === 'frost') shards(fx, p.x, p.y + 0.35, p.z, { school, n: 12, speed: 3.5, size: 0.18, life: 0.6 });
      else if (school === 'earth') shards(fx, p.x, p.y + 0.15, p.z, { cell: 'stone_chip_1', alpha: true, core: 0xa08a6a, glow: 0x7a6a52, dark: 0x4a3a28, n: 8, speed: 3, size: 0.14, life: 0.6 });
      else fx.burst(p.x, p.y + 0.3, p.z, { school, n: 10, speed: 2, life: 0.5, size: 0.16, cell: 'leaf_2', spin: 6 });
    },
  };
}

// slow_<school> (06 §4): heavy motes sinking at the feet, 6/s
const SLOW_LOOK = {
  frost: { cell: 'snowflake', size: 0.14, spin: 2 }, fire: { cell: 'ember', size: 0.12 }, poison: { cell: 'drip', size: 0.12 }, storm: { cell: 'spark', size: 0.1 },
  necrotic: { cell: 'soft_dot', size: 0.14 }, nature: { cell: 'leaf_1', size: 0.14, spin: 3 }, arcane: { cell: 'star', size: 0.1 },
  physical: { cell: 'dust', size: 0.32, alpha: 0x8a8680 }, earth: { cell: 'dust', size: 0.32, alpha: 0xa08250 },
};
function slowLook(school) {
  const L = SLOW_LOOK[school] || SLOW_LOOK.physical;
  return {
    update(C, id, b, h, dt) {
      const n = rate(h, 'r', 6 * C.fx.q, dt);
      for (let k = 0; k < n; k++) {
        const p = bodyPoint(C, id, 0.15, L.alpha ? 0.4 : 1.0, 0.45), P = C.fx.spec();
        P.x = p.x; P.y = p.y; P.z = p.z; P.vy = L.alpha ? 0.05 : -0.45; P.gravity = L.alpha ? 0 : 0.6; P.drag = 0.6; P.life = 0.9 + R() * 0.3;
        P.size0 = L.size * 1.35 * (0.8 + R() * 0.4); P.size1 = P.size0 * (L.alpha ? 1.8 : 0.5); P.cell = CELL[L.cell]; P.rot = R() * TAU; P.spin = (R() - 0.5) * (L.spin || 1);
        if (L.alpha) { P.c0 = P.c1 = P.c2 = L.alpha; P.a0 = 0.5; P.a1 = 0.35; P.a2 = 0; P.mid = 0.3; C.fx.alphaPool.emit(P); }
        else { C.fx.colors(P, school); P.a0 = 0.9; P.a1 = 0.8; P.a2 = 0; P.intensity = 1.3; C.fx.add.emit(P); }
      }
    },
  };
}

// dot_<school> (06 §4): fire — small flames on the body; bleed — blood drips; poison — green bubbles rising; shadow —
// violet tendrils; curse — violet chains flicker; holy — gold embers; moon — lilac sparks; necrotic — green smoke + bone
// flecks. 6–10 per second.
function dotLook(school) {
  return {
    update(C, id, b, h, dt) {
      const fx = C.fx;
      const n = rate(h, 'r', (school === 'fire' ? 9 : school === 'curse' ? 2.5 : 7) * fx.q, dt);
      for (let k = 0; k < n; k++) {
        const p = bodyPoint(C, id, 0.55, 1.7, 0.28), P = fx.spec();
        P.x = p.x; P.y = p.y; P.z = p.z; P.rot = R() * TAU;
        switch (school) {
          case 'fire':
            P.vy = 1.3; P.drag = 1.2; P.life = 0.45 + R() * 0.2; P.size0 = 0.36 + R() * 0.16; P.size1 = P.size0 * 0.5; P.cell = CELL.fire; P.fps = 22; P.mode = MODE.upright;
            fx.warmColors(P, 'fire'); P.a0 = 1; P.a1 = 0.85; P.a2 = 0; P.mid = 0.35; P.intensity = 1.6; fx.add.emit(P);
            if (R() < 0.15) mist(fx, p.x, p.y + 0.4, p.z, { color: 0x2a1a14, n: 1, size: 0.4, life: 0.8, opacity: 0.3, cell: 'smoke', rise: 0.8 });
            break;
          case 'bleed': case 'blood':
            P.vy = -0.2; P.gravity = 7; P.drag = 0.5; P.life = 0.55; P.size0 = 0.09; P.size1 = 0.07; P.cell = R() < 0.5 ? CELL.drip : CELL.blood_drop; P.mode = R() < 0.5 ? MODE.stretch : 0; P.stretch = 0.02;
            P.c0 = 0xb01810; P.c1 = 0x8a0a08; P.c2 = 0x4a0404; P.a0 = 0.95; P.a1 = 0.9; P.a2 = 0; P.mid = 0.6; fx.alphaPool.emit(P);
            break;
          case 'poison':
            P.vy = 0.7 + R() * 0.4; P.drag = 0.6; P.life = 0.8 + R() * 0.3; P.size0 = 0.1 + R() * 0.08; P.size1 = P.size0 * 1.3; P.cell = CELL.poison_bubble;
            fx.colors(P, 'poison'); P.a0 = 0.9; P.a1 = 0.8; P.a2 = 0; P.mid = 0.6; P.intensity = 1.3; fx.add.emit(P);
            break;
          case 'shadow':
            P.vy = 0.8; P.drag = 1; P.life = 0.6; P.size0 = 0.3; P.size1 = 0.42; P.cell = R() < 0.5 ? CELL.tendril_1 : CELL.tendril_2; P.mode = MODE.upright;
            fx.colors(P, 'shadow'); P.a0 = 0.85; P.a1 = 0.6; P.a2 = 0; P.intensity = 1.3; fx.add.emit(P);
            break;
          case 'curse': {
            const q = bodyPoint(C, id, 0.6, 1.6, 0.4);
            fx.chain(p.x, p.y, p.z, q.x, q.y + 0.2, q.z, { school: 'curse', dur: 0.35, width: 0.1, sag: 0.08, alpha: 0.8 });
            break; }
          case 'holy': case 'moon': case 'arcane':
            P.vy = 0.9; P.drag = 1; P.life = 0.6; P.size0 = 0.1; P.size1 = 0.03; P.cell = school === 'moon' ? CELL.spark : CELL.ember; P.mode = school === 'moon' ? MODE.stretch : 0; P.stretch = 0.03;
            fx.colors(P, school); P.intensity = 1.6; fx.add.emit(P);
            break;
          case 'necrotic':
            if (R() < 0.6) mist(fx, p.x, p.y, p.z, { color: 0x3a6a2a, n: 1, size: 0.4, life: 0.8, opacity: 0.35, cell: 'smoke', rise: 0.6 });
            else { P.vy = 0.5; P.gravity = 3; P.life = 0.6; P.size0 = P.size1 = 0.08; P.cell = CELL.bone_shard_1; P.spin = 6; P.c0 = P.c1 = P.c2 = 0xe8e0c8; P.a0 = 0.9; P.a1 = 0.8; P.a2 = 0; fx.alphaPool.emit(P); }
            break;
          default:
            P.vy = 0.8; P.life = 0.6; P.size0 = 0.14; P.size1 = 0.04; P.cell = CELL.soft_dot; fx.colors(P, school); fx.add.emit(P);
        }
      }
    },
  };
}

// speed_<school> (06 §4): streaks at the feet, 8/s, trailing behind the runner
function speedLook(school) {
  return {
    update(C, id, b, h, dt) {
      const n = rate(h, 'r', 10 * C.fx.q, dt); if (!n) return;
      const f = C.fwd(id);
      for (let k = 0; k < n; k++) {
        const p = bodyPoint(C, id, 0.08, 0.9, 0.35), P = C.fx.spec(); C.fx.colors(P, school);
        P.x = p.x; P.y = p.y; P.z = p.z; P.vx = -f.x * 5; P.vz = -f.z * 5; P.drag = 3; P.life = 0.3; P.size0 = 0.07; P.size1 = 0.03;
        P.cell = CELL.spark; P.mode = MODE.stretch; P.stretch = 0.05; P.intensity = 1.6; C.fx.add.emit(P);
      }
      if (school === 'shadowstep' && R() < dt * 4) { const p = C.pos(id); mist(C.fx, p.x, p.y + 0.2, p.z, { color: 0x140a20, n: 1, size: 0.5, life: 0.6, opacity: 0.4, cell: 'smoke', rise: 0.2 }); }
    },
  };
}

// overhead icon (☠ ⚑ ⚖ sigils, cracked heart): a held sprite on head_top. o: { color | school, size, oy, pulse }
export function iconLook(cell, o = {}) {
  return {
    start(C, id, b, h) {
      const head = C.node(id, 'head_top');
      h.icon = C.fx.icon(cell, head || C.node(id, 'root'), { school: o.school, color: o.color, size: o.size ?? 0.44, oy: head ? (o.oy ?? 0.42) : 2.6, intensity: o.intensity ?? 1.6 });
      const p = C.at(id, 'head_top'); C.fx.burst(p.x, p.y + 0.42, p.z, { school: o.school, core: o.color, glow: o.color, dark: o.color, n: 8, speed: 1.2, life: 0.35, size: 0.12 });
      if (o.start) o.start(C, id, b, h);
    },
    update(C, id, b, h, dt) { if (o.update) o.update(C, id, b, h, dt); },
    end(C, id, h) { h.icon.end(); if (o.end) o.end(C, id, h); },
    hit: o.hit,
  };
}

export const SHARED_STATES = { stun, silence };
for (const s of ['frost', 'nature', 'earth']) SHARED_STATES['root_' + s] = rootLook(s);
for (const s of Object.keys(SLOW_LOOK)) SHARED_STATES['slow_' + s] = slowLook(s);
for (const s of ['fire', 'bleed', 'blood', 'poison', 'shadow', 'curse', 'holy', 'moon', 'arcane', 'necrotic']) SHARED_STATES['dot_' + s] = dotLook(s);
for (const s of ['shadowstep', 'holy', 'nature', 'storm', 'arcane', 'fire', 'beast', 'physical']) SHARED_STATES['speed_' + s] = speedLook(s);

// ------------------------------------------------------------------ the manager
export class StateFX {
  // reg: the class registry (classes/index.js REG)
  constructor(reg) { this.reg = reg; this.per = []; this.frame = 0; }
  look(key) { return this.reg.states[key] || SHARED_STATES[key] || null; }
  // the state key of buff b (or a buff event { type, name, fx, src }) on fighter f; F: the fighters (for the source)
  keyOf(b, F) {
    const R = this.reg;
    let k = R.buffByName[b.name]; if (k) return typeof k === 'function' ? k(b, F) : k;
    if (b.fx) { k = R.buffByFx[b.fx]; if (k) return typeof k === 'function' ? k(b, F) : k; }
    k = R.buffByType[b.type]; if (k) return typeof k === 'function' ? k(b, F) : k;
    k = sharedKey(b, F && F[b.src]);
    return k && this.look(k) ? k : null;
  }
  sync(C, F, dt) {
    const frame = ++this.frame;
    for (let i = 0; i < F.length; i++) {
      const f = F[i]; if (!f) continue;
      const list = this.per[f.id] || (this.per[f.id] = []);
      const hide = !f.alive || (f.team !== C.myTeam && hasBuff(f, 'stealth'));
      const B = f.buffs;
      if (!hide && B) for (let j = 0; j < B.length; j++) {
        const b = B[j], key = this.keyOf(b, F); if (!key) continue;
        let h = null; for (let k = 0; k < list.length; k++) if (list[k].key === key) { h = list[k]; break; }
        if (!h) {
          const look = this.look(key); if (!look) continue;
          h = { key, look, id: f.id, b, t: 0, seen: frame };
          list.push(h);
          if (look.start) look.start(C, f.id, b, h);
        }
        if (h.seen === frame && h.b !== b) continue; // a second buff with the same key: the first one drives the look
        h.seen = frame; h.b = b;
      }
      for (let k = list.length - 1; k >= 0; k--) {
        const h = list[k];
        if (h.seen !== frame) { if (h.look.end) h.look.end(C, h.id, h); list[k] = list[list.length - 1]; list.pop(); continue; }
        h.t += dt;
        if (h.look.update) h.look.update(C, h.id, h.b, h, dt);
      }
    }
  }
  // a blow landed on fighter ev.id: looks with a hit() react (ward ripples, parry sparks)
  onDamage(C, ev) {
    const list = this.per[ev.id]; if (!list) return;
    for (let k = 0; k < list.length; k++) { const h = list[k]; if (h.look.hit) h.look.hit(C, ev.id, h, ev); }
  }
  has(id, key) { const list = this.per[id]; if (!list) return false; for (let k = 0; k < list.length; k++) if (list[k].key === key) return true; return false; }
  clear(C) { for (const list of this.per) if (list) { for (const h of list) if (h.look.end) { try { h.look.end(C, h.id, h); } catch (e) { /* the pools are cleared anyway */ } } list.length = 0; } }
  count() { let n = 0; for (const list of this.per) if (list) n += list.length; return n; }
}
