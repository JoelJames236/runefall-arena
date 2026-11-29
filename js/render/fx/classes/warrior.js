// Warrior — Protection / Arms (docs/remodel/06 §5.4): physical blows, blood for the rending strikes, earth for the
// charges and leaps, an iron shield wall, whirling blade rings.
import { CELL } from '../atlas-layout.js';
import { MODE } from '../particles.js';
import { spray, shards, mist, shockwave, cracks, groundMark } from '../blocks.js';
import { rate, iconLook } from '../states.js';

const R = Math.random, TAU = Math.PI * 2;

const UNDEAD = { necromancer: 1, dreadknight: 1 };
const bodyOf = (C, id) => (UNDEAD[C.f(id)?.cls] ? 'undead' : 'flesh');
const D = { x: 0, z: 1 };
function blowDir(C, ev, out) { const a = C.pos(ev.src), b = C.pos(ev.id); let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; out.x = dx / l; out.z = dz / l; return out; }
function blood(fx, x, y, z, dx, dz, n, o = {}) {
  spray(fx, x, y, z, dx, 0.35, dz, { alpha: true, core: 0xc81a10, glow: 0x8a0a08, dark: 0x3a0404, n, speed: o.speed ?? 4.5, spread: o.spread ?? 0.6, life: 0.65, size: o.size ?? 0.12, shrink: 0.7, cell: 'blood_drop', gravity: 11, drag: 0.8, opacity: 0.95 });
}
const STEEL = 0xc8d0dc, RED_STEEL = 0xff8a7a;
const dustPuff = (fx, x, y, z, n = 3, c = 0x8a7a62) => mist(fx, x, y, z, { color: c, n, size: 0.7, life: 0.8, opacity: 0.45, cell: 'dust', rise: 0.3, spread: 0.5 });

// the warrior's plain blow: sparks + the weapon-trail arc (+ dust for the great axe)
function axeHit(C, ev, dust) {
  const p = C.hitPoint(ev), d = blowDir(C, ev, D);
  C.fx.meleeHit(p.x, p.y, p.z, { school: 'physical', body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) });
  if (dust) { const t = C.pos(ev.id); dustPuff(C.fx, t.x, t.y + 0.2, t.z, 3); }
  return p;
}

// a whirlwind's blade ring (Steel Tempest r 2.4 steel, Bladestorm r 2.6 red-steel) + a dust ring rolling on the ground
function bladeRing(r, color) {
  return {
    start(C, id, b, h) {
      const fx = C.fx, root = C.node(id, 'root'), p = C.pos(id);
      h.r1 = fx.ring(p.x, p.y + 1.1, p.z, { core: color, r0: r * 0.6, r1: r, dur: 0, thickness: 0.07, alpha: 0.95, spin: 14, cell: 'noise', repeat: 6, scroll: 3, follow: root, oy: 1.1, fadeOut: 0.2 });
      h.r2 = fx.ring(p.x, p.y + 1.05, p.z, { core: color, r0: r * 0.55, r1: r * 0.92, dur: 0, thickness: 0.3, alpha: 0.3, spin: 11, cell: 'noise', repeat: 4, scroll: 2, follow: root, oy: 1.05, fadeOut: 0.2 });
      dustPuff(fx, p.x, p.y + 0.2, p.z, 6);
    },
    update(C, id, b, h, dt) {
      const fx = C.fx, n = rate(h, 'd', 22 * fx.q, dt);
      for (let k = 0; k < n; k++) { // dust thrown round the feet by the spin
        const p = C.pos(id), a = R() * TAU, P = fx.spec(), rr = r * (0.7 + R() * 0.3);
        P.x = p.x + Math.sin(a) * rr; P.y = p.y + 0.15; P.z = p.z + Math.cos(a) * rr; P.vx = Math.cos(a) * 4; P.vy = 0.3; P.vz = -Math.sin(a) * 4; P.drag = 2.5;
        P.life = 0.6; P.size0 = 0.45; P.size1 = 0.9; P.cell = CELL.dust; P.rot = R() * TAU; P.spin = 2; P.c0 = P.c1 = P.c2 = 0x8a7a62; P.a0 = 0.45; P.a1 = 0.3; P.a2 = 0; P.mid = 0.3;
        fx.alphaPool.emit(P);
      }
      if (rate(h, 's', 10 * fx.q, dt)) { // sparks flung off the edge
        const p = C.pos(id), a = R() * TAU;
        spray(fx, p.x + Math.sin(a) * r, p.y + 1.1, p.z + Math.cos(a) * r, Math.cos(a), 0.1, -Math.sin(a), { core: 0xffffff, glow: color, n: 3, speed: 6, spread: 0.2, life: 0.2, size: 0.05, stretch: 0.03, intensity: 2 });
      }
    },
    end(C, id, h) { h.r1.end(0.2); h.r2.end(0.2); },
  };
}

// Iron Bulwark: a curved translucent steel plate in front of the body following its facing; the rivets glint
const ironBulwark = {
  start(C, id, b, h) {
    const p = C.pos(id);
    h.plate = C.fx.plate(p.x, p.y + 0.15, p.z, { color: STEEL, r: 0.95, h: 1.75, yaw: C.yaw(id), alpha: 0.3, fadeIn: 0.2, fadeOut: 0.3, cell: 'noise', scroll: 0.05 });
  },
  update(C, id, b, h, dt) { const p = C.pos(id); h.plate.orient(p.x, p.y + 0.15, p.z, 0, 1, 0, C.yaw(id), 1.75); },
  hit(C, id, h, ev) { // a blow rings off the wall
    if (!(ev.amt > 0) || ev.dot || ev.tick) return;
    const p = C.pos(id), f = C.fwd(id), x = p.x + f.x * 0.95, y = p.y + 1.1, z = p.z + f.z * 0.95;
    spray(C.fx, x, y, z, f.x, 0.2, f.z, { core: 0xffffff, glow: STEEL, n: 8, speed: 5, spread: 0.6, life: 0.25, size: 0.05, stretch: 0.03, intensity: 2 });
  },
  end(C, id, h) { h.plate.end(0.3); },
};

// Die by the Sword: the weapon glows white-steel; parry sparks spray off it when hit
const dieBySword = {
  start(C, id, b, h) {
    const fx = C.fx, P = fx.spec(); P.size0 = P.size1 = 0.5; P.cell = CELL.soft_dot; P.c0 = P.c1 = P.c2 = 0xe8f0ff; P.a0 = P.a1 = P.a2 = 0.8; P.intensity = 1.5;
    h.g = [];
    const tip = C.node(id, 'tipR'); if (tip) h.g.push(fx.sprite(P).follow(tip));
    const base = C.marker(id, /axe|sword/i, 'trail_base'); if (base) { P.size0 = P.size1 = 0.4; h.g.push(fx.sprite(P).follow(base)); }
    const t = C.at(id, 'tipR'); fx.burst(t.x, t.y, t.z, { core: 0xffffff, glow: 0xe8f0ff, dark: 0x8a9ab0, n: 16, speed: 3, life: 0.4, size: 0.12 });
  },
  update(C, id, b, h, dt) {
    if (!rate(h, 'm', 12 * C.fx.q, dt)) return;
    const t = C.at(id, 'tipR'), P = C.fx.spec(); P.x = t.x + (R() - 0.5) * 0.2; P.y = t.y + (R() - 0.5) * 0.2; P.z = t.z + (R() - 0.5) * 0.2; P.vy = 0.4; P.drag = 2;
    P.life = 0.35; P.size0 = 0.1; P.size1 = 0.03; P.cell = CELL.hard_dot; P.c0 = 0xffffff; P.c1 = 0xe8f0ff; P.c2 = 0x8a9ab0; P.intensity = 1.8; C.fx.add.emit(P);
  },
  hit(C, id, h, ev) {
    if (!(ev.amt > 0) || ev.dot || ev.tick) return;
    const t = C.at(id, 'tipR'), s = ev.src >= 0 ? C.at(ev.src, 'chest') : null;
    let dx = 0, dz = 1; if (s) { dx = s.x - t.x; dz = s.z - t.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    spray(C.fx, t.x, t.y, t.z, dx, 0.4, dz, { core: 0xffffff, glow: 0xfff0c8, n: 18, speed: 7, spread: 0.7, life: 0.3, size: 0.06, stretch: 0.035, gravity: 6, intensity: 2.2 });
    C.fx.flash(t.x, t.y, t.z, 0xfff0d8, 12, 0.12, 6);
  },
  end(C, id, h) { for (const s of h.g) s.end(); },
};

// Rending Blow's mortal wound: a red cracked-heart icon over the head + red drips
const mortalWound = iconLook('cracked_heart', { color: 0xff2a1a, size: 0.42,
  update(C, id, b, h, dt) {
    if (!rate(h, 'd', 3, dt)) return;
    const p = C.at(id, 'chest'), P = C.fx.spec(); P.x = p.x + (R() - 0.5) * 0.4; P.y = p.y + (R() - 0.5) * 0.3; P.z = p.z + (R() - 0.5) * 0.4; P.vy = -0.3; P.gravity = 7; P.life = 0.6;
    P.size0 = 0.09; P.size1 = 0.07; P.cell = CELL.drip; P.c0 = 0xc01a10; P.c1 = 0x8a0a08; P.c2 = 0x4a0404; P.a0 = 0.95; P.a1 = 0.9; P.a2 = 0; P.mid = 0.6; C.fx.alphaPool.emit(P);
  } });

export default {
  cls: 'warrior',

  autos: {
    'warrior:protection': { dmg(C, ev) { axeHit(C, ev, false); } },
    'warrior:arms': { dmg(C, ev) { axeHit(C, ev, true); } },
  },

  abilities: {
    // Rending Blow: a blood trail, a blood spray (the mortal wound is a state)
    rending_blow: { trail: 'blood',
      dmg(C, ev) { const p = axeHit(C, ev, false), d = blowDir(C, ev, D); blood(C.fx, p.x, p.y, p.z, d.x, d.z, 20); } },
    // Crippling Slash: sparks at the knees (then slow_physical)
    crippling_slash: { trail: null,
      dmg(C, ev) {
        const fx = C.fx, t = C.pos(ev.id), d = blowDir(C, ev, D);
        fx.meleeHit(t.x - d.x * 0.3, t.y + 0.5, t.z - d.z * 0.3, { school: 'physical', body: bodyOf(C, ev.id), crit: ev.crit, yaw: Math.atan2(d.x, d.z) });
        spray(fx, t.x - d.x * 0.3, t.y + 0.5, t.z - d.z * 0.3, d.x, -0.1, d.z, { core: 0xffffff, glow: 0xffe0b0, n: 10, speed: 6, spread: 0.5, life: 0.25, size: 0.05, stretch: 0.03, gravity: 8 });
        dustPuff(fx, t.x, t.y + 0.15, t.z, 3, 0x8a8680);
      } },
    bull_rush: { trail: null },          // dashes.bull_rush + fx.bull_rush_hit
    // Iron Bulwark: a stomp ring (the wall is a state)
    iron_bulwark: {
      ab(C, ev) {
        C.release(ev.id, () => {
          const fx = C.fx, p = C.pos(ev.id);
          shockwave(fx, p.x, p.y, p.z, { core: STEEL, r: 3, dur: 0.35, thickness: 0.12, dust: 12 });
          const f = C.fwd(ev.id);
          spray(fx, p.x + f.x * 0.6, p.y + 1.1, p.z + f.z * 0.6, f.x, 0.3, f.z, { core: 0xffffff, glow: STEEL, n: 10, speed: 5, spread: 0.8, life: 0.25, size: 0.05, stretch: 0.03 });
          fx.flash(p.x, p.y + 1.3, p.z, 0xc8d8ff, 22, 0.3, 10);
        });
      } },
    // Shield Slam: a blue-white shield flash and ring (then the silence state)
    shield_slam: { trail: null,
      dmg(C, ev) {
        const fx = C.fx, p = C.hitPoint(ev), d = blowDir(C, ev, D);
        fx.flashSphere(p.x, p.y, p.z, { color: 0xcfe0ff, r0: 0.3, r1: 1.3, dur: 0.22, alpha: 0.55 });
        fx.ring(p.x, p.y, p.z, { core: 0xd8e8ff, r0: 0.3, r1: 1.5, dur: 0.25, thickness: 0.16, alpha: 0.9, faceCamera: true });
        spray(fx, p.x, p.y, p.z, d.x, 0.2, d.z, { core: 0xffffff, glow: 0xcfe0ff, dark: 0x4a6a9a, n: 18, speed: 6, spread: 0.8, life: 0.3, size: 0.06, stretch: 0.03, intensity: 2 });
        fx.flash(p.x, p.y, p.z, 0xcfe0ff, 22, 0.25, 9);
      } },
    // Steel Tempest: each tick sparks + an arc at each enemy hit (the blade ring is the state)
    steel_tempest: { trail: null, dmg(C, ev) { axeHit(C, { ...ev, crit: false }, false); } },
    die_by_the_sword: {},                // state die_by_the_sword
    // Execute: big blood + a crit-style shockwave, a 0.2 screen shake
    execute: { trail: 'blood',
      dmg(C, ev) {
        const fx = C.fx, p = C.hitPoint(ev), d = blowDir(C, ev, D);
        fx.meleeHit(p.x, p.y, p.z, { school: 'blood', body: bodyOf(C, ev.id), crit: true, yaw: Math.atan2(d.x, d.z) });
        blood(fx, p.x, p.y, p.z, d.x, d.z, ev.big ? 40 : 24, { speed: 5.5, spread: 0.8, size: 0.14 });
        const t = C.pos(ev.id); fx.ring(t.x, t.y + 0.1, t.z, { color: 0xffe0c0, core: 0xffe0c0, r0: 0.4, r1: 3, dur: 0.3, thickness: 0.12 });
        C.shake(0.2, p.x, p.z);
      } },
    bladestorm: { trail: null, dmg(C, ev) { if (ev.tick) axeHit(C, { ...ev, crit: false }, false); } },
  },

  dashes: {
    // Bull Rush: a dust trail + a shock cone ahead of the shoulder while charging
    bull_rush: {
      start(C, ev, h) { const p = C.pos(ev.id); dustPuff(C.fx, p.x, p.y + 0.2, p.z, 5); h.cone = C.fx.cone(p.x, p.y + 1.1, p.z, { color: 0xffe8c8, r: 0.75, h: 1.3, dur: 0, alpha: 0.35 }); },
      update(C, id, h, dt) {
        const fx = C.fx, p = C.pos(id), f = C.fwd(id);
        h.cone.orient(p.x - f.x * 0.2, p.y + 1.15, p.z - f.z * 0.2, f.x, 0.02, f.z, 0, 1.4);
        if (rate(h, 'd', 26 * fx.q, dt)) {
          const P = fx.spec(); P.x = p.x + (R() - 0.5) * 0.6; P.y = p.y + 0.15; P.z = p.z + (R() - 0.5) * 0.6; P.vx = -f.x * 1.5; P.vy = 0.5; P.vz = -f.z * 1.5; P.drag = 1.5;
          P.life = 0.8; P.size0 = 0.5; P.size1 = 1.1; P.cell = CELL.dust; P.rot = R() * TAU; P.spin = 1; P.c0 = P.c1 = P.c2 = 0x8a7a62; P.a0 = 0.5; P.a1 = 0.35; P.a2 = 0; P.mid = 0.3; fx.alphaPool.emit(P);
        }
      },
      end(C, ev, h) { h.cone.end(0.1); },
    },
    // Bladestorm's leap: a dust trail in the air (the landing is fx.skull_leap_land, the whirl the tempest state)
    'warrior:skull_leap': {
      start(C, ev, h) { const p = C.pos(ev.id); dustPuff(C.fx, p.x, p.y + 0.2, p.z, 6); shockwave(C.fx, p.x, p.y, p.z, { core: 0xd8c0a0, r: 1.8, dur: 0.3, dust: 8 }); },
      update(C, id, h, dt) {
        const fx = C.fx; if (!rate(h, 'd', 30 * fx.q, dt)) return;
        const p = C.pos(id), P = fx.spec(); P.x = p.x + (R() - 0.5) * 0.4; P.y = p.y + 0.3 + R() * 0.8; P.z = p.z + (R() - 0.5) * 0.4; P.vy = -0.2; P.drag = 1;
        P.life = 0.6; P.size0 = 0.45; P.size1 = 0.9; P.cell = CELL.dust; P.rot = R() * TAU; P.c0 = P.c1 = P.c2 = 0x9a6a52; P.a0 = 0.45; P.a1 = 0.3; P.a2 = 0; P.mid = 0.3; fx.alphaPool.emit(P);
      },
      end() {},
    },
  },

  fx: {
    // Bull Rush lands: a shockwave ring + dust, a 0.3 camera shake (the root is a state: root_earth)
    bull_rush_hit(C, ev) {
      const fx = C.fx, t = ev.id >= 0 && C.f(ev.id) ? C.pos(ev.id) : null, y = t ? t.y : 0, x = ev.x, z = ev.z;
      shockwave(fx, x, y, z, { core: 0xffd8a0, r: 4, dur: 0.4, thickness: 0.14, dust: 16 });
      fx.burst(x, y + 1.1, z, { core: 0xffffff, glow: 0xffe0b0, dark: 0x806040, n: 26, speed: 7, life: 0.35, size: 0.07, cell: 'spark', mode: MODE.stretch, stretch: 0.035, gravity: 6, intensity: 2 });
      fx.flashSphere(x, y + 1.1, z, { color: 0xffe0b0, r0: 0.3, r1: 1.4, dur: 0.2, alpha: 0.45 });
      fx.flash(x, y + 1, z, 0xffb04a, 30, 0.3, 10);
      C.shake(0.3, x, z);
    },
    // Bladestorm lands: an earth shockwave r 6, stone chips, cracks
    'warrior:skull_leap_land'(C, ev) {
      const fx = C.fx, p = C.f(ev.id) ? C.pos(ev.id) : { x: ev.x, y: 0, z: ev.z }, x = ev.x, y = p.y, z = ev.z;
      shockwave(fx, x, y, z, { school: 'earth', r: 6, dur: 0.5, thickness: 0.12, dust: 18, dustColor: 0x7a6a52 });
      shards(fx, x, y + 0.2, z, { cell: 'stone_chip_1', alpha: true, core: 0xa08a6a, glow: 0x7a6a52, dark: 0x4a3a28, n: 14, speed: 7, up: 4, size: 0.22, life: 1.0, gravity: 14 });
      cracks(fx, x, y, z, { r: 2.4, color: 0xd09040, dur: 1.6, fadeOut: 1.0 });
      groundMark(fx, x, y, z, { r: 1.8, color: 0x1a120a, opacity: 0.5, life: 1.8, hold: 0.6 });
      fx.flash(x, y + 1, z, 0xffb070, 40, 0.4, 14);
      C.shake(0.35, x, z);
    },
  },

  states: { iron_bulwark: ironBulwark, die_by_the_sword: dieBySword, tempest_steel: bladeRing(2.4, STEEL), tempest_blade: bladeRing(2.6, RED_STEEL), mortal_wound: mortalWound },
  buffs: { name: { 'Iron Bulwark': 'iron_bulwark', 'Die by the Sword': 'die_by_the_sword', 'Steel Tempest': 'tempest_steel', Bladestorm: 'tempest_blade', Rended: 'mortal_wound' } },

  harness: { dummy: ['mage', 'frost'], dist: { steel_tempest: 2.6, iron_bulwark: 4, die_by_the_sword: 4 }, views: { iron_bulwark: ['caster', 'caster', 'caster', 'caster'], die_by_the_sword: ['caster', 'caster', 'caster', 'caster'], steel_tempest: ['caster', 'caster', 'caster', 'caster'], bladestorm: ['start', 'pair', 'impact', 'impact'] }, wide: { steel_tempest: 3, bladestorm: 4 } },
};
