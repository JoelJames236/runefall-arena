// SpellFX (docs/remodel/06 §5): the bridge from the sim's events and the view state to the class effect modules
// (js/render/fx/classes/*.js, registered in classes/index.js). World creates one, feeds it every sim event
// (onEvent, from World.fxEvent) and calls update() once per frame; the old VFX asks it what it has taken over
// (ownsEvent / ownsProjectile / ownsZone / ownsCast / ownsBuff) and skips exactly that, so a class moves over one
// ability at a time while vfx.js keeps drawing everything else.
//
// Routing (handlers get (C, ev): C = the context below, ev = the sim event):
//   'auto'      → autos[cls:spec | cls].fire (ranged: the shot) / .swing (melee: the swing starts); weapon trails
//   'ab'        → abilities[id].ab                 'dmg'  → abilities[ev.ab].dmg | autos[…].dmg (ev.ab 'auto')
//   'caststart' → (casts are drawn per frame from f.cast: abilities[id].cast → CastFX)
//   'hit' / 'fizzle' → projectiles[ev.kind].impact / .fizzle    'fx' → fx['cls:name' | name]
//   'blink'     → blinks[ev.fx]     'dash' / 'dashEnd' → dashes['cls:name' | name] { start, update, end }
//   'miss'      → abilities[ev.ab].miss | autos[…].miss
//   per frame: projectiles (projectiles.js), zones[type] { start, update, end }, states (states.js), casts, dashes.
// Every handler runs inside try/catch: an effect bug logs once (window.__fx.errors) and never breaks the match.
import * as THREE from 'three';
import { kitOf } from '../../data/classes.js';
import { hasBuff } from '../../sim/sim.js';
import { REG } from './classes/index.js';
import { StateFX } from './states.js';
import { ProjectileFX } from './projectiles.js';
import { ProjMeshes } from './projmesh.js';
import { CastFX } from './blocks.js';
import { school as pal, schoolId, SIM_SCHOOL } from './palette.js';

const NV = 32; const VP = []; for (let i = 0; i < NV; i++) VP.push(new THREE.Vector3()); let vi = 0;
const tmp = () => VP[(vi++) % NV];
const _f = { x: 0, z: 1 }, _d = new THREE.Vector3();

// default heights over the feet when a champion has no socket node (code-built bodies, minions)
const HEIGHT = { head_top: 2.05, eyes: 1.72, chest: 1.35, back: 1.4, spell_r: 1.2, spell_l: 1.2, focus: 1.5, tip: 1.4, tipR: 1.4, tipL: 1.4, fx_core: 1.4, offhand: 1.2, feet: 0, root: 0 };
const BONE = { head_top: 'Head', eyes: 'Head', chest: 'spine_03', back: 'spine_03', spell_r: 'hand_r', spell_l: 'hand_l', offhand: 'hand_l' };

// ------------------------------------------------------------------ handler context
export class Ctx {
  constructor(S) { this.S = S; this.fx = S.fx; this.meshes = S.meshes; this.reg = REG; this.F = []; this.myTeam = 0; this.myId = 0; this.camRight = new THREE.Vector3(1, 0, 0); this.camUp = new THREE.Vector3(0, 1, 0); }
  get time() { return this.fx.time; }
  f(id) { return this.F[id] || null; }
  ch(id) { return (this.S.world.chars && this.S.world.chars[id]) || null; }
  pal(s) { return pal(s); }
  temp() { return tmp(); }
  // the sim's coarse school (classes.js) → a palette school
  simSchool(s) { return SIM_SCHOOL[s] || schoolId(s); }
  // the feet (the champion's smoothed root, else the sim position)
  pos(id, out = tmp()) { const c = this.ch(id); if (c) return out.copy(c.root.position); const f = this.f(id); return f ? out.set(f.x, f.y || 0, f.z) : out.set(0, 0, 0); }
  // a weapon item's marker object (item regexp on the look weapon key / item name; marker: 'tip' | 'fx_core' | 'trail_base' | 'muzzle' …)
  marker(id, re, name) {
    const c = this.ch(id), W = c && c.weapons; if (!W) return null;
    for (const k in W) { const w = W[k], U = w && w.userData; if (!U) continue; if (re && !re.test(k) && !re.test(U.item || '')) continue; const m = U.markers && U.markers[name]; if (m) return m; if (name === 'tip' && U.tip) return U.tip; }
    return null;
  }
  // an object to follow / read: sockets of assembled champions (head_top, eyes, chest, back, spell_r, spell_l), the
  // weapon tips (tipR, tipL), the off-hand item's fx_core (offhand: tome, shield boss), bones as fallbacks, the root
  node(id, name) {
    const c = this.ch(id); if (!c) return null;
    if (name === 'root' || name === 'feet') return c.root;
    if (name === 'tipR') return c.tipR || c.bones?.hand_r || c.root;
    if (name === 'tipL') return c.tipL || c.bones?.hand_l || c.root;
    if (name === 'offhand') return this.marker(id, /tome|shield|book|relic|orb/i, 'fx_core') || c.bones?.hand_l || null;
    if (name === 'fx_core') return this.marker(id, /wand|staff|mace|hammer|sword|axe|fang|blunderbuss|bow/i, 'fx_core') || c.tipR || null;
    const n = c.nodesLc && c.nodesLc[name]; if (n) return n;
    const b = BONE[name] && c.bones && c.bones[BONE[name]]; return b || null;
  }
  // world position of a socket / marker (see node), 'tip' = the striking hand's weapon tip, 'focus' = the casting focus
  at(id, name, out = tmp()) {
    const c = this.ch(id);
    if (c) {
      if (name === 'tip') return c.weaponTipWorld ? c.weaponTipWorld(out) : c.focusWorld(out);
      if (name === 'focus') return c.focusWorld(out);
      const n = this.node(id, name);
      if (n && n !== c.root) {
        n.getWorldPosition(out);
        if (name === 'head_top' && !(c.nodesLc && c.nodesLc.head_top)) out.y += 0.22; // the head bone, not its top
        return out;
      }
    }
    this.pos(id, out); out.y += HEIGHT[name] ?? 1.3; return out;
  }
  yaw(id) { const c = this.ch(id); if (c) return c.root.rotation.y; const f = this.f(id); return f ? f.yaw : 0; }
  fwd(id) { const y = this.yaw(id); _f.x = Math.sin(y); _f.z = Math.cos(y); return _f; }
  // unit direction from point p to fighter tid's chest (else along id's facing); written into a temp vector
  dirTo(p, tid, id) {
    const o = tmp();
    if (tid >= 0 && this.f(tid)) { this.at(tid, 'chest', o); o.sub(p); const l = o.length(); if (l > 0.05) return o.multiplyScalar(1 / l); }
    const f = this.fwd(id); return o.set(f.x, 0, f.z);
  }
  enemy(id) { const f = this.f(id); return !!f && f.team !== this.myTeam; }
  has(id, type) { const f = this.f(id); return !!f && hasBuff(f, type); }
  kit(id) { const f = this.f(id); return f ? kitOf(f) : null; }
  // the contact point of a melee blow on ev.id from ev.src: the striking weapon tip when it is at the body, else the
  // target's chest on the side facing the attacker
  hitPoint(ev, out = tmp()) {
    const t = ev.id, s = ev.src;
    this.at(t, 'chest', out);
    if (s >= 0 && this.ch(s)) {
      const tip = this.at(s, 'tip'), d = tip.distanceTo(out);
      if (d < 0.9) return out.lerp(tip, 0.6);
      const a = this.pos(s); a.y = out.y; const v = a.sub(out); v.y = 0; const l = v.length();
      if (l > 0.05) out.addScaledVector(v, 0.3 / l);
    }
    return out;
  }
  // camera shake, fading with the distance from the camera
  shake(a, x, z) { const W = this.S.world, c = W.camera.position, d = Math.hypot(c.x - x, c.z - z); if (W.addShake) W.addShake(a * Math.max(0, 1 - d / 40)); }
  // schedule fn(C) at the release / strike marker of the action this event starts on champion id (heroes.js plays it
  // right after the event; its marker lands c.pre s after it starts). o.lead: fallback (no clip / no marker);
  // o.hold: hold id's projectiles that appear meanwhile and launch them from the release point (o.from socket)
  release(id, fn, o = {}) { this.S.addRelease(id, fn, o); }
  later(delay, fn) { this.fx.after(delay, () => this.S.safe(fn, this)); }
  launch(id, from) { this.S.proj.launch(this, id, from || null); }
  // a thrown prop (vial, trap) flying A → B on an arc: { mesh, from: Vector3, to: Vector3, dur, arc (m), spin, len, land(C) }
  toss(o) { this.S.addToss(this, o); }
}

// ------------------------------------------------------------------ SpellFX
export class SpellFX {
  constructor(fx, world) {
    this.fx = fx; this.world = world; this.reg = REG;
    this.meshes = new ProjMeshes(world.scene);
    this.C = new Ctx(this);
    this.proj = new ProjectileFX(this);
    this.states = new StateFX(REG);
    this.pend = []; this.casts = []; this.zones = new Map(); this.zoneFrame = 0; this.dashes = []; this.tosses = [];
    this.errors = []; this.errSeen = new Set(); this.frame = 0;
  }

  // ---------------------------------------------------------------- what the old VFX leaves alone
  auto(f) { return f ? (REG.autos[f.cls + ':' + f.spec] || REG.autos[f.cls] || null) : null; }
  ability(f, id) { return (f && REG.abilities[f.cls + ':' + id]) || REG.abilities[id] || null; }
  named(table, f, name) { return (f && table[f.cls + ':' + name]) || table[name] || null; }
  ownsEvent(ev, ctx) {
    const F = ctx && ctx.fighters, f = F ? F[ev.id] : null;
    switch (ev.e) {
      case 'auto': return !!this.auto(f);
      case 'ab': case 'caststart': return !!this.ability(f, ev.ab);
      case 'hit': case 'fizzle': return !!REG.projectiles[ev.kind];
      case 'dmg': { const s = F ? F[ev.src] : null; if (!s) return false; return ev.ab === 'auto' ? !!this.auto(s) : !!this.ability(s, ev.ab); }
      case 'fx': return !!this.named(REG.fx, f, ev.fx);
      case 'blink': return !!this.named(REG.blinks, f, ev.fx);
      case 'dash': return !!this.named(REG.dashes, f, ev.fx);
      case 'buff': return !!this.states.keyOf(ev, F);
    }
    return false;
  }
  ownsProjectile(p) { return !!REG.projectiles[p.kind]; }
  ownsZone(z) { return !!REG.zones[z.type]; }
  ownsCast(f) { const ab = f.cast && kitOf(f).abilities[f.cast.idx]; const d = ab && this.ability(f, ab.id); return !!(d && d.cast); }
  ownsBuff(b, f, F) { return !!this.states.keyOf(b, F || this.C.F); }

  // ---------------------------------------------------------------- safety + timing
  safe(fn, a, b, c, d) {
    try { return fn(a, b, c, d); }
    catch (e) {
      const k = String(e && e.message); if (!this.errSeen.has(k)) { this.errSeen.add(k); this.errors.push(k); console.warn('[fx]', e); }
      return undefined;
    }
  }
  addRelease(id, fn, o) {
    const ch = this.C.ch(id);
    this.pend.push({ id, fn, t0: this.fx.time, frame: this.frame, lead: o.lead ?? 0.07, hold: !!o.hold, from: o.from || null, prev: ch ? ch.cur : null, at: -1 });
  }
  holding(owner) { for (let i = 0; i < this.pend.length; i++) { const p = this.pend[i]; if (p.id === owner && p.hold && this.fx.time - p.t0 < 0.3) return true; } return false; }
  resolveReleases() {
    const T = this.fx.time;
    for (let i = this.pend.length - 1; i >= 0; i--) {
      const p = this.pend[i];
      if (p.at < 0) {
        const ch = this.C.ch(p.id), c = ch ? ch.cur : null;
        if (c && c !== p.prev && c.t <= 0.6) p.at = T + Math.max(0, (c.pre > 0 ? c.pre : p.lead) - c.t);
        else if (this.frame > p.frame) p.at = p.t0 + p.lead; // no new action (form, dead, no clip): the fallback lead
        else continue;
      }
      if (T + 1e-4 < p.at) continue;
      this.pend[i] = this.pend[this.pend.length - 1]; this.pend.pop();
      this.safe(p.fn, this.C);
      if (p.hold) { const from = p.from ? this.C.at(p.id, p.from) : null; this.proj.launch(this.C, p.id, from); }
    }
  }

  // ---------------------------------------------------------------- events
  onEvent(ev, ctx) {
    this.fx.cpuBegin();
    const C = this.C;
    if (ctx && ctx.fighters) C.F = ctx.fighters;
    this.safe(this.route.bind(this), ev, ctx);
    this.fx.cpuEnd();
  }
  route(ev) {
    const C = this.C, F = C.F, f = F[ev.id];
    switch (ev.e) {
      case 'auto': {
        if (!f) return;
        const A = this.auto(f);
        if (!ev.ranged) this.fx.swing(ev.id, Math.max(0.3, ev.hit || 0) + 0.3, A ? (A.trail?.(C, ev) ?? A.trailSchool ?? null) : null);
        if (!A) return;
        if (ev.ranged && A.fire) A.fire(C, ev); else if (!ev.ranged && A.swing) A.swing(C, ev);
        return; }
      case 'ab': {
        if (!f) return;
        const kab = kitOf(f).abilities.find(a => a && a.id === ev.ab), D = this.ability(f, ev.ab);
        if (kab && kab.melee) this.fx.swing(ev.id, Math.max(0.3, ev.hit || 0) + 0.4, D && D.trail !== undefined ? D.trail : (kab.school !== 'phys' ? kab.school : null));
        if (D && D.ab) D.ab(C, ev);
        return; }
      case 'dmg': {
        const s = F[ev.src]; if (!s) return;
        const D = ev.ab === 'auto' ? this.auto(s) : this.ability(s, ev.ab);
        if (D && D.dmg && !ev.dot) D.dmg(C, ev);
        else if (D && ev.crit && !ev.dot) { const p = C.at(ev.id, 'chest'); this.fx.crit(p.x, p.y, p.z); }
        if (ev.abs > 0 || ev.amt > 0) this.states.onDamage(C, ev);
        return; }
      case 'miss': { const D = ev.ab ? this.ability(f, ev.ab) : this.auto(f); if (D && D.miss) D.miss(C, ev); return; }
      case 'hit': { const P = REG.projectiles[ev.kind]; if (P && P.impact) P.impact(C, ev); return; }
      case 'fizzle': { const P = REG.projectiles[ev.kind]; if (P && P.fizzle) P.fizzle(C, ev); else if (P) this.fx.burst(ev.x, ev.y, ev.z, { school: P.school || 'arcane', n: 10, speed: 2, life: 0.35, size: 0.2 }); return; }
      case 'fx': { const h = this.named(REG.fx, f, ev.fx); if (h) h(C, ev); return; }
      case 'blink': { const h = this.named(REG.blinks, f, ev.fx); if (h) h(C, ev); return; }
      case 'dash': {
        const D = this.named(REG.dashes, f, ev.fx); if (!D) return;
        for (const d of this.dashes) if (d.id === ev.id) { if (d.D.end) this.safe(d.D.end, C, ev, d.h); d.done = true; }
        const h = { t: 0 }; this.dashes.push({ id: ev.id, D, h, done: false });
        if (D.start) D.start(C, ev, h);
        return; }
      case 'dashEnd': {
        for (const d of this.dashes) if (d.id === ev.id && !d.done) { d.done = true; if (d.D.end) d.D.end(C, ev, d.h); }
        return; }
    }
  }

  // ---------------------------------------------------------------- per frame
  update(dt, view, myTeam, myId) {
    this.fx.cpuBegin();
    const C = this.C; this.frame++;
    C.F = view.fighters; C.myTeam = myTeam; C.myId = myId;
    const m = this.world.camera.matrixWorld.elements; C.camRight.set(m[0], m[1], m[2]); C.camUp.set(m[4], m[5], m[6]);
    this.resolveReleases();
    this.safe(this.syncCasts.bind(this), C, dt);
    this.safe(this.proj.sync.bind(this.proj), C, view.projectiles || [], dt);
    this.safe(this.syncZones.bind(this), C, view.zones || [], dt);
    this.safe(this.stepDashes.bind(this), C, dt);
    this.safe(this.stepTosses.bind(this), C, dt);
    this.safe(this.states.sync.bind(this.states), C, C.F, dt);
    this.fx.cpuEnd();
  }

  syncCasts(C, dt) {
    const F = C.F;
    for (let i = 0; i < F.length; i++) {
      const f = F[i]; if (!f) continue;
      let h = this.casts[f.id];
      const ab = f.alive && f.cast ? kitOf(f).abilities[f.cast.idx] : null, D = ab ? this.ability(f, ab.id) : null;
      const want = D && D.cast && !(f.team !== C.myTeam && hasBuff(f, 'stealth')) ? ab.id : null;
      if (h && h.live && h.ab !== want) { h.end(C, f.id, h.prog > 0.9); h.live = false; }
      if (!want) continue;
      if (!h) h = this.casts[f.id] = new CastFX();
      if (!h.live) { h.start(C, f.id, want, D.cast, D.cast.school || D.school || C.simSchool(ab.school), f.cast.dur); h.live = true; }
      h.update(C, f.id, Math.min(1, f.cast.t / f.cast.dur), dt);
    }
  }

  syncZones(C, list, dt) {
    const frame = ++this.zoneFrame;
    for (let i = 0; i < list.length; i++) {
      const z = list[i], D = REG.zones[z.type]; if (!D) continue;
      let s = this.zones.get(z.id);
      if (!s) { s = { D, h: { t: 0 }, seen: frame, z }; this.zones.set(z.id, s); s.z = z; if (D.start) this.safe(D.start, C, z, s.h); }
      s.seen = frame; s.z = z; s.h.t += dt;
      if (D.update) this.safe(D.update, C, z, s.h, dt);
    }
    for (const [id, s] of this.zones) if (s.seen !== frame) { if (s.D.end) this.safe(s.D.end, C, s.z, s.h); this.zones.delete(id); }
  }

  stepDashes(C, dt) {
    for (let i = this.dashes.length - 1; i >= 0; i--) {
      const d = this.dashes[i]; d.h.t += dt;
      if (!d.done && d.h.t > 3) { d.done = true; if (d.D.end) this.safe(d.D.end, C, { e: 'dashEnd', id: d.id }, d.h); }
      if (d.done) { this.dashes[i] = this.dashes[this.dashes.length - 1]; this.dashes.pop(); continue; }
      if (d.D.update) d.D.update(C, d.id, d.h, dt);
    }
  }

  addToss(C, o) {
    const slot = o.mesh ? this.meshes.alloc(o.mesh) : -1;
    this.tosses.push({ o, slot, t: 0, ax: o.from.x, ay: o.from.y, az: o.from.z, bx: o.to.x, by: o.to.y, bz: o.to.z, spin: 0, px: o.from.x, py: o.from.y, pz: o.from.z });
  }
  stepTosses(C, dt) {
    for (let i = this.tosses.length - 1; i >= 0; i--) {
      const T = this.tosses[i], o = T.o; T.t += dt;
      const u = Math.min(1, T.t / (o.dur || 0.4)), arc = o.arc ?? 1.5;
      const x = T.ax + (T.bx - T.ax) * u, y = T.ay + (T.by - T.ay) * u + 4 * arc * u * (1 - u), z = T.az + (T.bz - T.az) * u;
      T.spin += dt * (o.spin ?? 14);
      if (T.slot >= 0) this.meshes.place(o.mesh, T.slot, x, y, z, x - T.px + 1e-4, y - T.py, z - T.pz, o.len ?? 0.22, T.spin, 0.5, 1);
      if (o.trail) this.safe(o.trail, C, x, y, z, dt);
      T.px = x; T.py = y; T.pz = z;
      if (u >= 1) {
        if (T.slot >= 0) this.meshes.free(o.mesh, T.slot);
        this.tosses[i] = this.tosses[this.tosses.length - 1]; this.tosses.pop();
        if (o.land) this.safe(o.land, C, x, y, z);
      }
    }
  }

  clear() {
    const C = this.C;
    for (const h of this.casts) if (h && h.live) { h.live = false; }
    this.casts.length = 0;
    this.proj.clear(C); this.states.clear(C);
    this.zones.clear(); this.dashes.length = 0; this.pend.length = 0;
    for (const T of this.tosses) if (T.slot >= 0) this.meshes.free(T.o.mesh, T.slot);
    this.tosses.length = 0;
    this.meshes.clear();
  }

  stats() {
    return { projectiles: this.proj.count(), states: this.states.count(), zones: this.zones.size, casts: this.casts.filter(h => h && h.live).length, pending: this.pend.length,
      projMeshes: this.meshes.live(), projMeshDraws: this.meshes.draws(), errors: this.errors.slice(), classes: Object.keys(REG.classes) };
  }
}
