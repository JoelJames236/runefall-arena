// Procedural correction layer over the AI-generated clips (docs/remodel/05 §5): fixes what the Tripo motions get wrong
// systematically, without new clips. Built like bow.js BowDraw / gun.js GunAim (it shares their IK helpers) and run by
// heroes.js on assembled champions whose stance set (manifest `sets`) it knows; every other champion is untouched.
//
//   aim      a clip with a `release` / `strike` marker in an aiming stance (AIM.sets: staff, wand, mace) turns the item
//            in the right hand so its axis (staff: grip +Y; wand / mace: grip → tip) points at the target at the marker:
//            in over AIM.pre clip-s before it, held AIM.hold after, out over AIM.out. The chest turns about world up by a
//            share of the yaw error (what an upper clip over running legs lost with the hips' turn), then the wrist turns
//            (≤ AIM.wrist), then the arm about the shoulder (≤ AIM.shoulder) — each on what is left; after the hold the
//            turns of its last frame ride on the clip's follow-through as they fade (no catch-up). `"aim": "relic"`: the
//            left-hand item's face (+Z) instead (the Elemental's relic). Manifest `aim` per clip: true / false / 'relic'.
//   upright  staff stances: the staff leans at most AIM.upright.max ° from upright in the idle and the run (necromancer
//            grip fits lean it 40–50°); the staff's foot stays above the floor.
//   carry    running without run arms of its own: the item is carried in a fixed frame of the chest (the fist and the
//            item's axes; the right arm by two-bone IK): staves (AIM.carry, no `<set>_run_up`) upright beside the right
//            hip, two-handers (TWOHAND.carry) across the chest, head over the right shoulder, both fists on the haft.
//            Blended in as the champion starts moving, out with the action / cast that takes the arms; never deeper into
//            the body than the clip had the item.
//   twoHand  two-handers (the th stance's clips with manifest ikL > 0, a melee `grip2` on grip_r): when the left hand
//            can't reach grip2 the weapon itself moves — the left fist slides up the haft (≤ TWOHAND.slide), the weapon
//            turns about its head (≤ TWOHAND.turn: the head's path is kept) and shifts toward the left shoulder
//            (≤ TWOHAND.shift); the right arm follows by two-bone IK, heroes.js armIK then closes the left hand on grip2.
//            Never deeper into the body than the clip had it (the weapon's own points against capsules of the body).
//            Manifest `twoHand: false` opts a clip out.
//   look     the head (and a little of the chest) turns toward the target (ch.aimAt, a world point, else the facing):
//            yaw ≤ LOOK.yaw, pitch ≤ LOOK.pitch (only with aimAt), off in deaths, crowd control, full-body actions, hits,
//            dashes, victory / defeat, and under the hunters' own draw / aim.
//   strain   during a cast (st.castProgress 0 → 1) the shoulders rise ≤ STRAIN.shoulder ° and the hands tremble, growing
//            with the progress; released over STRAIN.out s when the cast ends.
// Run order (heroes.js): handLayer: wrist lock → grip turn → twoHand (moves the right arm and grip2) → armIK → shield →
// fingers; update(): … hunch, knee → strain → aim / upright / carry → look → bow / gun. No allocation per frame.
import * as THREE from 'three';
import { clipMeta } from './attack-anims.js';
import { solveArm, ease } from './bow.js';

export const AIMFIX = { on: true, aim: true, twoHand: true, carry: true, look: true, strain: true }; // switches (QA: before / after)

// aim: sets: stances whose marked clips aim the right-hand item by default (axis 'y' = grip +Y from the grip, 'tip' =
// grip → tip from the tip); target: root frame (m), the enemy's chest 8 m ahead when the champion has no aimAt; pre /
// hold / out: clip s; yaw: the chest's share of the yaw error and its most (°); wrist / shoulder: most ° each;
// rate: the layer weight's fastest change per s (a safety net; the window and the action's blend drive it), blendK: the
// correction comes in blendK × as fast as the action blends in (on by its release at 0.07 s); upright: staff lean limit
// (°) in the idle / carry and the turns it may use, floor: m the staff's foot keeps above the floor; carry: the staff
// run carry, as TWOHAND.carry (keep: share of the clip's own fist travel kept, its arm swing); carryBy: per champion
export const AIM = {
  sets: { st: 'y', wd: 'tip', mc: 'tip' },
  target: [0, 1.25, 8],
  pre: 0.22, hold: 0.06, out: 0.25,
  yaw: { share: 0.7, max: 40 },
  wrist: 40, shoulder: 60,
  rate: 20, blendK: 2,
  upright: { max: 14, wrist: 35, shoulder: 30, floor: 0.04 },
  carry: { fist: [-0.18, -0.34, 0.12], haft: [-0.12, 0.97, 0.16], edge: [0, 0.1, 1], pole: [-0.3, -0.5, -0.8], keep: 0.2, rate: 5 },
  carryBy: { 'druid:restoration': { fist: [-0.34, -0.3, 0.16], haft: [-0.3, 0.92, 0.22] } }, // per champion (a bull-folk's head and horns are wide; fist x -0.34: at -0.28 the backpedal's staff sat inside the leg capsules and popped flat for 2 frames every stride, grip verify 2026-11-29)
};
// twoHand: slide: m the left fist may slide up the haft (≥ gap m between the fists); pivot: the weapon turns about
// this share of the way from the right fist to its head (1: the head keeps its path); turn: most °; shift: most m the
// weapon moves toward the left shoulder; reach: share of the left arm's length the plan keeps the wrist inside (armIK
// stops at 0.98); tol: m the weapon may go deeper into the body than the clip had it; haftR: the haft's radius (m);
// body: capsule radii (m) of torso / chest / head / thigh / calf for that check — measured on the champion's mesh (60th
// percentile of its vertices' distance to the bone segment, p4-audition-w.js), default: on a 1.95 m champion, scaled;
// carry: the run carry in the chest frame (x left, y up, z forward; m on a 1.95 m champion): left = the left fist (grip2)
// from upperarm_l (the right fist follows up the haft; staves: fist = the right fist from upperarm_r); haft = grip +Y
// toward the head, edge = grip +X; pole: the right elbow's bend; keep: share of the clip's own fist travel; rate: s⁻¹
export const TWOHAND = {
  slide: 0.16, gap: 0.12, pivot: 1, turn: 32, shift: 0.16, reach: 0.95, tol: 0.01, haftR: 0.025,
  body: {
    default: { torso: 0.19, chest: 0.16, head: 0.13, thigh: 0.14, calf: 0.11 },
    'warrior:arms': { torso: 0.218, chest: 0.177, head: 0.152, thigh: 0.164, calf: 0.15 },
    'berserker:executioner': { torso: 0.208, chest: 0.126, head: 0.14, thigh: 0.152, calf: 0.096 },
    'paladin:crusader': { torso: 0.166, chest: 0.176, head: 0.115, thigh: 0.128, calf: 0.099 },
  },
  carry: { left: [-0.06, -0.32, 0.28], haft: [-0.62, 0.72, -0.3], edge: [-0.25, 0.25, 0.95], pole: [-0.5, -0.8, -0.3], keep: 0, rate: 5 },
};
// look: most ° of yaw / pitch the head turns; share: of the turn by [chest (spine_03), neck, head]; dead: ° of yaw the
// clip keeps (its own small head motion); rate: weight per s
export const LOOK = { yaw: 70, pitch: 30, share: [0.2, 0.35, 0.45], dead: 3, rate: 4 };
// strain: shoulder: ° each clavicle lifts at full strain; tremble: ° of the hands' tremor; hz: its two frequencies;
// out: s the strain takes to let go when the cast ends
export const STRAIN = { shoulder: 3, tremble: 1.2, hz: [9.3, 14.1], out: 0.12 };

const DEG = Math.PI / 180, UP = new THREE.Vector3(0, 1, 0), NO_ST = {};
const V3 = () => new THREE.Vector3(), Q4 = () => new THREE.Quaternion();
const _a = V3(), _b = V3(), _c = V3(), _d = V3(), _e = V3(), _f = V3(), _g = V3(), _k = V3(), _o = V3(), _p = V3(), _s = V3(), _t = V3(), _x = V3(), _y = V3(), _z = V3();
const _q = Q4(), _q2 = Q4(), _q3 = Q4(), _qa = Q4(), _qh = Q4(), _qr = Q4(), _M = new THREE.Matrix4();
const _sv = V3(), _sq = Q4(), _ss = V3(), _rn = V3(), _rq = Q4(), _rq2 = Q4(), _bF = V3(), _bQ = Q4(), _h1 = V3(), _h2 = V3();
const SCALES = [1, 0.6, 0.3, 0], CAPS = new Float32Array(7 * 7); let capsOwner = null;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// turn bone b about a world axis (through its own origin) by angle rad
function rotWorld(b, axis, ang) {
  b.parent.updateWorldMatrix(true, false); b.parent.matrixWorld.decompose(_sv, _rq, _ss);
  _rn.copy(axis).applyQuaternion(_rq.invert()).normalize(); b.quaternion.premultiply(_rq2.setFromAxisAngle(_rn, ang));
}
// turn bones (a parent → child chain) about world up by their angles, from the chain's world matrices as they were before
// the turns (the caller has them up to date): a turn about up leaves up where it is, so each bone's axis needs no update
function turnUp(b0, a0, b1, a1, b2, a2) {
  for (let i = 0; i < 3; i++) {
    const b = i === 0 ? b0 : i === 1 ? b1 : b2, a = i === 0 ? a0 : i === 1 ? a1 : a2; if (!b || !(Math.abs(a) > 1e-6)) continue;
    b.parent.matrixWorld.decompose(_sv, _rq, _ss); _rn.copy(UP).applyQuaternion(_rq.invert()).normalize(); b.quaternion.premultiply(_rq2.setFromAxisAngle(_rn, a));
  }
}
// the smallest turn (≤ max rad) of bone b that brings world direction a toward d; returns the angle turned
function swing(b, a, d, max) {
  const c = clamp(a.dot(d), -1, 1), ang = Math.acos(c); if (!(ang > 1e-4) || !(max > 0)) return 0;
  _k.crossVectors(a, d); if (_k.lengthSq() < 1e-10) return 0; _k.normalize();
  const t = Math.min(ang, max); rotWorld(b, _k, t); return t;
}
// yaw of direction v about world up, from direction r (rad, + = left); 0 when either is near vertical
function yawFrom(r, v) { const h1 = Math.hypot(r.x, r.z), h2 = Math.hypot(v.x, v.z); if (h1 < 1e-3 || h2 < 1e-3) return 0; return Math.atan2(r.z * v.x - r.x * v.z, r.x * v.x + r.z * v.z); }
const envelope = (t, mk) => { // the aim window's weight at clip time t around marker mk
  const A = AIM; if (t < mk) return t <= mk - A.pre ? 0 : ease(clamp((t - (mk - A.pre)) / A.pre, 0, 1));
  if (t <= mk + A.hold) return 1; return 1 - ease(clamp((t - mk - A.hold) / A.out, 0, 1));
};
const MOVING = /(^cm_(run|sprint|walk|strafe)|_run|_sprint|Jog_|Sprint_|Walk_|Run_)/;

export class AimFix {
  // ch: an assembled champion (heroes.js, after setupIK / GunAim); null when nothing here applies to it
  static from(ch) {
    const B = ch.bones || {}, need = ['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'upperarm_l', 'lowerarm_l', 'hand_l'];
    if (!ch.assembled || !ch.set || need.some(k => !B[k])) return null;
    return new AimFix(ch, B);
  }
  constructor(ch, B) {
    this.ch = ch; this.B = B; this.set = ch.set;
    this.R = [B.upperarm_r, B.lowerarm_r, B.hand_r]; this.L = [B.upperarm_l, B.lowerarm_l, B.hand_l];
    this.spine = [[B.spine_01, 0.25], [B.spine_02, 0.35], [B.spine_03, 0.4]]; this.chest = B.spine_03; this.head = B.Head;
    const N = ch.nodesLc || {};
    this.gr = N.grip_r || null; this.gl = N.grip_l || null;
    // the items: right-hand weapon (its tip marker, in grip_r's frame), left-hand item (its marker), a two-hander's grip2
    const W = Object.values(ch.weapons || {});
    const wr = W.find(w => w.userData.socket === 'grip_r'), wl = W.find(w => w.userData.socket === 'grip_l');
    this.tipL = wr && wr.userData.markers?.tip && wr.userData.markers.tip.parent === this.gr ? wr.userData.markers.tip.position.clone() : null;
    this.relic = wl && wl.userData.tip && wl.userData.tip !== wl ? wl.userData.tip : null;
    const bk = ch.cls + ':' + ch.spec, BD = TWOHAND.body; this.caps = BD[bk] || null; this.capK = BD[bk] ? 1 : ch.heightM() / 1.95; if (!this.caps) this.caps = BD.default;
    this.axisMode = AIM.sets[this.set] || null; // 'y' | 'tip' | null (no aim by default)
    // a melee two-hander: the IK's grip2 on grip_r, not a gun (gun.js aims its own), not a staff (its clips say ikL 0)
    const K = ch.ik;
    this.th = !!(K && K.target && this.gr && K.target.parent === this.gr && !ch.gun && !ch.bow && this.set === 'th');
    this.g2Base = this.th ? K.target.position.clone() : null;
    this.lDirect = B.clavicle_l.parent === B.spine_03 && B.upperarm_l.parent === B.clavicle_l && B.lowerarm_l.parent === B.upperarm_l && B.hand_l.parent === B.lowerarm_l; // (the left arm hangs straight off the chest)
    // rest frames: the champion's facing in the head's frame; the item's extent along grip +Y (socket units)
    ch.root.updateMatrixWorld(true);
    // (the bind pose: the model faces +Z with its head and chest square — the rest idle may turn them 15–60°)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(ch.root.getWorldQuaternion(new THREE.Quaternion()));
    this.headF = bindLocal(ch, this.head, fwd); this.chestF = bindLocal(ch, this.chest, fwd);
    this.range = this.gr && (this.axisMode === 'y' || this.th) ? itemRange(ch, this.gr) : null;
    this.hasRunUp = !!(ch.X && ch.X(this.set + '_run_up'));
    this.staffCarry = { ...AIM.carry, ...(AIM.carryBy[ch.cls + ':' + ch.spec] || {}) };
    // state
    this.w = 0; this.uw = 0; this.cw = 0; this.tcw = 0; this.tw = 0; this.lw = 0; this.sw = 0; this.slid = 0;
    this.err = null; this.short = 0; this.turned = 0; this.shifted = 0; // QA
    this.saved = [Q4(), Q4(), Q4(), Q4(), Q4(), Q4()];
    this.ph = [Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28];
    // every bone this layer turns is put back to the animation's value before the next mixer update (heroes.js)
    ch.layerSaved = ch.layerSaved || [];
    for (const b of [...this.R, ...this.L, ...this.spine.map(s => s[0]), B.neck_01, B.Head, B.clavicle_l, B.clavicle_r]) if (!ch.layerSaved.some(S => S.node === b)) ch.layerSaved.push({ node: b, q: b.quaternion.clone() });
  }

  // ---------------------------------------------------------------------------------------------- the sources
  // the aim mode a clip asks for: manifest `aim` (true → the stance's axis, 'relic', false), else the stance's default
  // for a clip of its own set with a release / strike marker in the right hand
  modeOf(id) {
    if (!id) return null;
    const m = clipMeta(id.split('|')[0]); if (!m) return null;
    const mk = m.markers.release ?? m.markers.strike; if (mk == null) return null;
    if (m.aim === false) return null;
    if (m.aim === 'relic') return this.relic && this.gl ? 'relic' : null;
    if (m.aim === true) return this.axisMode || 'y';
    const s = id.replace(/^(raw|cut)~/, ''), set = s.slice(0, s.indexOf('_'));
    return set === this.set && m.hand !== 'l' ? this.axisMode : null;
  }
  // the moving share of the locomotion layer (0 standing … 1 running)
  moving() {
    const ch = this.ch; let m = 0, s = 0;
    for (const e of ch.lw.values()) { s += e.w; if (e.name !== ch.idle && MOVING.test(e.name)) m += e.w; }
    return s > 0 ? m / s : 0;
  }
  // the playing action's weight (its blend), or 0
  actW() { const c = this.ch.cur; return c && !c.out ? c.w : 0; }

  // ---------------------------------------------------------------------------------------------- two-handers (handLayer)
  // before heroes.js armIK: the run carry, then the weapon moved so grip2 comes within the left arm's reach
  hand(dt) {
    if (!this.th) return;
    if (!(dt > 0)) this.capT = NaN; // (a still pose: the body may have moved without time passing)
    const ch = this.ch, K = ch.ik, on = AIMFIX.on && AIMFIX.twoHand;
    // the carry while running: the right arm puts the weapon across the chest, the IK wants the left hand on it
    const cwT = on && AIMFIX.carry && !(ch.deadT > 0) ? this.moving() * (1 - this.actW()) * (1 - (ch.castW || 0)) : 0;
    this.tcw = dt > 0 ? Math.min(cwT, this.tcw + dt * TWOHAND.carry.rate) : cwT; // (in at the rate; out with the action's blend)
    if (this.tcw > 1e-3) { this.carry(TWOHAND.carry, ease(this.tcw)); K.want = Math.max(K.want, this.tcw); }
    const c = ch.cur, off = c && !c.out && c.w > 0.5 && clipMeta((c.id || c.name || '').split('|')[0])?.twoHand === false;
    const w = on && !off ? K.w : 0;
    this.tw = w;
    if (!(w > 1e-3)) { this.slide(0); this.short = 0; this.turned = 0; this.shifted = 0; return; }
    this.reachTH(w);
  }
  slide(s) { if (this.slid === s) return; this.slid = s; this.ch.placeGrip2(s); } // (grip2 with a reversed grip: heroes.js placeGrip2)
  // the run carry: the right fist and the item's frame in the chest's frame (C: TWOHAND.carry / AIM.carry), the right
  // arm by IK, by w
  carry(C, w) {
    const ch = this.ch, [U, Lo, Hd] = this.R, gr = this.gr, k = ch.heightM() / 1.95;
    this.chest.updateWorldMatrix(true, false); this.chest.matrixWorld.decompose(_o, _q, _s);
    // the chest frame: z = its facing (level), x = its left, y = up
    _z.copy(this.chestF).applyQuaternion(_q); _z.y = 0; if (_z.lengthSq() < 1e-6) _z.set(0, 0, 1); _z.normalize(); _x.crossVectors(UP, _z).normalize();
    const fr = (v, out) => out.set(0, 0, 0).addScaledVector(_x, v[0]).addScaledVector(UP, v[1]).addScaledVector(_z, v[2]);
    fr(C.haft, _y).normalize(); fr(C.edge, _b); _b.addScaledVector(_y, -_b.dot(_y)).normalize(); _c.crossVectors(_b, _y);
    _qa.setFromRotationMatrix(_M.makeBasis(_b, _y, _c));                                   // grip_r's world rotation
    if (C.left && this.th) { // a two-hander: the left fist's place (grip2) from upperarm_l, the right fist up the haft from it
      const Ul = this.L[0]; Ul.updateWorldMatrix(true, false); _f.setFromMatrixPosition(Ul.matrixWorld).add(fr(C.left, _a).multiplyScalar(k));
      gr.updateWorldMatrix(false, false); _s.setFromMatrixScale(gr.matrixWorld); _a.copy(this.g2Base).multiply(_s).applyQuaternion(_qa); _f.sub(_a);
    } else { U.updateWorldMatrix(true, false); _f.setFromMatrixPosition(U.matrixWorld).add(fr(C.fist, _a).multiplyScalar(k)); } // the fist (grip_r origin)
    fr(C.pole, _k);                                                                         // the carry's elbow bend
    // the weapon's frame goes from the clip's toward the carry's (position lerp, rotation slerp) — as far as it can
    // without going deeper into the body than the clip has it (a blend from an attack's end can sweep the haft through
    // the legs); the right arm follows by IK at full weight, its elbow between the clip's and the carry's bend
    gr.updateWorldMatrix(true, false); gr.matrixWorld.decompose(_g, _q2, _s); const unit = _s.y || 1;
    if (this.range) { const foot = _f.y + Math.min(_y.y * this.range.yLo, _y.y * this.range.yHi) * unit - ch.root.position.y; if (foot < AIM.upright.floor) _f.y += AIM.upright.floor - foot; } // (the lower end above the floor)
    this.capsules(); const p0 = this.depth(_g, _q2, unit);
    Lo.updateWorldMatrix(true, false); _p.setFromMatrixPosition(Lo.matrixWorld).sub(_d.setFromMatrixPosition(U.matrixWorld)); // the clip's elbow
    for (const s of SCALES) {
      const t = w * s; if (!(t > 1e-3)) return;
      _e.lerpVectors(_g, _f, t * (1 - (C.keep || 0))); _q3.slerpQuaternions(_q2, _qa, t);
      if (this.depth(_e, _q3, unit) > p0 + TWOHAND.tol) continue;
      _bF.copy(_e); _bQ.copy(_q3); _p.normalize().lerp(_k, t);
      this.placeRight(_bF, _bQ, _p, 1);
      return;
    }
  }
  // put grip_r at world point F with world rotation Q by the right arm's IK (pole: the elbow's bend, world; null = the clip's)
  placeRight(F, Q, pole, w) {
    const [U, Lo, Hd] = this.R, gr = this.gr;
    Hd.updateWorldMatrix(true, false); _s.setFromMatrixScale(Hd.matrixWorld);
    _qh.copy(Q).multiply(_q3.copy(gr.quaternion).invert());                                // the hand's world rotation
    _t.copy(gr.position).multiply(_s).applyQuaternion(_qh); _e.copy(F).sub(_t);            // the wrist
    if (!pole) { _p.setFromMatrixPosition(Lo.matrixWorld).sub(_d.setFromMatrixPosition(U.matrixWorld)); pole = _p; }
    solveArm(U, Lo, Hd, _e, _qh, pole, w, 0.99);
  }
  // the weapon moved (slide, turn about the head, shift) until grip2 is in the left arm's reach; never deeper in the body
  reachTH(w) {
    const ch = this.ch, K = ch.ik, gr = this.gr, [Ul, Ll, Hl] = this.L, T = TWOHAND;
    this.slide(0);
    gr.updateWorldMatrix(true, false); gr.matrixWorld.decompose(_f, _q, _s);               // the weapon now: F, Q
    const unit = _s.y || 1;
    _y.set(0, 1, 0).applyQuaternion(_q);                                                    // the haft (toward the head)
    K.target.updateWorldMatrix(false, false); K.target.matrixWorld.decompose(_g, _q2, _s);  // grip2 now (grip_r is fresh)
    _qr.copy(_q2).multiply(K.relInv); _t.copy(K.off).applyQuaternion(_qr); _e.copy(_g).sub(_t); // the left wrist on grip2
    if (this.lDirect) { this.B.clavicle_l.updateWorldMatrix(false, false); Ul.updateWorldMatrix(false, false); Ll.updateWorldMatrix(false, false); Hl.updateWorldMatrix(false, false); } else Hl.updateWorldMatrix(true, false); // (the spine is fresh)
    _a.setFromMatrixPosition(Ul.matrixWorld); _b.setFromMatrixPosition(Ll.matrixWorld); _c.setFromMatrixPosition(Hl.matrixWorld);
    const R = (_a.distanceTo(_b) + _b.distanceTo(_c)) * T.reach;                           // the left arm's reach from its shoulder _a
    let short = _e.distanceTo(_a) - R;
    if (short <= 0) { this.short = 0; this.turned = 0; this.shifted = 0; return; }
    // 1. slide up the haft (toward the right fist) as far as it helps, ≤ slide, keeping gap between the fists
    const g2y = this.g2Base.y * unit, room = Math.max(0, -g2y - T.gap);                    // m from grip2 to the closest the fists may be
    const sMax = Math.min(T.slide, room);
    let s = clamp(-_d.subVectors(_e, _a).dot(_y), 0, sMax);                                 // the closest point of the line to the shoulder
    // (only as far as needed: the smallest s that reaches)
    { const p = _d.subVectors(_e, _a), b = p.dot(_y), cc = p.lengthSq() - R * R, disc = b * b - cc; if (disc >= 0) { const s0 = -b - Math.sqrt(disc); if (s0 >= 0 && s0 < s) s = s0; } }
    _e.addScaledVector(_y, s);
    short = _e.distanceTo(_a) - R;
    // 2. turn the weapon about its pivot toward the shoulder (≤ turn): the wrist point on its circle about the pivot
    _o.copy(_f).addScaledVector(_y, this.pivotLen(unit) * T.pivot);                        // the pivot
    let th = 0;
    if (short > 0) {
      _d.subVectors(_e, _o); _p.subVectors(_a, _o);
      const rho = _d.length(), bb = _p.length();
      _k.crossVectors(_d, _p);
      if (rho > 1e-4 && bb > 1e-4 && _k.lengthSq() > 1e-10) {
        _k.normalize();
        const phi0 = Math.acos(clamp(_d.dot(_p) / (rho * bb), -1, 1)), cs = (rho * rho + bb * bb - R * R) / (2 * rho * bb);
        th = Math.max(0, Math.min(cs >= 1 ? phi0 : phi0 - Math.acos(clamp(cs, -1, 1)), T.turn * DEG));
      }
    }
    // 3. shift the whole weapon toward the shoulder (≤ shift); 4. two plans (turn + shift, shift alone), each scaled back
    // until the weapon is no deeper in the body than the clip had it; the one that leaves the left hand closest wins
    this.capsules();
    const p0 = this.depth(_f, _q, unit);
    let bestLeft = Infinity, bestTh = 0, bestSh = 0;
    _x.copy(_e).sub(_o); // the slid wrist point, from the pivot
    for (let plan = 0; plan < 2 && bestLeft > 1e-3; plan++) { // (the shift-only plan only when turn + shift falls short)
      const pth = plan === 0 ? th : 0;
      _c.copy(_x); if (pth > 0) _c.applyAxisAngle(_k, pth); _c.add(_o);              // the wrist point after the turn
      const s1 = _c.distanceTo(_a) - R, psh = s1 > 0 ? Math.min(s1, T.shift) : 0;
      _p.subVectors(_a, _c); if (psh > 0) _p.setLength(psh); else _p.set(0, 0, 0);    // the shift
      for (const k of SCALES) {
        _qa.copy(_q); if (pth > 0) _qa.premultiply(_q3.setFromAxisAngle(_k, pth * k));
        _g.copy(_f).sub(_o); if (pth > 0) _g.applyAxisAngle(_k, pth * k); _g.add(_o).addScaledVector(_p, k); // F'
        if (k > 0 && this.depth(_g, _qa, unit) > p0 + T.tol) continue;
        _c.copy(_x); if (pth > 0) _c.applyAxisAngle(_k, pth * k); _c.add(_o).addScaledVector(_p, k);
        const left = Math.max(0, _c.distanceTo(_a) - R);
        if (left < bestLeft - 1e-3) { bestLeft = left; bestTh = pth * k; bestSh = psh * k; _bF.copy(_g); _bQ.copy(_qa); }
        break;
      }
    }
    th = bestTh; const sh = bestSh; short = bestLeft;
    this.short = Math.max(0, short); this.turned = th / DEG; this.shifted = sh;
    if (s > 0) this.slide(s);
    if (th > 0 || sh > 0) this.placeRight(_bF, _bQ, null, w);
  }
  // m from the right fist to the pivot end: the tip marker's height along +Y (socket units → m), else 0.8 m
  pivotLen(unit) { return this.tipL ? Math.max(0.2, this.tipL.y * unit) : 0.8; }
  // the body's capsules now (CAPS: a, b, radius per capsule): torso, chest, head, thighs, calves (radius + the haft's)
  capsules() {
    if (capsOwner === this && this.capT === this.ch.time) return; capsOwner = this; this.capT = this.ch.time; // (once a frame: the arms' layers don't move them)
    const B = this.B, r = this.caps, k = this.capK, m = TWOHAND.haftR;
    B.foot_l.updateWorldMatrix(true, false); B.foot_r.updateWorldMatrix(true, false); B.Head.updateWorldMatrix(true, false);
    let i = 0;
    const put = (a, b, rad) => { CAPS[i] = a.x; CAPS[i + 1] = a.y; CAPS[i + 2] = a.z; CAPS[i + 3] = b.x; CAPS[i + 4] = b.y; CAPS[i + 5] = b.z; CAPS[i + 6] = rad * k + m; i += 7; };
    const P = (o, v) => v.setFromMatrixPosition(o.matrixWorld);
    put(P(B.pelvis, _h1), P(B.spine_03, _h2), r.torso); put(_h2, P(B.neck_01, _h1), r.chest);
    P(B.Head, _h2).sub(_h1).multiplyScalar(1.75).add(_h1); put(_h1, _h2, r.head);           // neck → 0.75 × (head − neck) past the head
    put(P(B.thigh_l, _h1), P(B.calf_l, _h2), r.thigh); put(P(B.thigh_r, _h1), P(B.calf_r, _h2), r.thigh);
    put(P(B.calf_l, _h1), P(B.foot_l, _h2), r.calf); put(P(B.calf_r, _h1), P(B.foot_r, _h2), r.calf);
  }
  // deepest point of the weapon (its own points, the fist left out) inside the capsules (m) with grip_r at F, rotation Q
  depth(F, Q, unit) {
    const pts = this.range && this.range.pts; if (!pts) return 0;
    _M.makeRotationFromQuaternion(Q); const e = _M.elements;
    let best = 0;
    for (let j = 0; j < pts.length; j += 3) {
      const lx = pts[j] * unit, ly = pts[j + 1] * unit, lz = pts[j + 2] * unit;
      const px = F.x + e[0] * lx + e[4] * ly + e[8] * lz, py = F.y + e[1] * lx + e[5] * ly + e[9] * lz, pz = F.z + e[2] * lx + e[6] * ly + e[10] * lz;
      for (let i = 0; i < CAPS.length; i += 7) {
        const ax = CAPS[i], ay = CAPS[i + 1], az = CAPS[i + 2], bx = CAPS[i + 3] - ax, by = CAPS[i + 4] - ay, bz = CAPS[i + 5] - az, l = bx * bx + by * by + bz * bz;
        let t = l > 1e-12 ? ((px - ax) * bx + (py - ay) * by + (pz - az) * bz) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = px - ax - bx * t, dy = py - ay - by * t, dz = pz - az - bz * t, q = dx * dx + dy * dy + dz * dz, r = CAPS[i + 6] - best;
        if (r > 0 && q < r * r) best = CAPS[i + 6] - Math.sqrt(q); // (deeper than the best so far)
      }
    }
    return best;
  }

  // ---------------------------------------------------------------------------------------------- after the body layers
  // st: the champion's state (heroes.js update); dt 0 = a still pose (viewer / tools): no blends
  update(dt, st = NO_ST) {
    if (!(dt > 0)) this.capT = NaN;
    if (!AIMFIX.on) { this.w = this.uw = this.lw = this.sw = 0; return; }
    this.root();
    if (AIMFIX.strain) this.strain(dt, st);
    this.aimLayer(dt, st);
    if (AIMFIX.look) this.look(dt, st);
  }
  // the aim frame: D = the facing (level), the target point _T
  root() {
    const ch = this.ch; ch.root.updateWorldMatrix(true, false);
    this.D = this.D || V3(); this.T = this.T || V3();
    this.D.setFromMatrixColumn(ch.root.matrixWorld, 2); this.D.y = 0; if (this.D.lengthSq() < 1e-8) this.D.set(0, 0, 1); this.D.normalize();
    if (ch.aimAt) this.T.copy(ch.aimAt); else this.T.set(AIM.target[0], AIM.target[1], AIM.target[2]).applyMatrix4(ch.root.matrixWorld);
  }
  aimLayer(dt, st) {
    const ch = this.ch, c = ch.cur, snap = !(dt > 0);
    const dead = ch.deadT > 0 || st.stunned || st.victory || st.defeat || st.tempest;
    // the action's aim window (or the one fading out under the next action); in as the action blends in (twice as fast)
    let mode = null, ew = 0, out = false, src = null;
    if (AIMFIX.aim && !dead) for (const x of [c, ch.prevAct]) {
      if (!x || !x.a || x.kind === 'hit' || (x === c && x.out)) continue;
      const md = this.modeOf(x.id || x.name); if (!md) continue;
      const m = clipMeta((x.id || x.name).split('|')[0]), mk = m.markers.release ?? m.markers.strike, e = envelope(x.a.time, mk) * clamp(x.w * AIM.blendK, 0, 1);
      if (e > ew) { ew = e; mode = md; out = x.a.time > mk + AIM.hold; src = x; }
    }
    if (mode) { if (src !== this.src) { this.src = src; this.held = false; } this.mode = mode; this.out = out; }
    const r = AIM.rate * Math.max(dt, 0);
    this.w = snap ? ew : this.w + clamp(ew - this.w, -r, r);
    // staff stances: the carry (running, no run arms of its own) and the upright idle under the action
    const staff = this.set === 'st' && this.axisMode === 'y' && !dead && AIMFIX.carry;
    const free = staff ? (1 - this.actW()) * (1 - (ch.castW || 0)) : 0, mv = staff ? this.moving() : 0;
    const cwT = staff && !this.hasRunUp ? mv * free : 0, uwT = staff ? free : 0;
    const rc = AIM.carry.rate * Math.max(dt, 0);
    this.cw = snap ? cwT : Math.min(cwT, this.cw + rc); // (in at the rate; out with the action's / cast's blend)
    this.uw = snap ? uwT : Math.min(uwT, this.uw + rc);
    if (this.cw > 1e-3) this.carry(this.staffCarry, ease(this.cw));
    if (this.uw > 1e-3) this.upright(this.uw);
    if (this.w > 1e-3 && this.mode) this.aim(this.mode, ease(clamp(this.w, 0, 1)), this.out && this.held);
    else { this.err = null; this.held = false; }
  }
  // the item: axis (world, unit) into a, its origin into o; mode 'y' | 'tip' | 'relic'
  item(mode, a, o) {
    if (mode === 'relic') { this.gl.updateWorldMatrix(true, false); this.gl.matrixWorld.decompose(_sv, _sq, _ss); a.set(0, 0, 1).applyQuaternion(_sq); this.relic.updateWorldMatrix(true, false); o.setFromMatrixPosition(this.relic.matrixWorld); return; }
    this.gr.updateWorldMatrix(true, false); this.gr.matrixWorld.decompose(_sv, _sq, _ss);
    if (mode === 'tip' && this.tipL) { o.copy(this.tipL).applyMatrix4(this.gr.matrixWorld); a.subVectors(o, _sv).normalize(); }
    else { a.set(0, 1, 0).applyQuaternion(_sq); o.copy(_sv); }
  }
  save(list) { for (let i = 0; i < list.length; i++) this.saved[i].copy(list[i].quaternion); }
  blend(list, w) { if (w >= 1) return; for (let i = 0; i < list.length; i++) { _q.copy(list[i].quaternion); list[i].quaternion.slerpQuaternions(this.saved[i], _q, w); } }
  // the item's axis onto the target: chest yaw (share of the yaw error), wrist, shoulder; blended by w. After the hold
  // (frozen) the turns found on its last frame are kept on the clip's own follow-through as they fade (no catch-up)
  aim(mode, w, frozen) {
    const relic = mode === 'relic', arm = relic ? this.L : this.R, sp = this.spine;
    const list = this._list || (this._list = []); list.length = 0; list.push(sp[0][0], sp[1][0], sp[2][0], arm[0], arm[2]);
    this.save(list);
    const dq = this.dq || (this.dq = [Q4(), Q4(), Q4(), Q4(), Q4()]);
    if (frozen) {
      for (let i = 0; i < list.length; i++) list[i].quaternion.premultiply(dq[i]);
      this.blend(list, w); this.item(mode, _a, _o); _d.subVectors(this.T, _o).normalize(); this.err = Math.acos(clamp(_a.dot(_d), -1, 1)) / DEG;
      return;
    }
    this.item(mode, _a, _o); _d.subVectors(this.T, _o).normalize();
    // 1. the chest about world up: a share of the item's yaw error (the hips' turn an upper clip over running legs lost)
    const hz = Math.min(1, Math.hypot(_a.x, _a.z) / 0.5);
    const psi = clamp(yawFrom(_a, _d) * AIM.yaw.share * hz, -AIM.yaw.max * DEG, AIM.yaw.max * DEG);
    if (Math.abs(psi) > 1e-4) turnUp(sp[0][0], psi * sp[0][1], sp[1][0], psi * sp[1][1], sp[2][0], psi * sp[2][1]); // (item() updated the chain)
    // 2. the wrist, 3. the arm about the shoulder — each on what is left
    this.item(mode, _a, _o); _d.subVectors(this.T, _o).normalize(); swing(arm[2], _a, _d, AIM.wrist * DEG);
    this.item(mode, _a, _o); _d.subVectors(this.T, _o).normalize(); swing(arm[0], _a, _d, AIM.shoulder * DEG);
    for (let i = 0; i < list.length; i++) dq[i].copy(list[i].quaternion).multiply(_q.copy(this.saved[i]).invert()); // (local, premultiplied)
    this.held = true;
    this.blend(list, w);
    this.item(mode, _a, _o); _d.subVectors(this.T, _o).normalize(); this.err = Math.acos(clamp(_a.dot(_d), -1, 1)) / DEG;
  }
  // the staff's lean from upright limited to AIM.upright.max (its foot kept above the floor); blended by w
  upright(w) {
    const U = AIM.upright, arm = this.R, list = this._list || (this._list = []); list.length = 0; list.push(arm[0], arm[2]);
    this.item('y', _a, _o);
    const lean = Math.acos(clamp(_a.y, -1, 1)), mx = U.max * DEG; if (lean <= mx) return;
    this.save(list);
    const want = d => { const h = Math.hypot(_a.x, _a.z); if (h > 1e-3) d.set(_a.x / h, 0, _a.z / h); else d.copy(this.D); return d.multiplyScalar(Math.sin(mx)).addScaledVector(UP, Math.cos(mx)); };
    want(_d); swing(arm[2], _a, _d, U.wrist * DEG);
    this.item('y', _a, _o); if (Math.acos(clamp(_a.y, -1, 1)) > mx + 1e-3) { want(_d); swing(arm[0], _a, _d, U.shoulder * DEG); }
    // the staff's foot above the floor: back off toward the clip's pose until it is
    if (this.range) {
      const foot = () => { this.item('y', _a, _o); this.gr.matrixWorld.decompose(_sv, _sq, _ss); return _o.y + _a.y * this.range.yLo * _ss.y - this.ch.root.position.y; };
      for (let i = 0; i < 4 && foot() < U.floor; i++) for (let j = 0; j < list.length; j++) { _q.copy(list[j].quaternion); list[j].quaternion.slerpQuaternions(this.saved[j], _q, 0.5); }
    }
    this.blend(list, w);
  }

  // ---------------------------------------------------------------------------------------------- look-at
  look(dt, st) {
    const ch = this.ch, c = ch.cur, L = LOOK;
    let want = 1;
    if (ch.deadT > 0 || st.stunned || st.disoriented || st.victory || st.defeat || st.tempest || ch.move || ch.form) want = 0;
    else if (ch.cc && ch.cc.kind) want = 0;
    if (want > 0 && c && !c.out) {
      const m = clipMeta((c.id || c.name || '').split('|')[0]);
      if (c.kind === 'hit' || c.full || c.legs || (m && m.layer === 'full' && (st.speed || 0) < 0.08)) want *= 1 - clamp(c.w, 0, 1);
    }
    const hunter = Math.max(ch.bow?.draw?.w || 0, ch.gun?.w || 0); // (at once, below: the draw / aim own the head)
    const r = L.rate * Math.max(dt, 0);
    this.lw = !(dt > 0) ? want : this.lw + clamp(want - this.lw, -r, r);
    const w = ease(clamp(this.lw, 0, 1)) * (1 - hunter); if (!(w > 1e-3)) return;
    // yaw: the head's facing onto the target's direction (about world up), the part beyond the dead zone, ≤ yaw
    this.head.updateWorldMatrix(true, false); this.head.matrixWorld.decompose(_o, _q, _s);
    _f.copy(this.headF).applyQuaternion(_q);
    _d.copy(this.T).sub(_o); if (!ch.aimAt) _d.copy(this.D);
    let yaw = yawFrom(_f, _d); const dz = L.dead * DEG;
    yaw = Math.sign(yaw) * Math.max(0, Math.abs(yaw) - dz); yaw = clamp(yaw, -L.yaw * DEG, L.yaw * DEG) * w;
    const aimK = 1 - clamp(this.w, 0, 1), sh = L.share, s0 = sh[0] * aimK, tot = s0 + sh[1] + sh[2];
    if (Math.abs(yaw) > 1e-4) turnUp(this.chest, yaw * s0 / tot, this.B.neck_01, yaw * sh[1] / tot, this.head, yaw * sh[2] / tot); // (the head's chain is fresh)
    // pitch (a target point only): the head's elevation onto the target's, ≤ pitch
    if (ch.aimAt) {
      this.head.updateWorldMatrix(true, false); this.head.matrixWorld.decompose(_o, _q, _s); _f.copy(this.headF).applyQuaternion(_q);
      _d.copy(this.T).sub(_o).normalize();
      const p = clamp(Math.asin(clamp(_d.y, -1, 1)) - Math.asin(clamp(_f.y, -1, 1)), -L.pitch * DEG, L.pitch * DEG) * w;
      _k.crossVectors(UP, _d); if (_k.lengthSq() > 1e-6 && Math.abs(p) > 1e-4) { _k.normalize().negate(); rotWorld(this.B.neck_01, _k, p * 0.4); rotWorld(this.head, _k, p * 0.6); }
    }
    this.yaw = yaw / DEG;
  }

  // ---------------------------------------------------------------------------------------------- cast strain
  strain(dt, st) {
    const ch = this.ch, S = STRAIN;
    const hunter = Math.max(ch.bow?.draw?.w || 0, ch.gun?.w || 0);
    const want = st.casting && !(ch.deadT > 0) ? ease(clamp(st.castProgress || 0, 0, 1)) : 0;
    this.sw = !(dt > 0) || want >= this.sw ? want : Math.max(want, this.sw - dt / S.out);
    const s = this.sw * (1 - hunter); if (!(s > 1e-3)) return; // (none under the hunters' draw / aim)
    const B = this.B, t = ch.time;
    // shoulders up: each clavicle about the facing (left +, right −)
    rotWorld(B.clavicle_l, this.D, S.shoulder * DEG * s); rotWorld(B.clavicle_r, this.D, -S.shoulder * DEG * s);
    // tremble: the forearms (hand and item together), two frequencies, its own phases; a two-hander's left hand stays on the haft
    const tr = S.tremble * DEG * s, f = S.hz, P = this.ph;
    const n1 = 0.6 * Math.sin(6.2832 * f[0] * t + P[0]) + 0.4 * Math.sin(6.2832 * f[1] * t + P[1]);
    const n2 = 0.6 * Math.sin(6.2832 * f[0] * t + P[2]) + 0.4 * Math.sin(6.2832 * f[1] * t + P[3]);
    _x.set(1, 0, 0); _z.set(0, 0, 1);
    B.hand_r.quaternion.multiply(_q.setFromAxisAngle(_x, tr * n1)).multiply(_q2.setFromAxisAngle(_z, tr * n2));
    if (!(ch.ik && ch.ik.w > 0.01)) B.hand_l.quaternion.multiply(_q.setFromAxisAngle(_x, tr * n2)).multiply(_q2.setFromAxisAngle(_z, -tr * n1));
  }
  // QA: the layers' weights, the aim error now (°), the two-hand plan (slide m, short m, turn °, shift m), the look's yaw
  info() { return { aim: this.w, mode: this.mode, err: this.err, upright: this.uw, carry: this.cw, thCarry: this.tcw, twoHand: this.tw, slid: this.slid, short: this.short, turned: this.turned, shifted: this.shifted, look: this.lw, yaw: this.yaw, strain: this.sw }; }
}

// world direction dir in bone b's frame as the skin was bound (its bind pose, from the skeleton's inverse bind matrices);
// the bone's current frame when no skin binds it
function bindLocal(ch, b, dir) {
  let mesh = null; ch.body.traverse(o => { if (!mesh && o.isSkinnedMesh && o.skeleton && o.skeleton.bones.includes(b)) mesh = o; });
  const q = new THREE.Quaternion();
  if (mesh) {
    mesh.updateWorldMatrix(true, false);
    const M = new THREE.Matrix4().copy(mesh.matrixWorld).multiply(mesh.bindMatrix).multiply(new THREE.Matrix4().copy(mesh.skeleton.boneInverses[mesh.skeleton.bones.indexOf(b)]).invert());
    M.decompose(new THREE.Vector3(), q, new THREE.Vector3());
  } else b.getWorldQuaternion(q);
  return dir.clone().applyQuaternion(q.invert()).normalize();
}
// the right-hand item's extent along grip +Y (socket units): from the vertices skinned to grip_r, cached per model
function itemRange(ch, gr) {
  const C = ch.champ; if (C && C.aimRange) return C.aimRange;
  ch.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(gr.matrixWorld).invert(), p = new THREE.Vector3(); let lo = Infinity, hi = -Infinity;
  const all = [], unit = new THREE.Vector3().setFromMatrixScale(gr.matrixWorld).y || 1;
  ch.body.traverse(o => {
    if (!o.isSkinnedMesh || !o.geometry?.attributes.skinIndex || (o.userData.lod !== undefined && o.userData.lod !== 0)) return;
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, bones = o.skeleton.bones, gi = bones.indexOf(gr); if (gi < 0) return;
    for (let v = 0; v < si.count; v += 3) {
      let w = 0; for (let k = 0; k < 4; k++) if (si.getComponent(v, k) === gi) w += sw.getComponent(v, k);
      if (w < 0.5) continue; o.getVertexPosition(v, p); p.applyMatrix4(o.matrixWorld).applyMatrix4(inv); lo = Math.min(lo, p.y); hi = Math.max(hi, p.y);
      if (Math.abs(p.y * unit) > 0.1) all.push(p.x, p.y, p.z);
    }
  });
  const r = Number.isFinite(lo) ? { yLo: lo, yHi: hi, pts: farthest(all, 32) } : null;
  if (C) C.aimRange = r;
  return r;
}
// n points of a flat xyz list spread over its extent (farthest-point sampling from the first)
function farthest(all, n) {
  const m = all.length / 3; if (m <= n) return new Float32Array(all);
  const out = new Float32Array(n * 3), d = new Float32Array(m).fill(Infinity); let k = 0;
  for (let j = 0; j < n; j++) {
    out[j * 3] = all[k * 3]; out[j * 3 + 1] = all[k * 3 + 1]; out[j * 3 + 2] = all[k * 3 + 2];
    let far = 0, fi = 0;
    for (let i = 0; i < m; i++) { const dx = all[i * 3] - out[j * 3], dy = all[i * 3 + 1] - out[j * 3 + 1], dz = all[i * 3 + 2] - out[j * 3 + 2], q = Math.min(d[i], dx * dx + dy * dy + dz * dz); d[i] = q; if (q > far) { far = q; fi = i; } }
    k = fi;
  }
  return out;
}
