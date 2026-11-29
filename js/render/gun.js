// The Sharpshooter's blunderbuss (docs/remodel/03-weapons-and-sockets.md §4.5, 05-animations.md §4.11): a rigid item
// merged into the skin on grip_r (the `trigger` hand pose) with its marker empties under the socket — `muzzle` (the
// projectile origin, heroes.js tip / focus), `stock` (the butt plate's centre), `grip2` (the fore-end, the left hand's
// IK target, heroes.js setupIK) and `fx_core` (the pan). This module puts it to the shoulder and fires it.
//
// Who aims, decided every frame:
//   - a clip with gun markers (the Phase 4 `rf` set: an `rf_*` clip, or a manifest clip with `"gun"`): the clip moves the
//     arms; while its stock should be on the shoulder (`"gun": "aimed"` throughout; `"shot"` from `shoulder` to `lower`,
//     by default from its start to `release` + GUN.clipHold; `"hip"` / `"rest"` never) a light right-arm IK only moves the
//     stock onto the shoulder pocket (the clip's gun angle and elbow kept) and the left hand is laid back onto grip2; the
//     shot is the clip's `release` (its own recoil);
//   - else the procedural aim (GunAim, below) — today's generic 'bow' attack clip, idle and run carry no gun markers.
//     A ranged shot (heroes.js play: a gated gun event whose release is the clip's impact = RANGED_LEAD after the click)
//     raises the gun on top of whatever clip plays, over the time left to the release: the chest turns a little side-on
//     (the left shoulder leads), the stock goes into the right shoulder pocket with the bore on the aim line, the right
//     fist onto the grip and the left onto the fore-end by two-bone IK, the head turns onto the target and leans the
//     sighting eye over the comb (cheek on the stock). It fires on the release — or at once when the gun is
//     already up — recoils (muzzle up, chest back, GUN.recoil), holds the aim until GUN.hold s after the last shot (a
//     shot in that time fires at once; a held auto attack keeps it up) and lowers back to whatever the clip carries.
//     Casting an aimed ability (GUN.aimCast: Aimed Shot) shoulders the gun for the cast; its release then fires at once.
// heroes.js: shotPending / arrowLaunch / shotsFired (vfx.js holds the projectile back until the shot and starts it at
// the muzzle) and focusWorld (while the gun is down, the muzzle where the shouldered gun will be: the click's flash).
// No allocation per frame.
import * as THREE from 'three';
import { clipMeta } from './attack-anims.js';
import { solveArm, turnAbout, ease, easeOut, basisQ } from './bow.js';

// The procedural aim. Aim frame: x = the champion's left, y = up, z = the aim (its facing, level; pitched toward aimAt
// when one is set), m / °.
//   twist: ° the chest turns right of the aim (the left shoulder leads); headTurn: share of the head's turn back onto the
//   aim; pocket: the butt plate's centre (`stock`) from upperarm_r, in the chest's frame (x left, y up, z the chest's
//   facing) — the front of the shoulder, low enough that the comb comes under the cheek (the blunderbuss's butt plate is
//   0.28 m tall: its centre sits by the armpit, its heel at the top of the shoulder); cant: ° the gun's top leans left;
//   eye: the sighting (right) eye from the head joint in the champion's rest frame; sight: where the eye goes, from the
//   line through the grip centre along the bore: [up (the gun's top), left] m — over the comb, the cheek against its left
//   side; lean / leanMax: share / most ° the neck and head lean to put the eye there (cheek weld); reach: share of an
//   arm's length the IK may use; slide: m the left hand may slide back along the fore-end when grip2 is out of its
//   reach; poles: the elbows' bend (aim frame);
//   minRaise: the shortest raise (s); inT: s to raise for an aimed cast; outT: s to blend out when interrupted; hold: s
//   after the last shot the aim is held; down: s to lower; recoil: t s in all, peak s to the top of the kick, up ° the
//   muzzle rises (about the stock), spine ° the chest rocks back (moves the shoulder and the stock back with it);
//   clipHold: s after a clip's release its stock stays shouldered (no `lower` marker); fix: s the clip correction
//   blends in / out; aimCast: abilities whose cast is held aimed
export const GUN = {
  twist: 25, headTurn: 1,
  pocket: [0.03, -0.12, 0.07], cant: 0,
  eye: [-0.04, -0.045, 0.07], sight: [0.05, 0.07], lean: 1, leanMax: 20,
  reach: 0.98, slide: 0.12,
  poles: { r: [-0.55, -0.8, -0.2], l: [0.35, -0.9, 0.15] },
  minRaise: 0.06, inT: 0.2, outT: 0.25, hold: 2.4, down: 0.35,
  recoil: { t: 0.12, peak: 0.025, up: 7, spine: 5 },
  clipHold: 0.3, fix: 0.08,
  aimCast: ['aimed_shot'],
  // aimTol: ° an up gun may be off the facing the body is turning to (world.js ch.wantYaw) and still fire at once; else
  // the shot waits for the body to come round, at most wait s after its release (vfx.js holds the bolt: pending)
  aimTol: 10, wait: 0.2,
  // ready: the hold while nothing else has the arms (idle, run, hits; the aim blends from it): low ready — the stock in
  // the shoulder pocket moved by pocket [left, up, forward] m (in and back: the left hand reaches the fore-end, also on the run),
  // the bore pitch ° below level on the facing, the chest twist ° side-on (the rf clips carry the gun across the hips,
  // muzzle left: gripfix QA); victory: the gun raised (pitch < 0: up, yaw ° to the left, its own pocket), blended in
  // over blend s; inT / outT: s
  ready: { pitch: 20, twist: 35, pocket: [0.04, 0, -0.04], inT: 0.25, outT: 0.15, victory: { pitch: -60, twist: 0, yaw: 15, pocket: [0.05, -0.3, 0.2], blend: 0.4 } },
};

// a clip's gun events: { clip: true, mode, release, shoulder, lower } for a clip that drives the gun itself (rf set),
// { gate: true, release: impact } for a shot played on a clip without gun markers (the procedural aim fires it), or null
const EVENTS = new Map();
export function gunEvents(id, impact = null, shot = false) {
  if (!id) return null;
  const key = shot ? id + '|shot|' + impact : id;
  if (EVENTS.has(key)) return EVENTS.get(key);
  const m = clipMeta(id), mk = m ? m.markers || {} : {};
  let r = null;
  if (m && (m.gun || /^rf_/.test(id))) {
    const rel = mk.release != null ? Number(mk.release) : null;
    const mode = ['aimed', 'shot', 'hip', 'rest'].includes(m.gun) ? m.gun : rel != null && !/toss/.test(id) ? 'shot' : 'rest';
    r = { clip: true, gate: false, mode, release: rel, shoulder: mk.shoulder != null ? Number(mk.shoulder) : 0,
      lower: mk.lower != null ? Number(mk.lower) : rel != null ? rel + GUN.clipHold : Infinity };
  } else if (shot && impact != null) r = { clip: false, gate: true, release: impact };
  EVENTS.set(key, r);
  return r;
}

const V3 = () => new THREE.Vector3(), Q4 = () => new THREE.Quaternion(), DEG = Math.PI / 180;
const _up = new THREE.Vector3(0, 1, 0), _D = V3(), _Dp = V3(), _X = V3(), _Y = V3(), _F = V3(), _L = V3(), _P = V3(), _O = V3(), _T = V3();
const _a = V3(), _b = V3(), _c = V3(), _s = V3(), _e = V3(), _n = V3();
const _qA = Q4(), _qG = Q4(), _qH = Q4(), _qT = Q4(), _qR = Q4(), _M = new THREE.Matrix4();
const _rs = V3(), _re = V3(), _rn = V3(), _rq = Q4(), _rq2 = Q4(), _lT = V3(), _lS = V3(), _lP = V3(), _lq = Q4(), _lQ = Q4();
const NO_ST = {};
const _gD = V3(), _gX = V3(), _gP = V3(), _gY = V3(), _gO = V3(), _gT = V3(), _gE = V3(), _gA = V3(), _gL = V3(), _gq = Q4(), _gH = Q4(), _gR = Q4(), _gF = Q4();
// a rotation whose +X is X and +Y is Y (made square to X), no allocation (bow.js basisQ allocates: setup only)
function basisInto(X, Y, out) {
  _a.copy(X).normalize(); _b.copy(Y).addScaledVector(_a, -Y.dot(_a)).normalize(); _c.crossVectors(_a, _b);
  return out.setFromRotationMatrix(_M.makeBasis(_a, _b, _c));
}
// turn a bone about a world axis by angle (rad)
function rotWorld(b, axis, angle) {
  b.parent.updateWorldMatrix(true, false); b.parent.matrixWorld.decompose(_rs, _rq, _re);
  _rn.copy(axis).applyQuaternion(_rq.invert()).normalize(); b.quaternion.premultiply(_rq2.setFromAxisAngle(_rn, angle));
}

export class GunAim {
  // the gun of an assembled champion (heroes.js, after setupIK): the hand item with `muzzle` and `stock` markers on a
  // right-hand socket; null without one, or without the arm / spine / neck joints the aim needs
  static from(ch) {
    const B = ch.bones || {}, need = ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'];
    if (!ch.assembled || need.some(k => !B[k])) return null;
    for (const [w, wp] of Object.entries(ch.weapons || {})) {
      const M = wp.userData?.markers, sock = M && M.muzzle && M.stock ? M.muzzle.parent : null;
      if (sock && M.stock.parent === sock && /_r$/i.test(sock.name) && sock.parent === B.hand_r) return new GunAim(ch, B, w, M, sock);
    }
    return null;
  }
  constructor(ch, B, name, M, sock) {
    this.ch = ch; this.name = name; this.M = M; this.sock = sock;
    this.L1 = [B.upperarm_l, B.lowerarm_l, B.hand_l]; this.R1 = [B.upperarm_r, B.lowerarm_r, B.hand_r];
    this.spine = [[B.spine_01, 0.25], [B.spine_02, 0.35], [B.spine_03, 0.4]]; this.chest = B.spine_03;
    this.neck = [[B.neck_01, 0.5], [B.Head, 0.5]]; this.head = B.Head; this.leanList = [[B.neck_01, 0.5], [B.Head, 1]];
    // the gun's frame in the socket's (grip space, 03 §4.5): the bore along +Y, its top at −X (the trigger side, +X, is
    // down), the lock side +Z (the pan, fx_core, sits off the bore on that side)
    const boreL = new THREE.Vector3(0, 1, 0);
    this.gunInvL = basisQ(boreL, new THREE.Vector3(-1, 0, 0), new THREE.Quaternion()).invert();
    this.stockL = M.stock.position.clone(); this.muzzleL = M.muzzle.position.clone(); this.boreL = boreL;
    // rest-pose frames: the champion's facing in the chest's and the head's frames, the sighting eye in the head's
    ch.root.updateMatrixWorld(true);
    const wq = o => o.getWorldQuaternion(new THREE.Quaternion());
    const rootQ = wq(ch.root), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQ);
    this.chestF = fwd.clone().applyQuaternion(wq(this.chest).invert()); this.headF = fwd.clone().applyQuaternion(wq(this.head).invert());
    const s = ch.root.getWorldScale(new THREE.Vector3()).x || 1;
    this.eyeL = this.head.worldToLocal(this.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(...GUN.eye).multiplyScalar(s).applyQuaternion(rootQ)));
    this.poles = Object.fromEntries(Object.entries(GUN.poles).map(([k, v]) => [k, new THREE.Vector3(...v).normalize()]));
    // state: mode off | up (raising or aimed; pend = the shot waiting for its release) | down (lowering)
    this.mode = 'off'; this.w = 0; this.inRate = 1 / GUN.inT; this.act = null; this.pend = null;
    this.holdT = 0; this.recT = 9; this.kick = 0; this.cw = 0; this.lPose = false;
    this.shots = 0; this.shotT = -1; this.aimAt = null; // aimAt: an optional world point to aim at (else the facing, level)
    this.short = 0; this.slid = 0; this.lean = 0;     // QA: how far the left wrist stays short of its target, slid back, the head's lean (°)
    this.rw = 0; this.vk = 0;                         // the ready hold's weight, its victory share (GUN.ready)
    // the bones this layer turns are put back to the animation's values before the next mixer update (heroes.js)
    ch.layerSaved = ch.layerSaved || [];
    for (const b of [...this.L1, ...this.R1, ...this.spine.map(x => x[0]), ...this.neck.map(x => x[0])]) if (!ch.layerSaved.some(S => S.node === b)) ch.layerSaved.push({ node: b, q: b.quaternion.clone() });
    // where the muzzle will be once shouldered (root frame): measured on the rest pose now, kept up to date while aimed
    this.aimMuzzleL = new THREE.Vector3(); this.hasAim = false;
    const saved = ch.layerSaved.map(S => S.node.quaternion.clone());
    this.w = 1; this.pose(0); this.w = 0;
    this.M.muzzle.updateWorldMatrix(true, false); this.storeAim();
    ch.layerSaved.forEach((S, i) => S.node.quaternion.copy(saved[i])); ch.root.updateMatrixWorld(true);
  }
  storeAim() {
    this.ch.root.updateWorldMatrix(true, false);
    this.aimMuzzleL.setFromMatrixPosition(this.M.muzzle.matrixWorld).applyMatrix4(_M.copy(this.ch.root.matrixWorld).invert()); this.hasAim = true;
  }
  // the muzzle for effects: where it is while the gun is up, else where it will be at the shoulder
  focusWorld(out) {
    if (this.w >= 0.999 || !this.hasAim) return this.M.muzzle.getWorldPosition(out);
    this.ch.root.updateWorldMatrix(true, false); return out.copy(this.aimMuzzleL).applyMatrix4(this.ch.root.matrixWorld);
  }
  // vfx.js: the playing shot hasn't left the muzzle yet (procedural: until it fires; clip: until its release)
  pending() { const c = this.ch.cur; return !!(c && !c.out && c.gunEv && c.gunRel != null && !c.gunFired && c.a.time < c.gunRel + (c.gunEv.gate ? GUN.wait : 0)); }
  // the last shot's muzzle (world) and a point 0.1 m behind it on the bore (outBack)
  launchWorld(out, outBack = null) {
    this.sock.updateWorldMatrix(true, false); out.copy(this.muzzleL).applyMatrix4(this.sock.matrixWorld);
    if (outBack) outBack.copy(this.boreL).transformDirection(this.sock.matrixWorld).multiplyScalar(-0.1).add(out);
    return out;
  }
  // st: the champion's state (heroes.js update: dead, stunned, casting …); omitted / dt 0 for a still pose (viewer)
  update(dt, st = NO_ST) {
    this.ready(dt, st);
    const ch = this.ch, c = ch.cur, E = c && !c.out ? c.gunEv : null;
    if (E && E.clip) this.clipShot(c, E);
    if (!(dt > 0)) { if (E && E.clip) this.fixClip(0, c, E); else this.pose(0); return; }
    this.recT += dt; this.holdT += dt; // (before any shot: a shot's frame shows the gun on target, its kick starts on the next)
    const shotAct = E && E.gate && c.gunRel != null ? c : null;              // a shot the procedural aim fires
    const aimCast = !!(st.casting && GUN.aimCast.includes(st.castAb));
    const busy = c && !c.out && !shotAct && c.kind !== 'hit' && (c.w > 0.3 || c.t > 0.05); // another action (an ability, a dash, a clip-driven shot)
    if (st.dead || st.stunned || st.victory || st.tempest || (st.casting && !aimCast) || busy) { if (this.mode !== 'off') this.stop(); }
    else {
      if (shotAct && shotAct !== this.act) this.shoot(shotAct);
      if (aimCast && this.mode !== 'up') { this.mode = 'up'; this.inRate = 1 / GUN.inT; this.holdT = 0; }
    }
    if (this.pend && this.pend !== shotAct) { this.pend = null; if (!aimCast && this.mode === 'up') this.lower(); } // cut off before its release: no shot
    if (this.pend && c.a.time >= c.gunRel - 1e-4 && (!this.turning() || c.a.time >= c.gunRel + GUN.wait - 1e-4)) this.fire(c); // (not while the body still turns onto it)
    if (aimCast) this.holdT = 0;
    if (this.mode === 'up' && !this.pend && this.holdT >= GUN.hold) this.lower();
    const want = this.mode === 'up' ? 1 : 0, rate = this.mode === 'up' ? this.inRate : this.mode === 'down' ? 1 / GUN.down : 1 / GUN.outT;
    this.w = Math.max(0, Math.min(1, this.w + Math.max(-dt * rate, Math.min(dt * rate, want - this.w))));
    if (this.mode === 'down' && this.w <= 0) this.mode = 'off';
    // the left hand closes on the fore-end while it holds it
    const l = this.w > 0.3; if (l !== this.lPose) { this.lPose = l; const K = ch.ik; ch.setHandPose('l', l || K?.posed ? 'fist_2h' : ch.handWant?.l || null); }
    this.pose(dt);                                                                        // (fading out under a clip-driven shot)
    if (E && E.clip) this.fixClip(dt, c, E); else this.cw = 0;
    if (this.w >= 0.999 && this.kick <= 0) this.storeAim();
  }
  // a shot: fires at once when the gun is up, else raises it over the time left to the clip's release and fires then
  shoot(c) {
    this.act = c;
    if (this.mode === 'up' && this.w >= 0.98 && !this.pend && !this.turning()) { this.fire(c); return; }
    const left = Math.max(0, (c.gunRel - c.a.time) / Math.max(1e-3, Math.abs(c.a.timeScale) || 1));
    this.mode = 'up'; this.pend = c; this.inRate = 1 / Math.max(GUN.minRaise, left);
  }
  fire(c) { c.gunFired = true; this.pend = null; this.shots++; this.shotT = this.ch.time; this.recT = 0; this.holdT = 0; this.mode = 'up'; }
  lower() { this.mode = 'down'; this.pend = null; }
  stop() { this.mode = 'off'; this.pend = null; } // (act is kept: only a new shot aims again)
  // the body is still turning onto the shot: world.js ch.wantYaw (the facing it turns to: an ability's target, a ranged
  // auto's aim) more than GUN.aimTol off the facing now
  turning() { const ch = this.ch, y = ch.wantYaw; if (y == null) return false; const d = y - ch.root.rotation.y; return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) > GUN.aimTol * DEG; }
  // a clip that drives the gun: its release is the shot
  clipShot(c, E) {
    if (E.release != null && !c.gunFired && c.a.time >= E.release - 1e-4) { c.gunFired = true; this.shots++; this.shotT = this.ch.time; }
  }
  // the recoil now: 0 → 1 at peak → 0 at t (smooth)
  recoil() {
    const R = GUN.recoil, t = this.recT;
    return t >= R.t ? 0 : t < R.peak ? ease(t / R.peak) : 1 - ease((t - R.peak) / (R.t - R.peak));
  }
  // the shoulder pocket (world) into out: upperarm_r + GUN.pocket in the chest's frame
  pocket(out, off = null) {
    const U = this.R1[0];
    this.chest.updateWorldMatrix(true, false); this.chest.matrixWorld.decompose(_s, _qT, _e);
    _F.copy(this.chestF).applyQuaternion(_qT); _F.y = 0; if (_F.lengthSq() < 1e-8) _F.set(0, 0, 1); _F.normalize();
    _L.crossVectors(_up, _F).normalize();
    U.updateWorldMatrix(true, false); _e.setFromMatrixScale(this.ch.root.matrixWorld);
    const k = _e.x || 1, p = GUN.pocket;
    out.setFromMatrixPosition(U.matrixWorld).addScaledVector(_L, p[0] * k).addScaledVector(_up, p[1] * k).addScaledVector(_F, p[2] * k);
    return off ? out.addScaledVector(_L, off[0] * k).addScaledVector(_up, off[1] * k).addScaledVector(_F, off[2] * k) : out;
  }
  // the ready hold (GUN.ready): low ready, or the gun raised in a victory; the right arm and the left hand by IK
  ready(dt, st) {
    const ch = this.ch, c = ch.cur, E = c && !c.out ? c.gunEv : null, R = GUN.ready, V = R.victory;
    const shot = E && E.gate && c.gunRel != null, aimCast = !!(st.casting && GUN.aimCast.includes(st.castAb));
    // the hold stays through a reaction (hit, interrupt), a dash (Disengage: cm_dash_back, the legs leap back) and a
    // library action that isn't a shot (Freezing Trap's toss, Spell_Simple_Shoot: the right hand keeps the gun at low
    // ready, the left arm and the chest play the clip) — those clips swung the gun down, back or across the body
    const lib = !!(c && !c.out && !shot && c.kind !== 'hit' && !clipMeta(c.id)), dash = !!(ch.move && ch.move.kind === 'dash' && c && !c.out);
    const busy = c && !c.out && !shot && c.kind !== 'hit' && c.kind !== 'interrupt' && !lib && !dash && (c.w > 0.3 || c.t > 0.05);
    const want = st.dead || st.stunned || st.tempest || (st.casting && !aimCast) || busy || (E && E.clip) || (st.victory && !V) ? 0 : 1;
    const vw = st.victory ? 1 : 0;
    if (dt > 0) {
      const r = want ? 1 / R.inT : 1 / R.outT; this.rw = Math.max(0, Math.min(1, this.rw + Math.max(-dt * r, Math.min(dt * r, want - this.rw))));
      if (V) { const s = dt / V.blend; this.vk = Math.max(0, Math.min(1, this.vk + Math.max(-s, Math.min(s, vw - this.vk)))); }
    } else { this.rw = want; this.vk = vw; }
    const w = ease(this.rw); if (!(w > 0)) return;
    const v = V ? ease(this.vk) : 0, mix = (a, b) => a + (b - a) * v;
    ch.root.updateWorldMatrix(true, false);
    const D = _gD.setFromMatrixColumn(ch.root.matrixWorld, 2); D.y = 0; if (D.lengthSq() < 1e-8) D.set(0, 0, 1); D.normalize();
    _gX.crossVectors(_up, D).normalize();
    const p = mix(R.pitch, V ? V.pitch : 0) * DEG, yaw = mix(0, V ? V.yaw : 0) * DEG;
    const B = _gA.copy(D).applyAxisAngle(_up, yaw).multiplyScalar(Math.cos(p)).addScaledVector(_up, -Math.sin(p)).normalize(); // the bore
    if (!lib) turnAbout(this.spine, this.chest, this.chestF, D, -mix(R.twist, V ? V.twist : 0) * DEG, w);
    _gY.copy(_up).addScaledVector(B, -B.y); if (_gY.lengthSq() < 1e-6) _gY.copy(D).negate();          // the gun's top
    basisInto(B, _gY, _gq).multiply(this.gunInvL);                                                     // the socket's world rotation
    const o0 = R.pocket || [0, 0, 0], o1 = V ? V.pocket : o0, off = this._off || (this._off = [0, 0, 0]);
    for (let i = 0; i < 3; i++) off[i] = mix(o0[i], o1[i]);
    const [Ur, Lr, Hr] = this.R1, S = this.sock, P = this.pocket(_gP, off);
    Hr.updateWorldMatrix(true, false); Hr.matrixWorld.decompose(_gO, _gH, _gE);
    _gO.copy(this.stockL).multiply(_gE).multiply(S.scale).applyQuaternion(_gq); const O = _gT.copy(P).sub(_gO); // the socket: stock on P
    _gH.copy(_gq).multiply(_gR.copy(S.quaternion).invert());
    _gO.copy(S.position).multiply(_gE).applyQuaternion(_gH); O.sub(_gO);                                // the wrist
    _gF.setFromRotationMatrix(_M.makeBasis(_gX, _up, D));                                              // the aim frame (level)
    solveArm(Ur, Lr, Hr, O, _gH, _gL.copy(this.poles.r).applyQuaternion(_gF), w, GUN.reach);
    if (!lib) this.leftHand(_gD.copy(this.poles.l).applyQuaternion(_gF), w);
  }
  pose(dt) {
    // the layer's weight: a raise takes over at once (ease-out: the clip under it is a bow motion), a let-down eases
    const ch = this.ch, u = Math.min(1, this.w), w = this.mode === 'up' ? easeOut(u) : ease(u); if (!(w > 0)) { this.kick = 0; return; }
    // the aim frame: D = the facing (level), X = its left; Dp = the aim, pitched toward aimAt
    ch.root.updateWorldMatrix(true, false);
    const D = _D.setFromMatrixColumn(ch.root.matrixWorld, 2); D.y = 0; if (D.lengthSq() < 1e-8) D.set(0, 0, 1); D.normalize();
    _X.crossVectors(_up, D).normalize();
    _Dp.copy(D);
    if (this.aimAt) { const U = this.R1[0]; U.updateWorldMatrix(true, false); _T.copy(this.aimAt).sub(_s.setFromMatrixPosition(U.matrixWorld)); const h = Math.hypot(_T.x, _T.z); if (h > 0.5) { const p = Math.max(-0.5, Math.min(0.5, Math.atan2(_T.y, h))); _Dp.copy(D).multiplyScalar(Math.cos(p)).addScaledVector(_up, Math.sin(p)); } }
    const k = this.kick = this.recoil();
    // chest side-on (and rocked back by the recoil), the head back on the target
    turnAbout(this.spine, this.chest, this.chestF, D, -GUN.twist * DEG, w);
    if (k > 0) rotWorld(this.chest, _X, -GUN.recoil.spine * DEG * k * w);
    turnAbout(this.neck, this.head, this.headF, D, 0, w * GUN.headTurn);
    // the gun: bore on the aim (canted, muzzle kicked up about the stock), stock in the shoulder pocket
    _Y.copy(_up).applyAxisAngle(_Dp, GUN.cant * DEG); _Y.addScaledVector(_Dp, -_Y.dot(_Dp));
    basisInto(_Dp, _Y, _qG).multiply(this.gunInvL);                                    // the socket's world rotation
    if (k > 0) _qG.premultiply(_qT.setFromAxisAngle(_X, -GUN.recoil.up * DEG * k));
    const [Ur, Lr, Hr] = this.R1, S = this.sock, P = this.pocket(_P);
    Hr.updateWorldMatrix(true, false); Hr.matrixWorld.decompose(_O, _qH, _e);           // the hand's world scale (_e)
    _O.copy(this.stockL).multiply(_e).multiply(S.scale).applyQuaternion(_qG); const O = _T.copy(P).sub(_O); // the socket's place: stock on P
    // the right hand: the socket (its local place / turn in hand_r) onto O, _qG
    _qH.copy(_qG).multiply(_qR.copy(S.quaternion).invert());
    _O.copy(S.position).multiply(_e).applyQuaternion(_qH); O.sub(_O);                   // the wrist
    _qA.setFromRotationMatrix(_M.makeBasis(_X, _up, D));                                // the aim frame (level)
    solveArm(Ur, Lr, Hr, O, _qH, _a.copy(this.poles.r).applyQuaternion(_qA), w, GUN.reach);
    // the left hand on the fore-end where the gun now is, the elbow down
    this.leftHand(_lP.copy(this.poles.l).applyQuaternion(_qA), w);
    // cheek weld: lean the neck, then the head, so the sighting eye comes onto the sight line (along the bore, GUN.sight
    // over and left of the grip centre)
    this.lean = 0;
    if (GUN.lean > 0) {
      S.updateWorldMatrix(true, false);
      const sc = ch.root.getWorldScale(_e).x;
      _n.copy(this.boreL).transformDirection(S.matrixWorld);                              // the bore (world)
      _Y.set(-1, 0, 0).transformDirection(S.matrixWorld);                                 // the gun's top (world)
      _c.set(0, 0, -1).transformDirection(S.matrixWorld);                                 // the gun's left (world; +Z = the lock side)
      _c.multiplyScalar(GUN.sight[1] * sc).addScaledVector(_Y, GUN.sight[0] * sc).add(_O.setFromMatrixPosition(S.matrixWorld)); // a point on the sight line
      for (const [b, share] of this.leanList) {
        this.head.updateWorldMatrix(true, false);
        _e.copy(this.eyeL).applyMatrix4(this.head.matrixWorld);                           // the eye now
        _a.copy(_e).sub(_c); _b.copy(_c).addScaledVector(_n, _a.dot(_n));                 // its place on the sight line
        b.updateWorldMatrix(true, false); _O.setFromMatrixPosition(b.matrixWorld);
        _e.sub(_O).normalize(); _b.sub(_O).normalize();
        let ang = Math.acos(Math.max(-1, Math.min(1, _e.dot(_b)))); if (!(ang > 1e-5)) continue;
        ang = Math.min(ang * share, GUN.leanMax * DEG * 0.5) * GUN.lean * w;             // each joint at most half of leanMax
        _a.crossVectors(_e, _b); if (_a.lengthSq() < 1e-12) continue;
        rotWorld(b, _a.normalize(), ang); this.lean += ang / DEG;
      }
    }
  }
  // the left hand onto grip2 (its grip frame / wrist offset from heroes.js setupIK), slid back along the bore (≤ GUN.slide)
  // when the fore-end is out of the arm's reach; pole: the elbow's bend (world), null = the arm's own (the clip's)
  leftHand(pole, w) {
    const K = this.ch.ik, [Ul, Ll, Hl] = this.L1; if (!K || !K.target || !(w > 0)) return;
    Hl.updateWorldMatrix(true, false); K.target.updateWorldMatrix(true, false); K.target.matrixWorld.decompose(_lT, _lq, _lS);
    _lQ.copy(_lq).multiply(K.relInv);
    _lT.sub(_lS.copy(K.off).applyQuaternion(_lQ));                                       // the wrist on grip2
    _a.setFromMatrixPosition(Ul.matrixWorld); _b.setFromMatrixPosition(Ll.matrixWorld); _c.setFromMatrixPosition(Hl.matrixWorld);
    const R = (_a.distanceTo(_b) + _b.distanceTo(_c)) * GUN.reach, d = _lT.distanceTo(_a);
    this.slid = 0;
    if (d > R) { this.slid = Math.min(GUN.slide, d - R); _lS.copy(this.boreL).transformDirection(this.sock.matrixWorld); _lT.addScaledVector(_lS, -this.slid); }
    this.short = Math.max(0, _lT.distanceTo(_a) - R);
    if (!pole) pole = _lP.subVectors(_b, _a);                                             // the clip's own elbow
    solveArm(Ul, Ll, Hl, _lT, _lQ, pole, w, GUN.reach);
  }
  // clip-driven: the stock onto the shoulder pocket (the clip's gun angle and elbow kept), then the left hand back on
  // grip2 (heroes.js armIK put it on the gun where the clip held it); blended in / out over GUN.fix s
  fixClip(dt, c, E) {
    const t = c.a.time, on = E.mode === 'aimed' || (E.mode === 'shot' && t >= E.shoulder && t < E.lower);
    const step = dt > 0 ? dt / GUN.fix : 1;
    this.cw = Math.max(0, Math.min(1, this.cw + (on ? step : -step)));
    if (!(this.cw > 0)) return;
    const [U, Lo, Hd] = this.R1, P = this.pocket(_P);
    this.M.stock.updateWorldMatrix(true, false);
    _T.setFromMatrixPosition(this.M.stock.matrixWorld);
    Hd.matrixWorld.decompose(_O, _qH, _e);
    _O.add(_a.subVectors(P, _T));                                                         // the wrist moved by as much
    _n.setFromMatrixPosition(Lo.matrixWorld).sub(_b.setFromMatrixPosition(U.matrixWorld)); // the clip's own elbow
    solveArm(U, Lo, Hd, _O, _qH, _n, this.cw, 1);
    const K = this.ch.ik; if (K) this.leftHand(null, K.w * this.cw);
  }
  // QA: mode, weight, shots, the recoil now, the head's lean (°), the left hand's slide / shortfall (m)
  info() { return { mode: this.mode + (this.pend ? ':pending' : ''), w: this.w, shots: this.shots, kick: this.kick, lean: this.lean, slid: this.slid, short: this.short, clip: this.cw }; }
}
