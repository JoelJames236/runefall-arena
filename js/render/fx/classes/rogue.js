// Rogue — Subtlety / Assassination (docs/remodel/06 §5.3): physical (Subtlety) or poison-green (Assassination)
// slashes, shadowstep smoke for the leaps and the fade, a ☠ mark, poisons and a plague cloud.
import { CELL } from '../atlas-layout.js';
import { MODE } from '../particles.js';
import { DFLAG } from '../decals.js';
import { spray, shards, mist, streak, afterimage, groundMark } from '../blocks.js';
import { rate, iconLook } from '../states.js';

const R = Math.random, TAU = Math.PI * 2;

const UNDEAD = { necromancer: 1, dreadknight: 1 };
const bodyOf = (C, id) => (UNDEAD[C.f(id)?.cls] ? 'undead' : 'flesh');
// the direction of a blow: from the attacker to the victim (horizontal)
function blowDir(C, ev, out) {
  const a = C.pos(ev.src), b = C.pos(ev.id); let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  out.x = dx; out.z = dz; return out;
}
const D = { x: 0, z: 1 };

// alpha-blood droplets thrown along the blow
function blood(fx, x, y, z, dx, dz, n, o = {}) {
  spray(fx, x, y, z, dx, 0.35, dz, { alpha: true, core: 0xc81a10, glow: 0x8a0a08, dark: 0x3a0404, n, speed: o.speed ?? 4, spread: o.spread ?? 0.6, life: 0.6, size: o.size ?? 0.11, shrink: 0.7, cell: 'blood_drop', gravity: 11, drag: 0.8, opacity: 0.95 });
}

// Death Mark: ☠ over the head + a red ground ring pulsing faster as the 6 s run out
const deathMark = iconLook('skull', { color: 0xff3a4a, size: 0.5, oy: 0.45,
  start(C, id, b, h) { const p = C.pos(id); h.ring = C.fx.decal(p.x, p.y, p.z, { r: 1.0, edge: 0xff2a3a, fill: 0xff2a3a, dur: 0, timer: Math.max(0.5, b.t ?? 6), flags: DFLAG.pulse, fillA: 0.1, edgeA: 1, follow: C.node(id, 'root') }); },
  end(C, id, h) { h.ring.end(0.15); } });

// Fade, as an ally sees it: a faint violet fresnel edge (the champion itself is at 0.3 opacity — world.js); enemies
// see nothing (StateFX hides every state of a stealthed enemy)
const stealth = {
  start(C, id, b, h) { const p = C.pos(id); h.shell = C.fx.shell(p.x, p.y + 1, p.z, { school: 'shadowstep', r: 0.95, opacity: 0.12, fresnel: 3.5, cell: 'noise', repeat: 3, scroll: 0.15, follow: C.node(id, 'root'), oy: 1.0 }); },
  update(C, id, b, h, dt) {
    if (rate(h, 'w', 3, dt)) { const p = C.pos(id); mist(C.fx, p.x, p.y + 0.3 + R() * 1.2, p.z, { color: 0x1a1028, n: 1, size: 0.45, life: 0.9, opacity: 0.3, cell: 'smoke', rise: 0.3, spread: 0.6 }); }
  },
  end(C, id, h) { h.shell.end(0.3); },
};

// Ambush (after Fade): the daggers' edges glow violet while it is ready
const ambush = {
  start(C, id, b, h) {
    const fx = C.fx, P = fx.spec(); P.size0 = P.size1 = 0.32; P.cell = CELL.soft_dot; P.c0 = P.c1 = P.c2 = 0x7a3aff; P.a0 = P.a1 = P.a2 = 0.85; P.intensity = 1.6;
    h.g = []; for (const n of ['tipR', 'tipL']) { const o = C.node(id, n); if (o) h.g.push(fx.sprite(P).follow(o)); }
  },
  update(C, id, b, h, dt) {
    const n = rate(h, 's', 14 * C.fx.q, dt); if (!n) return;
    for (let k = 0; k < n; k++) { // motes along a blade: between the guard (fx_core) and the tip
      const side = k % 2 ? 'tipL' : 'tipR', t = C.at(id, side), P = C.fx.spec(); C.fx.colors(P, 'shadowstep');
      P.x = t.x + (R() - 0.5) * 0.08; P.y = t.y + (R() - 0.5) * 0.08; P.z = t.z + (R() - 0.5) * 0.08; P.vy = 0.3; P.drag = 2; P.life = 0.35; P.size0 = 0.08; P.size1 = 0.02; P.cell = CELL.spark; P.intensity = 1.8;
      C.fx.add.emit(P);
    }
  },
  end(C, id, h) { for (const s of h.g) s.end(); },
};

// the Assassin's green, the Subtlety rogue's white-warm
const school = (C, id) => (C.f(id)?.spec === 'assassination' ? 'poison' : 'physical');

export default {
  cls: 'rogue',

  autos: {
    // Twin Slashes: physical trail (Assassination: poison-green) → melee_hit with the trail's arc colour
    'rogue:subtlety': { dmg(C, ev) { const p = C.hitPoint(ev), d = blowDir(C, ev, D); C.fx.meleeHit(p.x, p.y, p.z, { school: 'physical', body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) }); },
      trail(C, ev) { return C.has(ev.id, 'ambush') ? 'shadowstep' : null; } },
    'rogue:assassination': { dmg(C, ev) {
        const p = C.hitPoint(ev), d = blowDir(C, ev, D);
        C.fx.meleeHit(p.x, p.y, p.z, { school: 'poison', body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) });
        spray(C.fx, p.x, p.y, p.z, d.x, 0.2, d.z, { school: 'poison', cell: 'drip', n: 4, speed: 2.5, life: 0.5, size: 0.09, gravity: 8, spread: 0.7 });
      },
      trail(C, ev) { return C.has(ev.id, 'ambush') ? 'shadowstep' : null; } },
  },

  abilities: {
    // Viper Strike: a thrust spark + a combo-point pip flying to the rogue's chest
    viper_strike: { trail: null,
      dmg(C, ev) {
        const fx = C.fx, p = C.hitPoint(ev), d = blowDir(C, ev, D), sc = school(C, ev.src);
        spray(fx, p.x, p.y, p.z, d.x, 0.05, d.z, { school: 'physical', core: 0xffffff, glow: 0xfff0c8, n: 14, speed: 9, spread: 0.25, life: 0.22, size: 0.06, stretch: 0.03, intensity: 2 });
        fx.meleeHit(p.x, p.y, p.z, { school: sc, body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) });
        // the pip: from the wound to the rogue's chest in 0.35 s
        const c = C.at(ev.src, 'chest'), T = 0.35;
        for (let k = 0; k < 2; k++) {
          const P = fx.spec(); P.x = p.x; P.y = p.y; P.z = p.z; P.vx = (c.x - p.x) / T; P.vy = (c.y - p.y) / T; P.vz = (c.z - p.z) / T;
          P.life = T; P.size0 = k ? 0.34 : 0.13; P.size1 = k ? 0.16 : 0.08; P.cell = k ? CELL.soft_dot : CELL.hard_dot;
          P.c0 = 0xfff4c0; P.c1 = 0xffb03a; P.c2 = 0xff6a2a; P.a0 = 1; P.a1 = 1; P.a2 = 0.6; P.mid = 0.6; P.intensity = 2; P.delay = 0.05;
          fx.add.emit(P);
        }
      } },
    // Gutting Edge: a blood spray scaled by the combo points spent (the damage), a gold arc at 4+ (big)
    gutting_edge: { trail: 'blood',
      dmg(C, ev) {
        const fx = C.fx, p = C.hitPoint(ev), d = blowDir(C, ev, D), k = Math.min(1, Math.max(0, (ev.amt - 60) / 340));
        blood(fx, p.x, p.y, p.z, d.x, d.z, Math.round(6 + 26 * k), { speed: 3 + 4 * k, size: 0.1 + 0.05 * k });
        fx.meleeHit(p.x, p.y, p.z, { school: ev.big ? 'holy' : 'blood', body: bodyOf(C, ev.id), crit: ev.crit || ev.big, yaw: Math.atan2(d.x, d.z) });
        if (ev.big) fx.ring(p.x, p.y, p.z, { school: 'holy', r0: 0.3, r1: 1.6, dur: 0.25, thickness: 0.14, faceCamera: true });
      } },
    // Skull Crack: a gold impact star at the jaw + a white ring at head_top (then the stun state)
    skull_crack: { trail: null,
      dmg(C, ev) {
        const fx = C.fx, j = C.at(ev.id, 'eyes'); j.y -= 0.12;
        fx.disc(j.x, j.y, j.z, { cell: 'star', color: 0xffd84a, r: 0.22, r1: 0.6, dur: 0.22, faceCamera: true, spin: 4, fadeIn: 0.01 });
        fx.burst(j.x, j.y, j.z, { core: 0xfff4c0, glow: 0xffd84a, dark: 0xa87a1a, n: 16, speed: 5, life: 0.3, size: 0.07, cell: 'spark', mode: MODE.stretch, stretch: 0.03, intensity: 2 });
        const h = C.at(ev.id, 'head_top');
        fx.ring(h.x, h.y, h.z, { core: 0xffffff, r0: 0.15, r1: 0.75, dur: 0.3, thickness: 0.22, alpha: 0.95 });
        fx.flash(j.x, j.y, j.z, 0xffd27a, 18, 0.2, 8);
      } },
    shadow_leap: {},   // blinks.shadow_leap
    // Fade: a wrap of black smoke spiralling up the body
    fade: {
      ab(C, ev) {
        const fx = C.fx, p = C.pos(ev.id);
        for (let k = 0; k < fx.n(16); k++) {
          const a = k / 16 * TAU * 2, h = k / 16 * 1.8, P = fx.spec();
          P.x = p.x + Math.sin(a) * 0.45; P.y = p.y + 0.1 + h; P.z = p.z + Math.cos(a) * 0.45; P.vx = Math.cos(a) * 0.9; P.vy = 0.4; P.vz = -Math.sin(a) * 0.9; P.drag = 1.5;
          P.life = 0.9 + R() * 0.3; P.size0 = 0.55; P.size1 = 0.95; P.cell = CELL.smoke; P.rot = R() * TAU; P.spin = 1.5; P.c0 = 0x2a1a40; P.c1 = 0x160c24; P.c2 = 0x0a0418; P.a0 = 0.75; P.a1 = 0.55; P.a2 = 0; P.mid = 0.35; P.delay = k / 16 * 0.3;
          fx.alphaPool.emit(P);
        }
        fx.burst(p.x, p.y + 1, p.z, { school: 'shadowstep', n: 14, speed: 1.6, up: 0.6, life: 0.7, size: 0.16 });
      } },
    // Death Mark: a violet streak from the dagger tip to the target (the ☠ and the ring are the state)
    death_mark: {
      ab(C, ev) {
        if (ev.tid < 0) return;
        C.release(ev.id, () => {
          const fx = C.fx, a = C.at(ev.id, 'tip'), b = C.at(ev.tid, 'chest');
          fx.beam(a.x, a.y, a.z, b.x, b.y, b.z, { school: 'shadowstep', width: 0.16, dur: 0.3, samples: 10 });
          streak(fx, a.x, a.y, a.z, b.x, b.y, b.z, { school: 'shadowstep', n: 16, size: 0.16, life: 0.4, sweep: 0.12 });
          fx.burst(b.x, b.y, b.z, { core: 0xffd0d8, glow: 0xff3a4a, dark: 0x3a0010, n: 14, speed: 3, life: 0.4, size: 0.16 });
        });
      } },
    // Envenom (Assassination): a green splash + poison drips
    envenom: { trail: 'poison',
      dmg(C, ev) {
        const fx = C.fx, p = C.hitPoint(ev), d = blowDir(C, ev, D), k = ev.big ? 1.5 : 1;
        fx.meleeHit(p.x, p.y, p.z, { school: 'poison', body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) });
        spray(fx, p.x, p.y, p.z, d.x, 0.4, d.z, { school: 'poison', cell: 'drip', n: Math.round(14 * k), speed: 4, life: 0.6, size: 0.12, gravity: 9, spread: 0.8, intensity: 1.5 });
        fx.burst(p.x, p.y, p.z, { school: 'poison', cell: 'poison_bubble', n: Math.round(10 * k), speed: 1.6, up: 0.8, life: 0.8, size: 0.14, drag: 1.5 });
        mist(fx, p.x, p.y - 0.2, p.z, { color: 0x6a9a3a, n: 2, size: 0.6, life: 0.7, opacity: 0.3 });
      } },
    // Crippling Poison: a green slash at the knees (then slow_poison + dot_poison)
    crippling_poison: { trail: 'poison',
      dmg(C, ev) {
        const fx = C.fx, t = C.pos(ev.id), d = blowDir(C, ev, D);
        fx.meleeHit(t.x - d.x * 0.3, t.y + 0.55, t.z - d.z * 0.3, { school: 'poison', body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) });
        spray(fx, t.x - d.x * 0.3, t.y + 0.55, t.z - d.z * 0.3, d.x, 0, d.z, { school: 'poison', cell: 'drip', n: 8, speed: 3, life: 0.5, size: 0.1, gravity: 8 });
      } },
    // Plague Cloud: a glass vial arcs to the spot and shatters (the cloud is the zone)
    plague_cloud: {
      ab(C, ev) {
        if (ev.tid < 0) return;
        C.release(ev.id, () => {
          const a = C.at(ev.id, 'spell_r'), b = C.pos(ev.tid); b.y += 0.3;
          C.toss({ mesh: 'vial', from: a.clone(), to: b.clone(), dur: 0.4, arc: 1.6, spin: 12, len: 0.22,
            trail(C, x, y, z) { const P = C.fx.spec(); C.fx.colors(P, 'poison'); P.x = x; P.y = y; P.z = z; P.life = 0.3; P.size0 = 0.12; P.size1 = 0.03; P.intensity = 1.4; C.fx.add.emit(P); },
            land(C, x, y, z) {
              const fx = C.fx;
              shards(fx, x, y, z, { core: 0xf0ffd8, glow: 0xb8f070, dark: 0x4a8a2a, cell: 'frost_crystal_3', n: 14, speed: 4, up: 2, size: 0.12, life: 0.6 });
              spray(fx, x, y, z, 0, 1, 0, { school: 'poison', cell: 'drip', n: 16, speed: 4, spread: 1, life: 0.7, size: 0.13, gravity: 9 });
              fx.burst(x, y, z, { school: 'poison', n: 18, speed: 3, life: 0.5, size: 0.3 });
              mist(fx, x, y, z, { color: 0x5a8a2a, n: 6, size: 1.4, life: 1.2, opacity: 0.45, spread: 1.5 });
              fx.flash(x, y + 0.5, z, 0x9be36a, 18, 0.3, 10);
            } });
        });
      } },
  },

  blinks: {
    // Shadow Leap: black smoke at the start, a dark afterimage (0.3 s), violet smoke where the rogue reappears
    shadow_leap(C, ev) {
      const fx = C.fx, y = C.f(ev.id)?.y ?? 0;
      afterimage(fx, ev.x0, y, ev.z0, { school: 'shadowstep', dark: true, dur: 0.32 });
      mist(fx, ev.x0, y + 0.6, ev.z0, { color: 0x08040c, n: 8, size: 1.3, life: 1.0, opacity: 0.9, cell: 'smoke', spread: 0.8, rise: 0.5 });
      mist(fx, ev.x1, y + 0.8, ev.z1, { color: 0x4a2a8a, color1: 0x24104a, color2: 0x0a0418, n: 9, size: 1.2, life: 1.0, opacity: 0.8, cell: 'smoke', spread: 0.9, rise: 0.5 });
      fx.burst(ev.x1, y + 1, ev.z1, { school: 'shadowstep', n: 22, speed: 3.5, life: 0.5, size: 0.18 });
      fx.burst(ev.x1, y + 1, ev.z1, { school: 'shadowstep', n: 10, speed: 5, life: 0.3, size: 0.06, cell: 'spark', mode: MODE.stretch, stretch: 0.03 });
      fx.ring(ev.x1, y + 0.08, ev.z1, { school: 'shadowstep', r0: 0.3, r1: 1.8, dur: 0.35, thickness: 0.18 });
    },
  },

  fx: {
    // the mark detonates: a red pillar and a burst
    death_mark_pop(C, ev) {
      const fx = C.fx, p = ev.id >= 0 && C.f(ev.id) ? C.pos(ev.id) : { x: ev.x, y: 0, z: ev.z }, x = p.x, y = p.y, z = p.z;
      fx.pillar(x, y, z, { color: 0xff2a3a, r: 0.9, h: 7, dur: 0.6, alpha: 0.85 });
      fx.burst(x, y + 1.3, z, { core: 0xffd0d8, glow: 0xff2a3a, dark: 0x3a0010, n: 60, speed: 8, life: 0.8, size: 0.4, drag: 2.5 });
      blood(fx, x, y + 1.3, z, 0, 0, 20, { spread: 1, speed: 5 });
      fx.flashSphere(x, y + 1.3, z, { color: 0xff2a3a, r0: 0.3, r1: 2.4, dur: 0.4, alpha: 0.55 });
      fx.ring(x, y + 0.1, z, { color: 0xff2a3a, core: 0xff2a3a, r0: 0.5, r1: 3.5, dur: 0.45, thickness: 0.12 });
      fx.flash(x, y + 1.5, z, 0xff2a4a, 60, 0.4, 14);
      mist(fx, x, y + 1, z, { color: 0x200010, n: 10, size: 1.3, life: 1.3, opacity: 0.65, cell: 'smoke', spread: 1.2, rise: 0.8 });
    },
  },

  zones: {
    // Plague Cloud (r 6, 6 s): green fog over a decal (hostile red-orange edge for an enemy's) and rising poison bubbles
    plague: {
      start(C, z, h) {
        const y = z.y || 0;
        h.dec = C.fx.decal(z.x, y, z.z, { r: z.r, school: 'poison', hostile: C.enemy(z.owner), dur: 0, fillA: 0.14, edgeA: 0.95, fadeIn: 0.5, cell: 'noise', spin: 0.15, flags: DFLAG.runeFill });
      },
      update(C, z, h, dt) {
        const fx = C.fx, y = z.y || 0;
        if (h.t < 0.45) return; // the vial is still in the air
        const n = rate(h, 'm', 7 * fx.q, dt);
        for (let k = 0; k < n; k++) { const a = R() * TAU, r = Math.sqrt(R()) * z.r * 0.85; mist(fx, z.x + Math.sin(a) * r, y + 0.4, z.z + Math.cos(a) * r, { color: 0x6aa83a, color1: 0x4a8a2a, color2: 0x2a4a10, n: 1, size: 2.0, life: 1.8, opacity: 0.3, cell: 'smoke', rise: 0.25, spread: 0.5 }); }
        const b = rate(h, 'b', 12 * fx.q, dt);
        for (let k = 0; k < b; k++) {
          const a = R() * TAU, r = Math.sqrt(R()) * z.r * 0.9, P = fx.spec(); fx.colors(P, 'poison');
          P.x = z.x + Math.sin(a) * r; P.y = y + 0.1; P.z = z.z + Math.cos(a) * r; P.vy = 0.8 + R() * 0.6; P.drag = 0.5; P.life = 1.1; P.size0 = 0.12 + R() * 0.1; P.size1 = P.size0 * 1.3;
          P.cell = CELL.poison_bubble; P.a0 = 0.9; P.a1 = 0.8; P.a2 = 0; P.mid = 0.7; P.intensity = 1.3; fx.add.emit(P);
        }
      },
      end(C, z, h) { h.dec.end(0.5); },
    },
  },

  states: { death_mark: deathMark, stealth, ambush },
  buffs: { type: { mark: 'death_mark', stealth: 'stealth', ambush: 'ambush' } },

  harness: { dummy: ['warrior', 'protection'], dist: { shadow_leap: 9, plague_cloud: 10 }, wide: { plague_cloud: 6 }, cDelay: { plague_cloud: 0.9 },
    views: { fade: ['caster', 'caster', 'caster', 'caster'], shadow_leap: ['start', 'pair', 'impact', 'impact'], death_mark: ['caster', 'pair', 'target', 'target'], plague_cloud: ['caster', 'pair', 'target', 'target'] } },
};
