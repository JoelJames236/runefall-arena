// Shared effect building blocks (docs/remodel/06 §4) on top of the FX pools — the event-time looks every class
// module draws with (pops, shards, sprays, mist, ground marks, cracks, streaks, shockwaves, gathers, afterimages)
// and the cast handle (cast_circle + hand_gather + the growing orb). The persistent ones (stun, root_<school>,
// slow_<school>, dot_<school>, silence, speed, icons) are in states.js; projectile looks in projectiles.js.
//
// Every function takes the FX instance first and plain numbers (no vectors kept): call them from a handler with
// positions read from the context (C.at / C.pos). Counts go through fx.n() (quality scaling). Nothing here allocates
// per frame; a call writes particles into the ring buffers and spawns pooled mesh / decal / ribbon slots.
import { CELL } from './atlas-layout.js';
import { MODE } from './particles.js';
import { DFLAG } from './decals.js';
import { school as pal } from './palette.js';

const R = Math.random, TAU = Math.PI * 2;
export const cellOf = c => (typeof c === 'number' ? c : CELL[c] ?? CELL.soft_dot);

// random unit vector (written into a reusable object)
const U = { x: 0, y: 0, z: 0 };
function unit() { const u = R() * 2 - 1, th = R() * TAU, s = Math.sqrt(1 - u * u); U.x = s * Math.cos(th); U.y = u; U.z = s * Math.sin(th); return U; }

// ------------------------------------------------------------------ particles
// a cone of particles along (dx, dy, dz): thrusts, parries, muzzle sprays, splashes.
// o: { school | core/glow/dark, n, speed, spread (0 = a line … 1 = a hemisphere), life, size, cell, stretch (velocity
//      streaks), gravity, drag, alpha (alpha pool), intensity, spin, shrink }
export function spray(fx, x, y, z, dx, dy, dz, o = {}) {
  const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
  const n = fx.n(o.n ?? 12), sp = o.speed ?? 6, spread = o.spread ?? 0.45, pool = o.alpha ? fx.alphaPool : fx.add, cell = cellOf(o.cell ?? (o.stretch ? 'spark' : 'soft_dot'));
  for (let i = 0; i < n; i++) {
    const P = fx.spec(); fx.colors(P, o.school, o); const r = unit(), v = sp * (0.45 + 0.55 * R());
    let vx = dx + r.x * spread, vy = dy + r.y * spread, vz = dz + r.z * spread; const k = v / (Math.hypot(vx, vy, vz) || 1);
    P.x = x; P.y = y; P.z = z; P.vx = vx * k; P.vy = vy * k + (o.up || 0); P.vz = vz * k;
    P.life = (o.life ?? 0.35) * (0.6 + 0.6 * R()); P.size0 = (o.size ?? 0.08) * (0.7 + 0.6 * R()); P.size1 = P.size0 * (o.shrink ?? 0.3);
    P.gravity = o.gravity ?? 0; P.drag = o.drag ?? 3; P.cell = cell; P.rot = R() * TAU; P.spin = (R() - 0.5) * (o.spin || 0);
    if (o.stretch) { P.mode = MODE.stretch; P.stretch = o.stretch; }
    P.intensity = o.intensity ?? 1.6;
    if (o.alpha) { P.a0 = o.opacity ?? 0.95; P.a1 = (o.opacity ?? 0.95) * 0.8; P.a2 = 0; P.mid = 0.4; }
    P.delay = o.delay ? R() * o.delay : 0;
    pool.emit(P);
  }
}

// shards flying out and falling (frost crystals, glass, bone, stone chips). o: { cell, school | colours, n, speed, up,
//   life, size, gravity, spin, alpha (alpha pool, opaque matter), mode (MODE.stretch to streak), flat }
export function shards(fx, x, y, z, o = {}) {
  fx.burst(x, y, z, { cell: o.cell ?? 'frost_crystal_1', school: o.school, core: o.core, glow: o.glow, dark: o.dark, n: o.n ?? 14, speed: o.speed ?? 6, up: o.up ?? 1.5, life: o.life ?? 0.8,
    size: o.size ?? 0.22, shrink: o.shrink ?? 0.7, gravity: o.gravity ?? 11, drag: o.drag ?? 1, spin: o.spin ?? 10, alpha: !!o.alpha, intensity: o.intensity ?? 1.4, flat: o.flat, mode: o.mode, stretch: o.stretch, spread: o.spreadPos });
}

// soft school pop: sparks + motes + a sphere flash + a light (the default impact). o: { n, size, speed, light, flash, ring }
export function pop(fx, x, y, z, school, o = {}) {
  const S = pal(school), s = o.size ?? 1;
  fx.burst(x, y, z, { school, n: o.n ?? 18, speed: (o.speed ?? 5) * s, life: 0.4, size: 0.24 * s, drag: 3.5, intensity: 1.5 });
  fx.burst(x, y, z, { school, n: Math.round((o.n ?? 18) * 0.6), speed: (o.speed ?? 5) * 1.6 * s, life: 0.28, size: 0.06 * s, cell: 'spark', mode: MODE.stretch, stretch: 0.03, drag: 3, intensity: 1.8 });
  if (o.flash !== false) fx.flashSphere(x, y, z, { color: S.glow, r0: 0.15 * s, r1: 0.9 * s, dur: 0.2, alpha: 0.45 });
  if (o.ring) fx.ring(x, y, z, { core: S.glow, r0: 0.2 * s, r1: 1.4 * s, dur: 0.22, thickness: 0.14, alpha: 0.8, faceCamera: true });
  if (o.light !== false) fx.flash(x, y, z, S.glow, o.light ?? 14 * s, 0.2, 10);
}

// pale puffs (frost mist, poison fog, dust): alpha pool. o: { school | color, n, size, life, rise, spread, opacity, cell ('mist' | 'dust' | 'smoke'), drift }
export function mist(fx, x, y, z, o = {}) {
  const n = fx.n(o.n ?? 6), S = pal(o.school), col = o.color ?? S.core, cell = o.cell === 'smoke' ? CELL.smoke : cellOf(o.cell ?? 'mist');
  for (let i = 0; i < n; i++) {
    const P = fx.spec(); const sp = o.spread ?? 0.8;
    P.x = x + (R() - 0.5) * sp; P.y = y + (R() - 0.3) * sp * 0.4; P.z = z + (R() - 0.5) * sp;
    const dr = o.drift ?? 0.6; P.vx = (R() - 0.5) * dr * 2; P.vy = (o.rise ?? 0.3) * (0.5 + R()); P.vz = (R() - 0.5) * dr * 2; P.drag = 0.9;
    P.life = (o.life ?? 1.2) * (0.75 + 0.5 * R()); P.size0 = (o.size ?? 1.0) * (0.6 + 0.5 * R()); P.size1 = P.size0 * (o.grow ?? 1.8);
    P.cell = cell; P.rot = R() * TAU; P.spin = (R() - 0.5) * 0.8;
    P.c0 = col; P.c1 = o.color1 ?? col; P.c2 = o.color2 ?? col; P.a0 = o.opacity ?? 0.45; P.a1 = (o.opacity ?? 0.45) * 0.7; P.a2 = 0; P.mid = 0.35;
    P.delay = o.delay ? R() * o.delay : 0;
    fx.alphaPool.emit(P);
  }
}

// a mark lying flat on the ground (scorch, crater, shadow, frost patch). Alpha pool, so it can be dark.
// o: { r, color, opacity, life, cell, grow (end size / start size), fadeIn (0..1 of life), rot, additive, intensity, delay }
export function groundMark(fx, x, y, z, o = {}) {
  const P = fx.spec(), add = !!o.additive;
  P.x = x; P.y = y + (o.lift ?? 0.03); P.z = z; P.mode = MODE.ground; P.life = o.life ?? 3;
  P.size0 = (o.r ?? 1.4) * 2 * (o.grow0 ?? 1); P.size1 = (o.r ?? 1.4) * 2 * (o.grow ?? 1);
  P.cell = cellOf(o.cell ?? 'soft_dot'); P.rot = o.rot ?? R() * TAU;
  const c = o.color ?? 0x140a06; P.c0 = o.color0 ?? c; P.c1 = c; P.c2 = o.color2 ?? c;
  const a = o.opacity ?? 0.6; P.a0 = o.fadeIn ? 0 : a; P.a1 = a; P.a2 = 0; P.mid = o.fadeIn ?? o.hold ?? 0.6;
  P.intensity = o.intensity ?? 1; P.delay = o.delay || 0;
  (add ? fx.add : fx.alphaPool).emit(P);
}

// glowing cracks on the ground: an additive decal with the ice-crack runes (frost cracks, lava cracks, rifts).
// o: { r, school | color, dur, fadeOut, edgeA, fillA, yaw }
export function cracks(fx, x, y, z, o = {}) {
  return fx.decal(x, y, z, { r: o.r ?? 1.2, school: o.school, edge: o.color, fill: o.color, cell: 'ice_crack', dur: o.dur ?? 1.2, fadeIn: 0.05, fadeOut: o.fadeOut ?? 0.8, edgeA: o.edgeA ?? 0, fillA: o.fillA ?? 0.06, flags: DFLAG.runeFill, yaw: o.yaw ?? R() * TAU });
}

// particles along a segment A → B (blink lines, mark streaks). o: { school | colours, n, size, life, jitter, cell, drift, stretch }
export function streak(fx, ax, ay, az, bx, by, bz, o = {}) {
  const n = fx.n(o.n ?? 20), j = o.jitter ?? 0.12, cell = cellOf(o.cell ?? 'soft_dot');
  const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz) || 1;
  for (let i = 0; i < n; i++) {
    const u = (i + R() * 0.5) / n, P = fx.spec(); fx.colors(P, o.school, o);
    P.x = ax + dx * u + (R() - 0.5) * j; P.y = ay + dy * u + (R() - 0.5) * j; P.z = az + dz * u + (R() - 0.5) * j;
    const dr = o.drift ?? 0.4; P.vx = (R() - 0.5) * dr + dx / L * (o.along ?? 0); P.vy = (R() - 0.5) * dr + (o.rise ?? 0); P.vz = (R() - 0.5) * dr + dz / L * (o.along ?? 0); P.drag = 2;
    P.life = (o.life ?? 0.4) * (0.7 + 0.5 * R()); P.size0 = (o.size ?? 0.2) * (0.7 + 0.6 * R()); P.size1 = P.size0 * 0.25;
    P.cell = cell; P.rot = R() * TAU; P.intensity = o.intensity ?? 1.4; P.delay = (o.sweep ?? 0) * u;
    if (o.stretch) { P.mode = MODE.stretch; P.stretch = o.stretch; P.vx += dx / L * 2; P.vy += dy / L * 2; P.vz += dz / L * 2; }
    fx.add.emit(P);
  }
}

// a rune flash: a rune disc facing the camera that pops (scales up, fades). o: { cell, r, r1, dur, spin }
export function runeFlash(fx, x, y, z, school, o = {}) {
  return fx.disc(x, y, z, { cell: o.cell ?? 'rune_ring_1', school, r: o.r ?? 0.35, r1: o.r1 ?? 0.9, dur: o.dur ?? 0.3, fadeIn: 0.02, fadeOut: (o.dur ?? 0.3) * 0.8, spin: o.spin ?? 3, faceCamera: true, alpha: o.alpha ?? 1, color: o.color });
}

// a shockwave along the ground: a flat ring + a dust ring rolling out. o: { school | core (ring colour), r, dur, thickness, dust (0 = none), dustColor }
export function shockwave(fx, x, y, z, o = {}) {
  const r = o.r ?? 4;
  fx.ring(x, y + 0.08, z, { school: o.school, core: o.core, r0: 0.3, r1: r, dur: o.dur ?? 0.45, thickness: o.thickness ?? 0.1, alpha: o.alpha ?? 0.9 });
  const n = fx.n(o.dust ?? 14);
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + R() * 0.3, P = fx.spec(), v = r * (1.6 + R() * 0.8);
    P.x = x + Math.sin(a) * 0.4; P.y = y + 0.15; P.z = z + Math.cos(a) * 0.4; P.vx = Math.sin(a) * v; P.vy = 0.4 + R() * 0.6; P.vz = Math.cos(a) * v; P.drag = 3.2;
    P.life = 0.8 + R() * 0.5; P.size0 = 0.5 + R() * 0.4; P.size1 = P.size0 * 2.4; P.cell = CELL.dust; P.rot = R() * TAU; P.spin = (R() - 0.5);
    const c = o.dustColor ?? 0x8a7a62; P.c0 = c; P.c1 = c; P.c2 = c; P.a0 = 0.55; P.a1 = 0.35; P.a2 = 0; P.mid = 0.3;
    fx.alphaPool.emit(P);
  }
}

// particles drawn inward into a point (hand_gather, souls into a skull). o: { school | colours, n, r, life, size, cell, stretch, swirl }
export function gather(fx, x, y, z, o = {}) {
  const n = o.n ?? 1, r = o.r ?? 0.6, life = o.life ?? 0.32, cell = cellOf(o.cell ?? 'soft_dot');
  for (let i = 0; i < n; i++) {
    const d = unit(), P = fx.spec(); fx.colors(P, o.school, o);
    const rr = r * (0.75 + R() * 0.5);
    P.x = x + d.x * rr; P.y = y + d.y * rr; P.z = z + d.z * rr;
    P.vx = -d.x * rr / life; P.vy = -d.y * rr / life; P.vz = -d.z * rr / life; P.drag = 0;
    P.life = life; P.size0 = (o.size ?? 0.08) * (0.7 + R() * 0.6); P.size1 = P.size0 * 0.5; P.cell = cell; P.rot = R() * TAU; P.spin = o.spin || 0;
    if (o.stretch) { P.mode = MODE.stretch; P.stretch = o.stretch; }
    P.a0 = 0.15; P.a1 = 1; P.a2 = 0.9; P.mid = 0.45; P.intensity = o.intensity ?? 1.7;
    fx.add.emit(P);
  }
}

// a body-sized afterimage where someone vanished: arcane / holy etc. as a fading light column (cylinder), dark schools
// as a stack of dark smoke (alpha). o: { school, dark (true: smoke silhouette), dur, h, r, yaw }
export function afterimage(fx, x, y, z, o = {}) {
  const dur = o.dur ?? 0.32, h = o.h ?? 1.9, S = pal(o.school);
  if (o.dark) {
    for (let k = 0; k < 6; k++) { // a body-shaped stack of dark smoke: legs, torso, shoulders, head
      const P = fx.spec(), hk = (k + 0.5) / 6;
      P.x = x + (R() - 0.5) * 0.12; P.y = y + h * hk; P.z = z + (R() - 0.5) * 0.12; P.vy = 0.3; P.drag = 1;
      P.life = dur * 1.8; P.size0 = (k === 5 ? 0.6 : k >= 3 ? 0.95 : 0.75) * (o.r ?? 1); P.size1 = P.size0 * 1.4; P.cell = CELL.smoke; P.fps = 6; P.rot = R() * TAU; P.spin = (R() - 0.5) * 1.5;
      P.c0 = S.dark; P.c1 = S.dark; P.c2 = S.dark; P.a0 = 0.95; P.a1 = 0.75; P.a2 = 0; P.mid = 0.4;
      fx.alphaPool.emit(P);
    }
    fx.burst(x, y + h * 0.5, z, { school: o.school, n: 8, speed: 1, life: dur * 1.4, size: 0.18, up: 0.4, spread: 0.6 });
    return;
  }
  fx.pillar(x, y, z, { school: o.school, color: o.color, r: (o.r ?? 1) * 0.38, h, dur, alpha: 0.55, shrink: 0.2, scroll: 0.6, cell: 'noise' });
  fx.burst(x, y + h * 0.5, z, { school: o.school, n: 14, speed: 0.8, up: 0.6, life: dur * 1.8, size: 0.16, spread: 0.7, cell: 'soft_dot' });
}

// ------------------------------------------------------------------ cast handle (06 §4 cast_circle + hand_gather)
// A cast in progress: the rune circle at the feet (fills clockwise with the cast, follows the feet), particles drawn
// into the gather point (30/s at 0 % → 90/s at 100 %), an orb there growing 0.15 → 0.5 m. Made by SpellFX when a
// fighter starts casting an ability whose class module gives it a `cast` entry; updated every frame with the cast's
// progress; ended when the cast ends (done: the spell went off; else interrupted → a grey fizzle).
// def: { school, r (circle), at ('tip' | 'fx_core' | 'spell_l' | 'above' | 'focus'), orb: [size0, size1] | false,
//        gather: { r, cell, size } | false, circle: false, extra(C, id, h, prog, dt), end(C, id, h, done) }
export class CastFX {
  constructor() { this.circle = null; this.core = null; this.halo = null; this.acc = 0; this.ab = ''; this.def = null; this.school = 'arcane'; this.prog = 0; this.x = 0; this.y = 0; this.z = 0; this.data = {}; }
  start(C, id, abId, def, school, dur) {
    const fx = C.fx; this.ab = abId; this.def = def; this.school = school; this.acc = 0; this.prog = 0; this.data = {};
    const p = C.pos(id);
    this.circle = def.circle === false ? null : fx.castCircle(p.x, p.y, p.z, school, dur, { r: def.r ?? 1.1, follow: C.node(id, 'root') });
    const g = this.point(C, id), S = school;
    if (def.orb !== false) {
      const P = fx.spec(); P.size0 = P.size1 = 0.15; P.cell = CELL.soft_dot; P.c0 = P.c1 = P.c2 = pal(S).glow; P.a0 = P.a1 = P.a2 = 0.9; P.intensity = 1.6;
      this.halo = fx.sprite(P);
      P.size0 = P.size1 = 0.06; P.cell = CELL.hard_dot; P.c0 = P.c1 = P.c2 = pal(S).core; P.intensity = 2;
      this.core = fx.sprite(P);
      this.halo.set(g.x, g.y, g.z); this.core.set(g.x, g.y, g.z);
    }
    // the cast-start burst, in the spell's school (06 §3: never white)
    fx.burst(g.x, g.y, g.z, { school: S, n: 12, speed: 2, life: 0.4, size: 0.2, drag: 3 });
    if (def.start) def.start(C, id, this);
    return this;
  }
  point(C, id) {
    const at = this.def.at || 'tip';
    if (at === 'above') { const h = C.at(id, 'head_top'); h.y += 0.55; return h; }
    return C.at(id, at);
  }
  update(C, id, prog, dt) {
    const fx = C.fx, def = this.def; this.prog = prog;
    const g = this.point(C, id); this.x = g.x; this.y = g.y; this.z = g.z;
    const [s0, s1] = def.orb || [0.15, 0.5];
    if (this.halo) { this.halo.set(g.x, g.y, g.z).size(s0 + (s1 - s0) * prog); this.core.set(g.x, g.y, g.z).size((s0 + (s1 - s0) * prog) * 0.38); }
    if (def.gather !== false) {
      this.acc += dt * (30 + 60 * prog) * fx.q;
      const G = def.gather || {};
      let n = 0; while (this.acc >= 1 && n < 6) { this.acc--; n++; }
      if (n) gather(fx, g.x, g.y, g.z, { school: this.school, n, r: G.r ?? 0.6, cell: G.cell, size: G.size ?? 0.07, life: 0.3, stretch: G.stretch });
    }
    if (def.extra) def.extra(C, id, this, prog, dt);
  }
  end(C, id, done) {
    const fx = C.fx;
    if (this.circle) this.circle.end(done ? 0.2 : 0.12);
    if (this.halo) { this.halo.end(); this.core.end(); }
    if (!done) { fx.burst(this.x, this.y, this.z, { school: 'physical', core: 0xb8b8c0, glow: 0x8a8a90, dark: 0x404048, n: 8, speed: 1.6, life: 0.4, size: 0.16 }); mist(fx, this.x, this.y, this.z, { color: 0x50505a, n: 2, size: 0.5, life: 0.6, opacity: 0.3 }); }
    if (this.def.end) this.def.end(C, id, this, done);
    this.circle = this.halo = this.core = null;
  }
}
