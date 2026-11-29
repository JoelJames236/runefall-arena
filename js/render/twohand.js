// The two-hander's ready hold (warrior:arms, berserker:executioner, paladin:crusader: the `th` stance set). The th_idle
// takes hold the weapon short — the right fist high on the haft, the left 17 cm above it — with the arms crossed in
// front of the body (user feedback 2026-11-29). While the champion stands and no action has the arms, this layer puts
// the weapon in a two-handed guard instead: the right fist low on the haft, by the pommel, in front of the right hip;
// the left fist higher up the haft, in front of the left side of the belly; the haft rising from lower right to upper
// left, tipped forward, the head above the left shoulder, the edge to the front. Both arms by two-bone IK (bow.js
// solveArm); the weapon slides up through the right fist (the socket moves along the haft) so the hand sits at the
// pommel and the hands are a grip apart. Runs on the final spine (heroes.js update, after aimfix, like gun.js).
// No allocation per frame.
import * as THREE from 'three';
import { solveArm, ease } from './bow.js';

// hand: the right fist (the socket's origin) from the pelvis, [left, up, forward] m on a 1.95 m champion; lean / tip: °
// the haft leans left from upright / forward; edge: ° the edge turns from the front toward the left about the haft;
// pommel: m of haft left below the right fist (the rest slides up through it, at most slideMax); poles: the elbows'
// bend [left, up, forward]; reach: share of an arm's length the IK may use; inT / outT: s to blend in / out
export const TWOHAND = {
  hand: [-0.17, 0.02, 0.28], lean: 40, tip: 10, edge: 0,
  pommel: 0.07, slideMax: 0.28,
  poles: { r: [-0.7, -0.6, -0.2], l: [0.6, -0.8, -0.1] },
  reach: 0.97, inT: 0.3, outT: 0.12,
};

const V3 = () => new THREE.Vector3(), Q4 = () => new THREE.Quaternion(), DEG = Math.PI / 180;
const _up = new THREE.Vector3(0, 1, 0), _D = V3(), _X = V3(), _W = V3(), _E = V3(), _Z = V3(), _P = V3(), _O = V3(), _s = V3(), _e = V3();
const _a = V3(), _b = V3(), _c = V3(), _q = Q4(), _qS = Q4(), _qH = Q4(), _qR = Q4(), _qT = Q4(), _M = new THREE.Matrix4();
const NO_ST = {};

export class TwoHandReady {
  // a th champion with the two-hand IK on a right-hand socket (heroes.js setupIK: ch.ik.target = grip2 on grip_r)
  static from(ch) {
    const B = ch.bones || {}, K = ch.ik, T = K && K.target, S = T && T.parent;
    const need = ['pelvis', 'neck_01', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r'];
    if (!ch.assembled || ch.liveSet !== 'th' || !S || S.parent !== B.hand_r || need.some(k => !B[k])) return null;
    return new TwoHandReady(ch, B, K, S);
  }
  constructor(ch, B, K, S) {
    this.ch = ch; this.K = K; this.sock = S; this.B = B;
    this.L1 = [B.upperarm_l, B.lowerarm_l, B.hand_l]; this.R1 = [B.upperarm_r, B.lowerarm_r, B.hand_r];
    this.p0 = S.position.clone(); this.w = 0; this.slide = 0;
    // the pommel's distance below the fist (socket units; a weapon without the marker: its grip2 distance)
    const pm = S.children.find(o => o.name === 'pommel'); this.pommelL = pm ? Math.max(0, -pm.position.y) : 0.2;
    ch.layerSaved = ch.layerSaved || [];
    for (const b of [...this.L1, ...this.R1]) if (!ch.layerSaved.some(x => x.node === b)) ch.layerSaved.push({ node: b, q: b.quaternion.clone() });
  }
  // the hold is on while the champion stands and no action has the arms (a hit reaction keeps it)
  want(st) {
    const c = this.ch.cur, busy = c && !c.out && c.kind !== 'hit' && (c.w > 0.05 || c.t > 0.02);
    return !(st.dead || st.stunned || st.victory || st.casting || st.air || st.tempest || busy || (st.speed || 0) > 0.08);
  }
  update(dt, st = NO_ST) {
    const R = TWOHAND, on = this.want(st);
    if (dt > 0) { const r = on ? 1 / R.inT : 1 / R.outT; this.w = Math.max(0, Math.min(1, this.w + Math.max(-dt * r, Math.min(dt * r, (on ? 1 : 0) - this.w)))); }
    else this.w = on ? 1 : 0;
    const S = this.sock, ch = this.ch;
    if (!(this.w > 0)) { if (this.slide) { S.position.copy(this.p0); this.slide = 0; } return; }
    const w = ease(this.w), [Ur, Lr, Hr] = this.R1;
    // body frame: D the facing (level), X its left; k the champion's size (pelvis → neck on a 1.95 m body ≈ 0.62 m)
    ch.root.updateWorldMatrix(true, false);
    _D.setFromMatrixColumn(ch.root.matrixWorld, 2); _D.y = 0; if (_D.lengthSq() < 1e-8) _D.set(0, 0, 1); _D.normalize();
    _X.crossVectors(_up, _D).normalize();
    const pel = this.B.pelvis, nk = this.B.neck_01; nk.updateWorldMatrix(true, false);
    _a.setFromMatrixPosition(pel.matrixWorld); const k = _a.distanceTo(_b.setFromMatrixPosition(nk.matrixWorld)) / 0.62 || 1;
    // the weapon slides up through the fist: the pommel TWOHAND.pommel below it (socket along its haft, in hand_r)
    Hr.updateWorldMatrix(true, false); Hr.matrixWorld.decompose(_O, _qH, _e);                 // _e: the hand's world scale
    S.updateWorldMatrix(false, false); _s.setFromMatrixScale(S.matrixWorld);
    const sw = _s.y || 1, slideM = Math.max(0, Math.min(R.slideMax, this.pommelL * sw - R.pommel * k)) * w;
    _c.set(0, 1, 0).applyQuaternion(S.quaternion);                                             // the haft in hand_r
    S.position.copy(this.p0).addScaledVector(_c, slideM / (_e.x || 1)); this.slide = slideM;
    // the socket's target: its origin (the right fist) by the right hip, the haft (+Y) leaning left and tipped
    // forward, the blade's side (+X: the head's tip) to the front
    _P.copy(_a).addScaledVector(_X, R.hand[0] * k).addScaledVector(_up, R.hand[1] * k).addScaledVector(_D, R.hand[2] * k);
    _W.copy(_up).multiplyScalar(Math.cos(R.lean * DEG)).addScaledVector(_X, Math.sin(R.lean * DEG));
    _W.addScaledVector(_D, Math.tan(R.tip * DEG) * Math.cos(R.lean * DEG)).normalize();
    _E.copy(_D).applyAxisAngle(_W, R.edge * DEG); _E.addScaledVector(_W, -_E.dot(_W)).normalize();     // the blade side
    _Z.crossVectors(_E, _W);
    _qS.setFromRotationMatrix(_M.makeBasis(_E, _W, _Z));                                       // the socket's world rotation
    // the hand: the socket's local turn undone; the wrist: the socket's local place undone (hand scale)
    _qH.copy(_qS).multiply(_qR.copy(S.quaternion).invert());
    _O.copy(S.position).multiply(_e).applyQuaternion(_qH); _O.subVectors(_P, _O);
    _qT.setFromRotationMatrix(_M.makeBasis(_X, _up, _D));                                      // the body frame
    solveArm(Ur, Lr, Hr, _O, _qH, _b.set(...R.poles.r).applyQuaternion(_qT), w, R.reach);
    // the left fist on grip2 where the weapon is now (heroes.js setupIK: its grip frame and wrist offset)
    const K = this.K, T = K.target;
    T.updateWorldMatrix(true, false); T.matrixWorld.decompose(_c, _q, _s);
    _qR.copy(_q).multiply(K.relInv);
    _c.sub(_s.copy(K.off).applyQuaternion(_qR));
    solveArm(this.L1[0], this.L1[1], this.L1[2], _c, _qR, _b.set(...R.poles.l).applyQuaternion(_qT), w, R.reach);
  }
}
