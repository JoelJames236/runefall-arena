// The Beastmaster's drawn bow (docs/remodel/03-weapons-and-sockets.md §4.4, 05-animations.md §4.10): an assembled
// champion whose skin carries the rigged bow (tools/rig-bow.mjs → assemble-champion: bow_root on grip_l, limb_top,
// limb_bot, string_mid) and the arrow on its own joint under the right hand's nock_r socket.
//
// Who draws, decided every frame:
//   - a clip with bow markers (the Phase 4 `bw` set, 05 §7: `nock` / `draw_start` … `release`, or `"bow": "drawn"`):
//     the clip moves the arms; while its arrow is on the string a light right-arm IK only lays the string hook onto
//     the string's line (BowDraw.fix: bow-space x of the string, the nocking height; the clip's own draw is kept);
//   - else the procedural draw (BowDraw, below) — today's generic 'bow' attack clip, idle and run carry no markers.
//     A ranged shot (heroes.js play: a gated bow event, released at the clip's impact = RANGED_LEAD after the click,
//     the moment vfx.js lets the arrow fly) starts it; on top of whatever clip plays it turns the chest side-on, keeps
//     the head on the target, and puts both arms by IK: the bow arm holds the bow upright (DRAW.cant) out along the
//     aim, the string hand hooks the string at the nock, draws back along the arrow line to the anchor at the jaw,
//     looses on the release, follows through, reaches to the back quiver for the next arrow, nocks it and draws again,
//     then holds at full draw until DRAW.hold s after the loose (a shot in that time looses at once) and lets down.
// Then (heroes.js update, after the body's procedural layers, so the IK aims on the final spine; the viewer's still
// poses call it from handLayer) the string, limbs and arrow:
//   - while the arrow is on the string, string_mid follows nock_r (the right hand's string hook) in bow space, kept on
//     the archer's side of the brace and within BOW.maxDraw of the grip; the limbs turn about bow-space X by up to
//     BOW.limbDeg, in proportion to the draw, so the tips come toward the archer; the arrow's joint is put on the string,
//     pointing at nock_rest; hands: left bow_grip (the item's pose), right bow_draw;
//   - at the release the string springs back to brace (critically damped: settled after BOW.settle s), the limbs relax
//     with it, the arrow joint is scaled to 0 and the shot is recorded where the arrow was (vfx.js starts the flying
//     arrow there); the right hand goes `relaxed`. Leaving the string without a release (an interrupted draw) lets it
//     down the same way, with no shot. An arrow in the hand off the string (procedural: from the quiver to the nock)
//     rides nock_r at its bind place.
// Manifest markers (05 §7): `nock` / `draw_start` (arrow on, string hooked), `release`, `full_draw` (informational);
// a clip that holds the arrow drawn from its first frame says `"bow": "drawn"` (bw_idle), else a clip whose first bow
// event is `release` starts drawn (bw_shot: release 0.12, nock 0.45). No allocation per frame.
import * as THREE from 'three';
import { clipMeta } from './attack-anims.js';

// maxDraw: m from the grip to the nock at full draw; limbDeg: each limb's turn at full draw; settle: s for the
// spring-back to settle (to 2 %); hookIn: s for the string to reach the hand when an arrow is put on it; zone (gated
// clips without the procedural draw only): the hand counts as at the string when, in bow space (m), it is behind the
// brace (z ≥ brace − 0.02), within x / y of the bow's middle, and no further than maxDraw + 0.1 from the grip
export const BOW = { maxDraw: 0.8, limbDeg: 14, settle: 0.06, hookIn: 0.05, zone: { x: 0.2, y: 0.4 } };

// The procedural draw. Aim frame: x = the archer's left, y = up, z = the champion's facing (the aim), m.
//   twist: ° the chest turns right of the aim (the bow shoulder leads); headTurn: share of the head's turn back to the
//   aim; cant: ° the bow's top leans toward the string hand; anchor: the nock at full draw, from the head joint; len: m
//   from the anchor to nock_rest at full draw (shorter when the bow arm can't reach); reach: share of an arm's length
//   the IK may use; inT / outT: s the layer blends in / out; follow: the string hand after the loose, from the anchor;
//   quiver: where it takes the next arrow (from the anchor); t: s after the loose — follow-through ends, the arrow is
//   in the hand (grab), the hand is at the quiver, the arrow on the string (nock), full draw; hold: s after the loose
//   the draw is held for the next shot; down: s to let the string down; aim: share of the time to the release a shot
//   from rest takes to reach the anchor, hookAt: share of that after which the string is hooked; poles: the elbows'
//   bend (aim frame); hand: the string hand's [knuckles, thumb side] (aim frame) while drawing / at the quiver;
//   fix: s the clip-driven hook correction blends in / out
export const DRAW = {
  twist: 55, headTurn: 1, cant: 8,
  anchor: [-0.05, -0.05, 0.11], len: 0.68, reach: 0.97,
  inT: 0.12, outT: 0.3,
  follow: [-0.07, 0.03, -0.12], quiver: [-0.12, 0.16, -0.3],
  t: { follow: 0.1, grab: 0.32, quiver: 0.36, nock: 0.6, full: 1.0 }, hold: 2.4, down: 0.35,
  aim: 0.8, hookAt: 0.45,
  poles: { bow: [0.7, -0.6, -0.1], draw: [-0.4, 0.2, -0.9], quiver: [-0.3, 0.7, 0.6] },
  hand: { draw: [[0.26, 0, 0.97], [0, 1, 0]], quiver: [[-0.2, 0.75, -0.6], [0.9, 0.3, 0.2]] },
  fix: 0.08,
};

// The bow at rest (idle, run, hits: no other action on the arms, no draw): the bow arm holds it upright at the left
// side, string toward the body. The bw clips hang the hand, and a fist's haft lies across the forearm, so their bow sits
// 45–110° from upright (gripfix QA). Aim frame as DRAW. upper: the upper arm's direction [left, up, forward] (the elbow
// below the shoulder); pitch: ° the forearm rises from level; dev: ° the hand bends up from the forearm (the Tripo bow is
// fitted 29° off square to the fingers: pitch + dev bring it upright); inward: share the forearm turns toward the body
// (< 0: out); cant: ° the bow's top leans out; inT / outT: s to blend in / out (the draw takes over from it); reach: share
// of the arm's length the IK may use
export const REST = { upper: [0.32, -0.95, 0], pitch: 10, dev: 18, inward: -0.05, cant: 6, inT: 0.25, outT: 0.15, reach: 0.99 };

// a clip's bow events, sorted: { start: on at t = 0, ev: [[t, on], …], release: first release (s) | null, gate }; null =
// the clip doesn't use the bow. impact / shot: the clip plays as a shot (fallback: release at its impact, gated — the
// procedural draw's shots)
const EVENTS = new Map();
export function bowEvents(id, impact = null, shot = false) {
  if (!id) return null;
  const key = shot ? id + '|shot|' + impact : id;
  if (EVENTS.has(key)) return EVENTS.get(key);
  const m = clipMeta(id), mk = m ? m.markers || {} : {};
  let on = [mk.nock, mk.draw_start].filter(x => x != null).map(Number), off = mk.release != null ? [Number(mk.release)] : [], start, gate = false;
  if (m && (on.length || m.bow)) start = m.bow === 'drawn' || (m.bow !== 'rest' && off.length > 0 && (!on.length || Math.min(...on) > off[0]));
  else if (shot && impact != null) { start = true; off = [impact]; on = []; gate = true; }
  else { EVENTS.set(key, null); return null; }
  const ev = [...on.map(t => [t, true]), ...off.map(t => [t, false])].sort((a, b) => a[0] - b[0]);
  const r = { start, ev, release: off.length ? Math.min(...off) : null, gate };
  EVENTS.set(key, r);
  return r;
}
const onAt = (E, t) => { if (!E) return false; let on = E.start; for (const [te, v] of E.ev) { if (t >= te) on = v; else break; } return on; };

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _r = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _mb = new THREE.Matrix4();
const DEG = Math.PI / 180, _st = { on: false, shot: false, gate: false }, NO_ST = {};

export class BowRig {
  // the bow rig of an assembled champion (heroes.js buildGenerated → nodesLc), or null when its skin has none
  static from(ch) { const n = ch.nodesLc || {}; return n.bow_root && n.string_mid ? new BowRig(ch, n) : null; }
  constructor(ch, n) {
    this.ch = ch; this.root = n.bow_root; this.str = n.string_mid; this.top = n.limb_top || null; this.bot = n.limb_bot || null;
    this.nock = n.nock_r || null; this.arrow = n.arrow || null;
    this.unit = Number(ch.champ?.remodel?.metresPerUnit) || 1;           // bow metres per bow_root local unit
    this.s0 = this.str.position.clone();                                   // brace (bow_root local)
    this.side = Math.sign(this.s0.z) || 1;                                 // the string side (+Z: toward the archer)
    this.brace = this.s0.length() * this.unit;
    const restQ = o => (o ? o.quaternion.clone() : null), axis = o => (o ? new THREE.Vector3(1, 0, 0).applyQuaternion(o.quaternion.clone().invert()) : null);
    this.qTop = restQ(this.top); this.qBot = restQ(this.bot); this.axTop = axis(this.top); this.axBot = axis(this.bot); // bow-space X in each limb's frame
    // the arrow rest (nock_rest) and the arrow's length, from the marker empties
    const nr = n.bow_nock_rest, tip = n.arrow_tip;
    this.restP = nr && nr.parent === this.root ? nr.position.clone() : new THREE.Vector3(0, 0.06 / this.unit, 0);
    this.arrowLen = tip && tip.parent === this.arrow ? tip.position.length() : 0.85 / this.unit; // arrow joint local units
    this.arrowS = this.arrow ? this.arrow.scale.clone() : null;
    this.arrowP0 = this.arrow ? this.arrow.position.clone() : null; this.arrowQ0 = this.arrow ? this.arrow.quaternion.clone() : null; // its place in the hand
    if (this.arrow) this.arrow.scale.setScalar(0);
    this.cur = this.s0.clone(); this.from = this.s0.clone(); this.relX = new THREE.Vector3();
    this.on = false; this.hookK = 1; this.relT = 0; this.springing = false; this.angle = 0;
    this.src = null; this.srcT = 0;
    // shots: count, game time, and where the arrow was at the release (bow_root local: nock, tip)
    this.shots = 0; this.shotT = -1; this.launchL = new THREE.Vector3(); this.launchTipL = new THREE.Vector3();
    this.nockW = new THREE.Vector3(); this.placed = false;
    this.letdowns = 0;
    ch.setHandPose('r', 'relaxed');
    this.draw = BowDraw.from(this, ch); // the procedural draw (null: a body without the arm / spine / finger joints it needs)
  }
  // what the playing clips ask for: the action when it uses the bow (or is mostly in), else the stance / locomotion clip
  state() {
    const ch = this.ch, c = ch.cur;
    let src, E, t;
    if (c && !c.out && c.bowEv && (c.w >= 0.5 || c.t < 0.1)) { src = c; E = c.bowEv; t = c.a.time; } // (a shot holds the bow from its first frame)
    else if (c && !c.out && c.w >= 0.5) { src = c; E = null; t = 0; }
    else { const L = ch.loco; src = L.name; E = bowEvents(L.name); t = L.a ? L.a.time : 0; }
    const on = onAt(E, t);
    let shot = false;
    if (E && src === this.src) for (const [te, v] of E.ev) if (!v && this.srcT < te && t >= te) shot = true;
    this.src = src; this.srcT = t;
    _st.on = on; _st.shot = shot; _st.gate = !!(E && E.gate);
    return _st;
  }
  // the hand (bow_root local) is in the draw zone behind the bow (gated clips without the procedural draw)
  inZone(p) {
    const u = this.unit, Z = BOW.zone;
    return p.z * this.side * u >= this.s0.z * this.side * u - 0.02 && Math.abs(p.x * u) <= Z.x && Math.abs(p.y * u) <= Z.y && p.length() * u <= BOW.maxDraw + 0.1;
  }
  // st: the champion's state (heroes.js update: dead, stunned, casting …); omitted for a still pose (dt 0)
  update(dt, st = NO_ST) {
    const ch = this.ch, S = this.state(), root = this.root, D = this.draw;
    let on, shot, armed = false;
    if (D) {
      D.step(dt, st, S);
      if (D.mode !== 'off') { on = D.hooked; shot = D.loosed; armed = D.armed; } // the procedural draw has the string
      else { on = S.on && !S.gate; shot = S.shot && !S.gate; armed = D.armed && !on; D.fix(dt, on); } // a clip with bow markers
    } else { on = S.on; shot = S.shot; }
    root.updateWorldMatrix(true, false);
    if (on && this.nock) { // the hook in bow space (raw)
      this.nock.updateWorldMatrix(true, false);
      _p.setFromMatrixPosition(this.nock.matrixWorld).applyMatrix4(_m.copy(root.matrixWorld).invert());
      if (!D && S.gate && !this.on && !this.inZone(_p)) on = false; // gated: the hand isn't at the string yet
    }
    if (on !== this.on) {
      this.on = on;
      if (on) { this.from.copy(this.cur); this.hookK = 0; this.springing = false; ch.setHandPose('r', 'bow_draw'); }
      else this.release(shot);
    }
    const unit = this.unit, s0 = this.s0, snap = !(dt > 0); // dt 0: a still pose (the viewer's motion strip) — no blends
    if (snap) { this.hookK = 1; this.springing = false; }
    if (on && this.nock) {
      // kept on the archer's side of the brace, within maxDraw of the grip
      if (_p.z * this.side < s0.z * this.side) _p.z = s0.z;
      const d = _p.length() * unit; if (d > BOW.maxDraw) _p.multiplyScalar(BOW.maxDraw / d);
      if (this.hookK < 1) { this.hookK = Math.min(1, this.hookK + dt / BOW.hookIn); const k = this.hookK * this.hookK * (3 - 2 * this.hookK); this.cur.lerpVectors(this.from, _p, k); }
      else this.cur.copy(_p);
    } else if (this.springing) {
      // critically damped return: x(t) = x0 (1 + w t) e^(−w t), w·settle = 5.83 (2 % left)
      this.relT += dt;
      const w = 5.83 / BOW.settle, k = (1 + w * this.relT) * Math.exp(-w * this.relT);
      if (k < 1e-3) { this.cur.copy(s0); this.springing = false; } else this.cur.copy(s0).addScaledVector(this.relX, k);
    } else this.cur.copy(s0);
    this.str.position.copy(this.cur);
    // limbs: in proportion to the draw beyond brace
    const a = Math.min(1, Math.max(0, (this.cur.length() * unit - this.brace) / Math.max(1e-3, BOW.maxDraw - this.brace)));
    this.angle = a * BOW.limbDeg;
    const th = a * BOW.limbDeg * DEG * this.side;
    if (this.top) this.top.quaternion.copy(this.qTop).multiply(_r.setFromAxisAngle(this.axTop, th));
    if (this.bot) this.bot.quaternion.copy(this.qBot).multiply(_r.setFromAxisAngle(this.axBot, -th));
    // the arrow: on the string (its nock on it, pointing at nock_rest), in the hand (its bind place on nock_r), or hidden
    if (this.arrow && this.nock) {
      if (on) this.placeArrow();
      else { this.placed = false; if (armed) { this.arrow.position.copy(this.arrowP0); this.arrow.quaternion.copy(this.arrowQ0); this.arrow.scale.copy(this.arrowS); } else this.arrow.scale.setScalar(0); }
    }
  }
  placeArrow() {
    const root = this.root, N = this.nock, A = this.arrow;
    this.nockW.copy(this.cur).applyMatrix4(root.matrixWorld);
    _a.copy(this.restP).applyMatrix4(root.matrixWorld);
    _y.subVectors(_a, this.nockW); if (_y.lengthSq() < 1e-12) _y.set(0, 0, -this.side).transformDirection(root.matrixWorld); _y.normalize();
    _x.setFromMatrixColumn(root.matrixWorld, 0).normalize().negate();      // bow −X
    _z.copy(_x).addScaledVector(_y, -_x.dot(_y)); if (_z.lengthSq() < 1e-8) _z.set(0, 1, 0).addScaledVector(_y, -_y.y); _z.normalize();
    _x.crossVectors(_y, _z);
    _q.setFromRotationMatrix(_mb.makeBasis(_x, _y, _z));                   // the arrow's world rotation
    N.updateWorldMatrix(true, false); N.matrixWorld.decompose(_b, _r, _s); // nock_r's world frame (its scale = the body's)
    A.quaternion.copy(_r).invert().multiply(_q);
    A.position.copy(this.nockW).sub(_b).applyQuaternion(_r.invert()).divide(_s);
    A.scale.copy(this.arrowS);
    this.placed = true;
  }
  release(shot) {
    // the shot is kept in bow space (the nock on the string, the tip toward nock_rest): world positions are made when
    // asked (launchWorld), so whatever turns the body after this frame turns the launch with it
    if (shot && this.placed) { this.shots++; this.shotT = this.ch.time; this.launchL.copy(this.cur); this.launchTipL.subVectors(this.restP, this.cur).setLength(this.arrowLen).add(this.cur); }
    else if (!shot) this.letdowns++;
    this.relX.copy(this.cur).sub(this.s0); this.relT = 0; this.springing = this.relX.lengthSq() > 0;
    if (this.arrow) this.arrow.scale.setScalar(0);
    this.placed = false;
    this.ch.setHandPose('r', this.draw?.armed ? 'bow_draw' : 'relaxed');
  }
  // the last shot in world space now: tip (out) and nock (outNock) of the arrow as it left the string
  launchWorld(out, outNock = null) {
    this.root.updateWorldMatrix(true, false);
    out.copy(this.launchTipL).applyMatrix4(this.root.matrixWorld);
    if (outNock) outNock.copy(this.launchL).applyMatrix4(this.root.matrixWorld);
    return out;
  }
  // the draw now: string_mid's distance from the grip (m), from brace (m), the limb angle (°), whether an arrow is on;
  // the procedural draw's mode / phase / layer weight / draw length
  info() {
    const d = this.cur.length() * this.unit, D = this.draw;
    return { draw: d, pull: d - this.brace, limb: this.angle, on: this.on, hooked: this.on && this.hookK >= 1, arrow: !!(this.arrow && this.arrow.scale.x > 0), shots: this.shots, letdowns: this.letdowns,
      mode: D ? D.mode + (D.mode === 'cycle' ? ':' + D.ph : '') : null, w: D ? D.w : 0, len: D ? D.L : 0 };
  }
}

// ---------------------------------------------------------------------------------------------- the procedural draw
const V3 = () => new THREE.Vector3(), Q4 = () => new THREE.Quaternion();
const _iA = V3(), _iB = V3(), _iC = V3(), _iD = V3(), _iP = V3(), _iE = V3(), _iW = V3(), _i1 = V3(), _i2 = V3(), _iS = V3();
const _iq1 = Q4(), _iq2 = Q4(), _iqp = Q4(), _iqu = Q4(), _iql = Q4(), _iqx = Q4(), _iqy = Q4(), _iqU = Q4(), _iqL = Q4(), _iqH = Q4();
// analytic two-bone IK (as heroes.js armIK): upper → lower → hand; the wrist to T (world), the hand to the world rotation
// Qh, the elbow bent toward pole (world; made square to the shoulder → target line); w: weight (slerp of the locals);
// the wrist stops at reach × the arm's length. Shared with gun.js (as are ease / easeOut / basisQ / turnAbout below).
export function solveArm(U, Lo, Hd, T, Qh, pole, w, reach) {
  Hd.updateWorldMatrix(true, false);
  _iA.setFromMatrixPosition(U.matrixWorld); _iB.setFromMatrixPosition(Lo.matrixWorld); _iC.setFromMatrixPosition(Hd.matrixWorld);
  const l1 = _iA.distanceTo(_iB), l2 = _iB.distanceTo(_iC);
  _iD.subVectors(T, _iA); const d = _iD.length(); if (!(d > 1e-6 && l1 > 1e-6 && l2 > 1e-6)) return;
  _iD.multiplyScalar(1 / d);
  const dc = Math.min((l1 + l2) * reach, Math.max(Math.abs(l1 - l2) * 1.02 + 1e-4, d));
  _iP.copy(pole).addScaledVector(_iD, -pole.dot(_iD));
  if (_iP.lengthSq() < 1e-8) { _iP.subVectors(_iB, _iA).addScaledVector(_iD, -_i1.subVectors(_iB, _iA).dot(_iD)); if (_iP.lengthSq() < 1e-8) _iP.set(0, -1, 0).addScaledVector(_iD, _iD.y); }
  _iP.normalize();
  const ca = Math.min(1, Math.max(-1, (l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc))), sa = Math.sqrt(1 - ca * ca);
  _iE.copy(_iA).addScaledVector(_iD, ca * l1).addScaledVector(_iP, sa * l1); // the new elbow
  _iW.copy(_iA).addScaledVector(_iD, dc);                                  // the new wrist
  _iq1.setFromUnitVectors(_i1.subVectors(_iB, _iA).normalize(), _i2.subVectors(_iE, _iA).normalize()); // swing the upper arm
  _iC.sub(_iA).applyQuaternion(_iq1).add(_iA);                                                          // the wrist after it
  _iq2.setFromUnitVectors(_i1.subVectors(_iC, _iE).normalize(), _i2.subVectors(_iW, _iE).normalize());  // swing the forearm
  // world swings → local rotations: a bone's new world = swing · old world, and so is its parent's below the swung bone
  U.parent.matrixWorld.decompose(_iS, _iqp, _i1); U.matrixWorld.decompose(_iS, _iqu, _i1); Lo.matrixWorld.decompose(_iS, _iql, _i1);
  const Pl = Lo.parent === U ? _iqu : (Lo.parent.matrixWorld.decompose(_iS, _iqx, _i1), _iqx);
  const Ph = Hd.parent === Lo ? _iql : (Hd.parent.matrixWorld.decompose(_iS, _iqy, _i1), _iqy);
  _iqU.copy(_iqp).invert().multiply(_iq1).multiply(_iqu);
  _iqL.copy(_iq1).multiply(Pl).invert().multiply(_iq2).multiply(_iq1).multiply(_iql);
  _iqH.copy(_iq2).multiply(_iq1).multiply(Ph).invert().multiply(Qh);
  if (w >= 1) { U.quaternion.copy(_iqU); Lo.quaternion.copy(_iqL); Hd.quaternion.copy(_iqH); }
  else { U.quaternion.slerp(_iqU, w); Lo.quaternion.slerp(_iqL, w); Hd.quaternion.slerp(_iqH, w); }
}
export const ease = u => u * u * (3 - 2 * u), easeOut = u => 1 - (1 - u) * (1 - u);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
export const basisQ = (X, Y, out) => { // a rotation whose +X is X and +Y is Y (made square to X)
  const x = X.clone().normalize(), y = Y.clone().addScaledVector(x, -Y.dot(x)).normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
};
const _up = new THREE.Vector3(0, 1, 0), _dT = V3(), _dN = V3(), _dV = V3(), _dP = V3(), _dW = V3(), _dO = V3();
const _tF = V3(), _tV = V3(), _tO = V3(), _tA = V3(), _tq = Q4(), _tR = Q4(), _pD = V3(), _pX = V3(), _pA = V3();
const _dq = Q4(), _dqA = Q4(), _dqB = Q4(), _dqH = Q4(), _dqR = Q4(), _dqT = Q4(), _dM = new THREE.Matrix4();
const _rD = V3(), _rL = V3(), _rS = V3(), _rE = V3(), _rW = V3(), _rF = V3(), _rH = V3(), _rU = V3(), _rB = V3(), _rUa = V3(), _rq = Q4();
const _rq2 = Q4(), _rY = V3(), _rZ = V3(), _rT = V3();
// turn bones ([bone, share], …) about world up so the reference bone's facing (fwdL, its local) is `target` rad left of
// the level direction D, by w
export function turnAbout(list, ref, fwdL, D, target, w) {
  ref.updateWorldMatrix(true, false); ref.matrixWorld.decompose(_tV, _tq, _tO);
  _tF.copy(fwdL).applyQuaternion(_tq); _tF.y = 0; if (_tF.lengthSq() < 1e-6) return; _tF.normalize();
  const phi = Math.atan2(D.z * _tF.x - D.x * _tF.z, D.x * _tF.x + D.z * _tF.z), d = wrap(target - phi) * w;
  for (const [b, k] of list) {
    b.parent.updateWorldMatrix(true, false); b.parent.matrixWorld.decompose(_tV, _tq, _tO);
    _tA.copy(_up).applyQuaternion(_tq.invert()); b.quaternion.premultiply(_tR.setFromAxisAngle(_tA, d * k));
  }
}

class BowDraw {
  static from(rig, ch) {
    const B = ch.bones || {}, need = ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'index_01_r'];
    if (!rig.nock || !rig.arrow || need.some(k => !B[k]) || !(B.middle_01_r || B.ring_01_r) || !(B.pinky_01_r || B.ring_01_r)) return null;
    return new BowDraw(rig, ch, B);
  }
  constructor(rig, ch, B) {
    this.rig = rig; this.ch = ch;
    this.L1 = [B.upperarm_l, B.lowerarm_l, B.hand_l]; this.R1 = [B.upperarm_r, B.lowerarm_r, B.hand_r];
    this.spine = [[B.spine_01, 0.25], [B.spine_02, 0.35], [B.spine_03, 0.4]]; this.chest = B.spine_03;
    this.neck = [[B.neck_01, 0.5], [B.Head, 0.5]]; this.head = B.Head;
    // the champion's facing in the chest's and the head's frames (rest pose), the string hand's grip-like frame (+X
    // wrist → middle knuckle, +Y thumb side) in hand_r's frame
    ch.root.updateMatrixWorld(true);
    const wq = o => o.getWorldQuaternion(new THREE.Quaternion()), at = o => o.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(wq(ch.root));
    this.chestF = fwd.clone().applyQuaternion(wq(this.chest).invert()); this.headF = fwd.clone().applyQuaternion(wq(this.head).invert());
    const H = at(B.hand_r), X = at(B.middle_01_r || B.ring_01_r).sub(H), Y = at(B.index_01_r).sub(at(B.pinky_01_r || B.ring_01_r));
    this.frameR = wq(B.hand_r).invert().multiply(basisQ(X, Y, new THREE.Quaternion()));
    // aim-frame constants: the bow's rotation (upright, canted, string toward the archer), the string hand's two holds
    const c = DRAW.cant * DEG, side = rig.side;
    this.qBow = basisQ(new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), c).cross(new THREE.Vector3(0, 0, -side)), new THREE.Vector3(-Math.sin(c), Math.cos(c), 0), new THREE.Quaternion());
    const hq = ([k, t]) => basisQ(new THREE.Vector3(...k), new THREE.Vector3(...t), new THREE.Quaternion());
    this.qDraw = hq(DRAW.hand.draw); this.qQuiver = hq(DRAW.hand.quiver);
    this.poles = Object.fromEntries(Object.entries(DRAW.poles).map(([k, v]) => [k, new THREE.Vector3(...v).normalize()]));
    // state: mode off | aim (a shot is coming: to the anchor, loose on the clip's release) | cycle (after the loose:
    // ph 0 follow-through, 1 to the quiver, 2 to the string, 3 drawing, 4 holding) | down (letting the string down)
    this.mode = 'off'; this.ph = -1; this.t = 0; this.w = 0; this.inRate = 1 / DRAW.inT; this.act = null;
    this.hooked = false; this.armed = false; this.loosed = false; this.cw = 0;
    this.L = DRAW.len; this.fresh = true;
    // the string hand's target: point H (aim frame, from the anchor), hold hq (aim frame), elbow pole — each eased
    // from where it was (H0 / hq0 / pole0) toward the segment's target over segDur
    this.H = new THREE.Vector3(); this.H0 = new THREE.Vector3(); this.hq = this.qDraw.clone(); this.hq0 = this.qDraw.clone();
    this.pole = this.poles.draw.clone(); this.pole0 = this.poles.draw.clone(); this.brace = new THREE.Vector3();
    this.segTo = 'anchor'; this.segT = 1; this.segDur = 1; this.segEase = ease; this.snap = false;
    // the rest hold (REST): hand_l's frame → (fingers, the bow's up); none without a finger joint to measure from
    const fj = B.middle_01_l || B.ring_01_l;
    if (fj) {
      const iq = wq(B.hand_l).invert();
      const hf = at(fj).sub(at(B.hand_l)).applyQuaternion(iq), bu = new THREE.Vector3(0, 1, 0).applyQuaternion(wq(rig.root)).applyQuaternion(iq);
      this.qRest0 = basisQ(hf, bu, new THREE.Quaternion()).invert(); this.hf = hf.normalize(); // (hf: rest() measures the bow's up against it each frame)
    } else this.qRest0 = null;
    this.rw = 0;
    // the bones this layer turns are put back to the animation's values before the next mixer update (heroes.js)
    ch.layerSaved = ch.layerSaved || [];
    for (const b of [...this.L1, ...this.R1, ...this.spine.map(s => s[0]), ...this.neck.map(s => s[0])]) if (!ch.layerSaved.some(S => S.node === b)) ch.layerSaved.push({ node: b, q: b.quaternion.clone() });
  }
  seg(to, dur, e = ease) { this.H0.copy(this.H); this.hq0.copy(this.hq); this.pole0.copy(this.pole); this.segTo = to; this.segT = 0; this.segDur = Math.max(1e-3, dur); this.segEase = e; }
  arm() { if (!this.armed) { this.armed = true; this.ch.setHandPose('r', 'bow_draw'); } }
  // a ranged shot started: to the anchor in DRAW.aim of the time left to its release (the clip's impact)
  aim(c) {
    const left = Math.max(0.03, (c.bowRel - c.a.time) / Math.max(1e-3, Math.abs(c.a.timeScale) || 1));
    if (this.mode === 'off' && this.w <= 0) { this.snap = true; this.L = DRAW.len; this.fresh = true; } // from the clip's pose
    this.act = c; this.mode = 'aim'; this.t = 0; this.ph = -1;
    this.inRate = 1 / Math.min(DRAW.inT, left * DRAW.aim);
    this.arm();
    if (!(this.hooked && this.segTo === 'anchor' && this.segT >= this.segDur)) this.seg('anchor', left * DRAW.aim);
  }
  loose() { this.loosed = true; this.hooked = false; this.armed = false; this.mode = 'cycle'; this.t = 0; this.ph = 0; this.seg('follow', DRAW.t.follow, easeOut); }
  lower() { this.mode = 'down'; this.seg('brace', DRAW.down); }
  stop() { this.mode = 'off'; this.hooked = false; } // (act is kept: only a new shot aims again)
  step(dt, st, S) {
    const c = this.ch.cur, T = DRAW.t;
    this.loosed = false;
    this.rest(dt, st);
    if (!(dt > 0)) { this.pose(0); return; }
    const shotAct = c && !c.out && c.bowEv && c.bowEv.gate && c.bowRel != null ? c : null;
    const busy = c && !c.out && !shotAct && c.kind !== 'hit' && (c.w > 0.3 || c.t > 0.05); // another action (an ability, a dash, a clip-driven shot)
    if (st.dead || st.stunned || st.casting || st.victory || st.tempest || busy) { if (this.mode !== 'off') this.stop(); }
    else if (shotAct && shotAct !== this.act) this.aim(shotAct);
    else if (this.mode === 'aim' && !shotAct) this.lower(); // cut off before its release: let the string down, no shot
    if (this.mode === 'aim') {
      if (S.shot && shotAct === this.act) this.loose();
      else if (!this.hooked && this.segT >= this.segDur * DRAW.hookAt) this.hooked = true;
    }
    this.t += dt; this.segT += dt;
    if (this.mode === 'cycle') {
      const t = this.t, ph = t < T.follow ? 0 : t < T.quiver ? 1 : t < T.nock ? 2 : t < T.full ? 3 : t < DRAW.hold ? 4 : 5;
      if (t >= T.grab) this.arm();
      if (ph !== this.ph) {
        this.ph = ph;
        if (ph === 1) this.seg('quiver', T.quiver - T.follow);
        else if (ph === 2) this.seg('brace', T.nock - T.quiver);
        else if (ph === 3) { this.hooked = true; this.seg('anchor', T.full - T.nock); }
        else if (ph === 5) this.lower();
      }
    } else if (this.mode === 'down' && this.segT >= this.segDur) { this.hooked = false; this.mode = 'off'; }
    const want = this.mode === 'off' ? 0 : 1, rate = this.mode === 'off' ? 1 / DRAW.outT : this.inRate;
    this.w = Math.max(0, Math.min(1, this.w + Math.max(-dt * rate, Math.min(dt * rate, want - this.w))));
    if (this.mode === 'off' && this.w <= 0 && this.armed) { this.armed = false; this.ch.setHandPose('r', 'relaxed'); } // back at rest: the arrow goes (a new one comes with the next shot)
    this.pose(dt);
  }
  // turn bones about world up so the reference bone's facing (fwdL, its local) is `target` rad left of D, by w
  turn(list, ref, fwdL, D, target, w) { turnAbout(list, ref, fwdL, D, target, w); }
  // the rest hold (REST): the bow arm by two-bone IK — the elbow below the shoulder, the forearm forward, the hand bent up
  // so the bow stands upright beside the body; on whenever no other action has the arms (the draw blends from it)
  rest(dt, st) {
    if (!this.qRest0) return;
    const ch = this.ch, c = ch.cur, R = REST;
    const shot = c && !c.out && c.bowEv && c.bowEv.gate && c.bowRel != null;
    // (an action's last R.inT s: the hold comes in while it fades out, so the bow doesn't swing round in between)
    const busy = c && !c.out && !shot && c.kind !== 'hit' && (c.w > 0.3 || c.t > 0.05) && !(c.t > c.len - R.inT);
    const want = st.dead || st.stunned || st.casting || st.victory || st.tempest || busy ? 0 : 1;
    if (dt > 0) { const r = want ? 1 / R.inT : 1 / R.outT; this.rw = Math.max(0, Math.min(1, this.rw + Math.max(-dt * r, Math.min(dt * r, want - this.rw)))); }
    else this.rw = want;
    const w = ease(this.rw); if (!(w > 0)) return;
    ch.root.updateWorldMatrix(true, false);
    const D = _rD.setFromMatrixColumn(ch.root.matrixWorld, 2); D.y = 0; if (D.lengthSq() < 1e-8) D.set(0, 0, 1); D.normalize();
    _rL.crossVectors(_up, D).normalize();
    const [U, Lo, Hd] = this.L1; Hd.updateWorldMatrix(true, false);
    // the bow's up in the hand's frame now (the grip turn included: an ability's manifest grip may still be turning it
    // while the hold comes in) → qRest0, as the constructor's (fingers → +X, the bow's up → +Y)
    this.rig.root.updateWorldMatrix(true, false);
    Hd.matrixWorld.decompose(_rT, _rq, _rZ); this.rig.root.matrixWorld.decompose(_rT, _rq2, _rZ);
    _rY.set(0, 1, 0).applyQuaternion(_rq2).applyQuaternion(_rq.invert()); _rY.addScaledVector(this.hf, -_rY.dot(this.hf)).normalize(); _rZ.crossVectors(this.hf, _rY);
    this.qRest0.setFromRotationMatrix(_dM.makeBasis(this.hf, _rY, _rZ)).invert();
    _rS.setFromMatrixPosition(U.matrixWorld);
    const l1 = _rS.distanceTo(_rE.setFromMatrixPosition(Lo.matrixWorld)), l2 = _rE.distanceTo(_rW.setFromMatrixPosition(Hd.matrixWorld));
    _rUa.copy(_rL).multiplyScalar(R.upper[0]).addScaledVector(_up, R.upper[1]).addScaledVector(D, R.upper[2]).normalize(); // the upper arm
    _rE.copy(_rS).addScaledVector(_rUa, l1);                                           // the elbow
    const p = R.pitch * DEG, d = R.dev * DEG, k = R.cant * DEG;
    _rF.copy(D).multiplyScalar(Math.cos(p)).addScaledVector(_up, Math.sin(p)).addScaledVector(_rL, -R.inward).normalize(); // the forearm
    _rW.copy(_rE).addScaledVector(_rF, l2);                                            // the wrist
    _rU.copy(_up).addScaledVector(_rF, -_rF.y).normalize();
    _rH.copy(_rF).multiplyScalar(Math.cos(d)).addScaledVector(_rU, Math.sin(d));       // the fingers (bent up)
    _rB.copy(_up).multiplyScalar(Math.cos(k)).addScaledVector(_rL, Math.sin(k));       // the bow's up (leaning out)
    // the hand's world rotation: fingers → _rH, the bow's up as close to _rB as that allows (basisQ without allocation)
    _rU.copy(_rH).normalize(); _rB.addScaledVector(_rU, -_rB.dot(_rU)).normalize(); _rL.crossVectors(_rU, _rB);
    _rq.setFromRotationMatrix(_dM.makeBasis(_rU, _rB, _rL)).multiply(this.qRest0);
    solveArm(U, Lo, Hd, _rW, _rq, _rUa, w, R.reach);
  }
  pose(dt) {
    const w = this.w, ch = this.ch, rig = this.rig; if (!(w > 0)) return;
    // the aim frame: D = the champion's facing (level), X = its left
    ch.root.updateWorldMatrix(true, false);
    const D = _pD.setFromMatrixColumn(ch.root.matrixWorld, 2); D.y = 0; if (D.lengthSq() < 1e-8) D.set(0, 0, 1); D.normalize();
    _pX.crossVectors(_up, D).normalize();
    _dqA.setFromRotationMatrix(_dM.makeBasis(_pX, _up, D));
    // chest side-on (the bow shoulder toward the target), the head back on the target
    this.turn(this.spine, this.chest, this.chestF, D, -DRAW.twist * DEG, w);
    this.turn(this.neck, this.head, this.headF, D, 0, w * DRAW.headTurn);
    // the anchor (the nock at full draw) by the jaw
    this.head.updateWorldMatrix(true, false);
    const A = _pA.setFromMatrixPosition(this.head.matrixWorld).add(_dO.set(...DRAW.anchor).applyQuaternion(_dqA));
    // the bow: its rotation, and its distance from the anchor — DRAW.len, or less when the bow arm can't reach it
    const [U, Lo, Hd] = this.L1;
    Hd.updateWorldMatrix(true, false); rig.root.updateWorldMatrix(true, false);
    Hd.matrixWorld.decompose(_dV, _dqH, _dO); rig.root.matrixWorld.decompose(_dP, _dq, _dN);
    const sb = _dN.x;                                                                  // bow_root's world scale
    _dqB.copy(_dqA).multiply(this.qBow);                                               // the bow's world rotation
    _dqR.copy(_dqH).invert().multiply(_dq);                                            // bow_root in the hand's frame (rotation) …
    _dP.sub(_dV).applyQuaternion(_dqH.invert());                                       // … and place (world units)
    _dqH.copy(_dqB).multiply(_dqR.invert());                                           // the bow hand's world rotation
    _dT.copy(rig.restP).multiplyScalar(sb).applyQuaternion(_dqB);                      // grip → nock_rest (world)
    _dV.copy(A).sub(_dT).sub(_dP.applyQuaternion(_dqH));                               // the wrist at L = 0
    const l1 = _iA.setFromMatrixPosition(U.matrixWorld).distanceTo(_iB.setFromMatrixPosition(Lo.matrixWorld)), l2 = _iB.distanceTo(_iC.setFromMatrixPosition(Hd.matrixWorld));
    _dN.subVectors(_dV, _iA); const b = _dN.dot(D), R = (l1 + l2) * DRAW.reach, disc = b * b - _dN.lengthSq() + R * R;
    const Lt = Math.max(0.3, Math.min(DRAW.len, disc >= 0 ? -b + Math.sqrt(disc) : -b));
    if (this.fresh || !(dt > 0)) { this.L = Lt; this.fresh = false; } else this.L += (Lt - this.L) * Math.min(1, dt * 12);
    _dV.addScaledVector(D, this.L);
    solveArm(U, Lo, Hd, _dV, _dqH, _dO.copy(this.poles.bow).applyQuaternion(_dqA), w, DRAW.reach);
    // the string at brace, at the nocking height (aim frame, from the anchor)
    _dT.set(rig.s0.x, rig.restP.y, rig.s0.z).sub(rig.restP).multiplyScalar(sb).applyQuaternion(this.qBow);
    this.brace.set(0, 0, this.L).add(_dT);
    // the string hand: eased along its segment (from the clip's own pose when the layer starts from rest)
    const [Ur, Lr, Hr] = this.R1, N = rig.nock;
    if (this.snap) {
      this.snap = false; N.updateWorldMatrix(true, false); Hr.matrixWorld.decompose(_dV, _dq, _dO);
      _dqT.copy(_dqA).invert();
      this.H0.setFromMatrixPosition(N.matrixWorld).sub(A).applyQuaternion(_dqT);
      this.hq0.copy(_dqT).multiply(_dq).multiply(this.frameR);
      this.pole0.setFromMatrixPosition(Lr.matrixWorld).sub(_dV.setFromMatrixPosition(Ur.matrixWorld)).applyQuaternion(_dqT).normalize();
    }
    const to = this.segTo, u = this.segEase(Math.min(1, this.segT / this.segDur));
    _dT.set(0, 0, 0);
    if (to === 'follow') _dT.set(...DRAW.follow); else if (to === 'quiver') _dT.set(...DRAW.quiver); else if (to === 'brace') _dT.copy(this.brace);
    this.H.lerpVectors(this.H0, _dT, u);
    this.hq.slerpQuaternions(this.hq0, to === 'quiver' ? this.qQuiver : this.qDraw, u);
    this.pole.lerpVectors(this.pole0, to === 'quiver' ? this.poles.quiver : this.poles.draw, u);
    if (this.pole.lengthSq() < 1e-6) this.pole.copy(this.poles.draw);
    // nock_r onto the target: the wrist is placed back from it by nock_r's offset in the hand
    _dqH.copy(_dqA).multiply(this.hq).multiply(_dq.copy(this.frameR).invert());       // the string hand's world rotation
    Hr.updateWorldMatrix(true, false); Hr.matrixWorld.decompose(_dV, _dq, _dO);
    _dT.copy(this.H).applyQuaternion(_dqA).add(A).sub(_dN.copy(N.position).multiply(_dO).applyQuaternion(_dqH));
    solveArm(Ur, Lr, Hr, _dT, _dqH, _dP.copy(this.pole).normalize().applyQuaternion(_dqA), w, DRAW.reach);
  }
  // clip-driven draw: lay the string hook onto the string's line (bow-space x of the string, the nocking height), the
  // clip's own draw kept; blended in / out over DRAW.fix s
  fix(dt, on) {
    const step = dt > 0 ? dt / DRAW.fix : 1;
    this.cw = Math.max(0, Math.min(1, this.cw + (on ? step : -step)));
    if (!(this.cw > 0)) return;
    const rig = this.rig, N = rig.nock, [U, Lo, Hd] = this.R1;
    rig.root.updateWorldMatrix(true, false); N.updateWorldMatrix(true, false);
    _dM.copy(rig.root.matrixWorld).invert();
    _dV.setFromMatrixPosition(N.matrixWorld);
    _dT.copy(_dV).applyMatrix4(_dM); _dT.x = rig.s0.x; _dT.y = rig.restP.y; _dT.applyMatrix4(rig.root.matrixWorld); // the hook on the string's line
    Hd.matrixWorld.decompose(_dP, _dqH, _dO);
    _dT.sub(_dV).add(_dP);                                                             // the wrist moved by as much
    _dN.setFromMatrixPosition(Lo.matrixWorld).sub(_dW.setFromMatrixPosition(U.matrixWorld)); // the clip's own elbow
    solveArm(U, Lo, Hd, _dT, _dqH, _dN, this.cw, 1);
  }
}
