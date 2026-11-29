// Projectiles (docs/remodel/06 §7): the runtime that draws every sim projectile whose kind a class module has a look
// for, and the look archetype those modules build their kinds from. Kinds without a look stay with vfx.js
// (syncProjectiles asks SpellFX.ownsProjectile).
//
// Timing (06 §7 + the release markers): a projectile that appears while its caster's release is pending (an ability
// or a ranged basic attack whose handler called C.release(id, fn, { hold: true })) is held back until that release
// fires, then leaves from the release point (weapon tip / muzzle / spell socket) and blends into the true flight
// path over 0.18 s — the bolt leaves the wand when the wand flicks. Without a pending release it starts at once from
// the owner's focus, blended the same way (as the old VFX).
//
// A kind's entry in a class module (classes/*.js `projectiles`):
//   frost_lance: { ...look({ school, core, halo, flame, orbit, mesh, ring, trail, from, blend }), impact(C, ev), fizzle(C, ev) }
// look() returns { start(C, s), move(C, s, dt), end(C, s) }; s is the projectile's state: s.x/y/z (drawn position),
// s.dx/dy/dz (unit flight direction), s.age, s.owner, s.kind, s.h (the look's parts). impact / fizzle run on the sim's
// 'hit' / 'fizzle' events for that kind (ev.x/y/z = the hit point, ev.id = the target or -1, ev.src = the caster).
import { CELL } from './atlas-layout.js';
import { MODE } from './particles.js';
import { school as pal } from './palette.js';
import { warm } from './fx.js';

const R = Math.random, TAU = Math.PI * 2;

class Shot {
  constructor() { this.reset(); }
  reset() {
    this.id = -1; this.kind = ''; this.def = null; this.owner = -1; this.seen = 0; this.held = false; this.holdT = 0; this.started = false;
    this.x = this.y = this.z = 0; this.px = this.py = this.pz = 0; this.dx = 0; this.dy = 0; this.dz = 1; this.sx = this.sy = this.sz = 0;
    this.ox = this.oy = this.oz = 0; this.offT = 1; this.offDur = 0.18; this.age = 0; this.h = null;
    return this;
  }
}

export class ProjectileFX {
  // S: SpellFX (registry, pending releases)
  constructor(S) { this.S = S; this.list = []; this.byId = new Map(); this.free = []; this.frame = 0; }

  sync(C, list, dt) {
    const frame = ++this.frame, P = this.S.reg.projectiles;
    for (let i = 0; i < list.length; i++) {
      const p = list[i], def = P[p.kind]; if (!def) continue;
      let s = this.byId.get(p.id);
      if (!s) {
        s = (this.free.pop() || new Shot()).reset();
        s.id = p.id; s.kind = p.kind; s.def = def; s.owner = p.owner;
        s.held = this.S.holding(p.owner);
        this.byId.set(p.id, s); this.list.push(s);
      }
      s.seen = frame; s.sx = p.x; s.sy = p.y; s.sz = p.z;
      if (s.held) { if ((s.holdT += dt) < 0.45) continue; s.held = false; } // no release came: start anyway
      if (!s.started) this.begin(C, s, null);
      this.step(C, s, dt);
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i]; if (s.seen === frame) continue;
      if (s.started && s.def.end) s.def.end(C, s);
      this.byId.delete(s.id); this.list[i] = this.list[this.list.length - 1]; this.list.pop(); this.free.push(s);
    }
  }

  // the visual leaves from `from` (a point, else the owner's def.from socket: 'tip' default) and blends into the sim path
  begin(C, s, from) {
    const def = s.def, o = from || C.at(s.owner, def.from || 'tip');
    let ox = o.x - s.sx, oy = o.y - s.sy, oz = o.z - s.sz;
    if (ox * ox + oy * oy + oz * oz > 25) { ox = oy = oz = 0; } // the owner isn't near its projectile (a guest's late snapshot)
    s.ox = ox; s.oy = oy; s.oz = oz; s.offT = 0; s.offDur = def.blend ?? 0.18;
    s.x = s.px = s.sx + ox; s.y = s.py = s.sy + oy; s.z = s.pz = s.sz + oz;
    const l = Math.hypot(-ox, -oy, -oz);
    if (l > 0.05) { s.dx = -ox / l; s.dy = -oy / l; s.dz = -oz / l; }
    else { const f = C.fwd(s.owner); s.dx = f.x; s.dy = 0; s.dz = f.z; }
    s.started = true; s.age = 0; s.h = {};
    if (def.start) def.start(C, s);
  }

  step(C, s, dt) {
    s.age += dt;
    let x = s.sx, y = s.sy, z = s.sz;
    if (s.offT < s.offDur) { s.offT += dt; const k = Math.max(0, 1 - s.offT / s.offDur), e = k * k; x += s.ox * e; y += s.oy * e; z += s.oz * e; }
    const dx = x - s.x, dy = y - s.y, dz = z - s.z, l = Math.hypot(dx, dy, dz);
    if (l > 1e-4) { s.dx = dx / l; s.dy = dy / l; s.dz = dz / l; }
    s.px = s.x; s.py = s.y; s.pz = s.z; s.x = x; s.y = y; s.z = z;
    if (s.def.move) s.def.move(C, s, dt);
  }

  // the owner's release fired: its held projectiles leave from `from` (the release point)
  launch(C, owner, from) {
    for (let i = 0; i < this.list.length; i++) { const s = this.list[i]; if (s.owner === owner && s.held) { s.held = false; this.begin(C, s, from); } }
  }

  clear(C) {
    for (const s of this.list) { if (s.started && s.def.end) { try { s.def.end(C, s); } catch (e) { /* pools are cleared anyway */ } } this.free.push(s); }
    this.list.length = 0; this.byId.clear();
  }
  count() { return this.list.length; }
}

// ------------------------------------------------------------------ the look archetype
// o: { school,
//      core: size of the hot centre (hard dot) | 0, halo: size of the glow (soft dot) | 0,
//      flame: size of a flame-flipbook core | 0 (fire), spin: halo turn rad/s,
//      orbit: { n, r, cell, size, speed } motes circling the core (held, GPU-orbited),
//      mesh: { kind ('icicle' | 'rock' | 'vial'), len, width, spin rad/s, tumble } a lit model along the flight,
//      ring: { r, cell, spin, thickness, alpha } a ring round the flight axis (comet),
//      trail: [{ cell, every (m between particles), life, size, shrink, school | colours, alpha (alpha pool), rise,
//                jitter, mode ('stretch'), stretch, drift, intensity, opacity, fps (flipbook), grow }],
//      from: socket the visual leaves from ('tip' default), blend: s to merge into the sim path }
export function look(o) {
  const school = o.school || 'arcane', S = pal(school);
  return {
    from: o.from, blend: o.blend,
    start(C, s) {
      const fx = C.fx, h = s.h; h.acc = []; h.spin = R() * TAU; h.ang = 0;
      if (o.halo) { const P = fx.spec(); P.size0 = P.size1 = o.halo; P.cell = CELL.soft_dot; P.c0 = P.c1 = P.c2 = o.haloColor ?? S.glow; P.a0 = P.a1 = P.a2 = o.haloAlpha ?? 0.85; P.intensity = o.haloIntensity ?? 1.4; P.spin = o.spin ?? 2; h.halo = fx.sprite(P); }
      if (o.flame) { const P = fx.spec(); P.size0 = P.size1 = o.flame; P.cell = CELL.fire; P.fps = 24; P.c0 = P.c1 = P.c2 = warm(S); P.a0 = P.a1 = P.a2 = 1; P.intensity = 1.5; P.spin = 0; h.flame = fx.sprite(P); }
      if (o.core) { const P = fx.spec(); P.size0 = P.size1 = o.core; P.cell = CELL.hard_dot; P.c0 = P.c1 = P.c2 = o.coreColor ?? S.core; P.a0 = P.a1 = P.a2 = 1; P.intensity = o.coreIntensity ?? 2; h.core = fx.sprite(P); }
      if (o.orbit) {
        h.orb = [];
        for (let k = 0; k < o.orbit.n; k++) {
          const P = fx.spec(); P.mode = MODE.orbit; P.vx = o.orbit.r; P.vy = o.orbit.speed ?? 10; P.vz = o.orbit.bob ?? 0.05; P.rot = k / o.orbit.n * TAU;
          P.size0 = P.size1 = o.orbit.size ?? 0.09; P.cell = CELL[o.orbit.cell ?? 'star']; P.c0 = P.c1 = P.c2 = o.orbit.color ?? S.core; P.a0 = P.a1 = P.a2 = 1; P.intensity = 1.8;
          h.orb.push(fx.sprite(P));
        }
      }
      if (o.mesh) { h.mesh = C.meshes.alloc(o.mesh.kind); }
      if (o.ring) h.ring = fx.ring(s.x, s.y, s.z, { school, core: o.ring.color, r0: o.ring.r, r1: o.ring.r, dur: 0, thickness: o.ring.thickness ?? 0.22, alpha: o.ring.alpha ?? 0.85, cell: o.ring.cell, spin: o.ring.spin ?? 5, repeat: o.ring.repeat ?? 3, fadeOut: 0.15 });
      if (o.light) fx.flash(s.x, s.y, s.z, S.glow, o.light, 0.15, 8);
      this.move(C, s, 0);
    },
    move(C, s, dt) {
      const fx = C.fx, h = s.h, x = s.x, y = s.y, z = s.z;
      if (h.halo) h.halo.set(x, y, z);
      if (h.flame) h.flame.set(x - s.dx * (o.flame * 0.15), y - s.dy * (o.flame * 0.15) + o.flame * 0.08, z - s.dz * (o.flame * 0.15));
      if (h.core) h.core.set(x, y, z);
      if (h.orb) for (const q of h.orb) q.set(x, y, z);
      if (h.mesh >= 0 && o.mesh) {
        h.spin += dt * (o.mesh.spin ?? 0);
        if (o.mesh.tumble) { h.ang += dt * o.mesh.tumble; C.meshes.placeTumble(o.mesh.kind, h.mesh, x, y, z, o.mesh.len, h.ang, h.ang * 0.7); }
        else C.meshes.place(o.mesh.kind, h.mesh, x, y, z, s.dx, s.dy, s.dz, o.mesh.len, h.spin, o.mesh.back ?? 0.6, o.mesh.width ?? 1);
      }
      if (h.ring) h.ring.orient(x, y, z, s.dx, s.dy, s.dz, 0);
      // trails: particles spaced along the flown segment
      if (o.trail && (dt > 0)) {
        const sx = s.px, sy = s.py, sz = s.pz, ddx = x - sx, ddy = y - sy, ddz = z - sz, d = Math.hypot(ddx, ddy, ddz);
        for (let k = 0; k < o.trail.length; k++) {
          const T = o.trail[k];
          h.acc[k] = (h.acc[k] || 0) + d / (T.every ?? 0.25) * fx.q;
          let n = Math.floor(h.acc[k]); h.acc[k] -= n; n = Math.min(n, 10);
          for (let m = 0; m < n; m++) {
            const u = (m + R()) / Math.max(1, n), P = fx.spec(), j = T.jitter ?? 0.08;
            if (T.core !== undefined || T.glow !== undefined) { P.c0 = T.core ?? S.core; P.c1 = T.glow ?? S.glow; P.c2 = T.dark ?? S.dark; } else if (T.cell === 'fire' || T.cell === 'ember') fx.warmColors(P, T.school || school); else fx.colors(P, T.school || school);
            P.x = sx + ddx * u + (R() - 0.5) * j; P.y = sy + ddy * u + (R() - 0.5) * j; P.z = sz + ddz * u + (R() - 0.5) * j;
            const dr = T.drift ?? 0.4; P.vx = (R() - 0.5) * dr - s.dx * (T.back ?? 0); P.vy = (R() - 0.5) * dr + (T.rise ?? 0) - s.dy * (T.back ?? 0); P.vz = (R() - 0.5) * dr - s.dz * (T.back ?? 0); P.drag = T.drag ?? 2;
            P.gravity = T.gravity ?? 0; P.life = (T.life ?? 0.35) * (0.75 + R() * 0.5); P.size0 = (T.size ?? 0.15) * (0.75 + R() * 0.5); P.size1 = P.size0 * (T.grow ?? T.shrink ?? 0.25);
            P.cell = CELL[T.cell ?? 'soft_dot']; P.fps = T.fps ?? 0; P.rot = R() * TAU; P.spin = (R() - 0.5) * (T.spin ?? 1);
            if (T.mode === 'stretch') { P.mode = MODE.stretch; P.stretch = T.stretch ?? 0.03; P.vx -= s.dx * 2; P.vy -= s.dy * 2; P.vz -= s.dz * 2; }
            if (T.alpha) { P.a0 = T.opacity ?? 0.5; P.a1 = (T.opacity ?? 0.5) * 0.7; P.a2 = 0; P.mid = 0.3; fx.alphaPool.emit(P); }
            else { P.a0 = T.opacity ?? 1; P.a1 = (T.opacity ?? 1) * 0.8; P.a2 = 0; P.intensity = T.intensity ?? 1.3; fx.add.emit(P); }
          }
        }
      }
    },
    end(C, s) {
      const h = s.h;
      if (h.halo) h.halo.end(); if (h.flame) h.flame.end(); if (h.core) h.core.end();
      if (h.orb) for (const q of h.orb) q.end();
      if (h.mesh >= 0 && o.mesh) C.meshes.free(o.mesh.kind, h.mesh);
      if (h.ring) h.ring.end(0.12);
    },
  };
}
