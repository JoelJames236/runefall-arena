// Generated champion models (Tripo Studio → retopology → auto-rig with the UE5 Mannequin skeleton).
//
// One GLB per spec replaces the code-assembled body (base outfit + race bake + code armor). Weapons,
// spec effects, animations and every gameplay hook stay in code: the UAL animation clips are
// retargeted onto each model's own rest pose.
//
// Bone mapping: UAL uses the UE4-style chain (spine_01..03, neck_01, Head); the UE5 Mannequin has
// spine_01..05, neck_01..02, head and twist / metacarpal bones. Source bones map by name, with
// spine_02 → spine_03 and spine_03 → spine_05; target bones without a source keep their rest pose.
//
// Retarget, per source bone s mapped to target bone t (rest world rotations Ws / Wt):
//   q_t = inv(Wt[parent(t)]) · Ws[parent(s)] · q_s · inv(Ws[s]) · Wt[t]
// Wt is first aligned (swing only) so each target bone points the same way as its source bone at
// rest, which makes an A-pose source and a T-pose target line up. Assembled champions (items on socket joints) also
// align the forearm / hand roll: a body generated with thumbs-up palms would otherwise hold its items rolled by
// the same angle in every clip (Phase 3 QA: the orc warrior's shield and axe 77–88° off). The roll is always measured
// against the UAL body (palms down), not the clip's own source: the stance-set clips were tuned on the palms-down
// paladin, and their master skeleton has thumbs-up hands (aligning to it turned every hand ~100° in those clips).
import * as THREE from 'three';

// spec key -> GLB (relative to assets/models/champions/). Missing / failed files fall back to the old champion.
export const CHAMPION_MODELS = {
  'warrior:protection': 'warrior_protection.glb',
  'warrior:arms': 'warrior_arms.glb',
  'berserker:fury': 'berserker_fury.glb',
  'berserker:executioner': 'berserker_executioner.glb',
  'paladin:crusader': 'paladin_crusader.glb',
  'paladin:protection': 'paladin_protection.glb',
  'mage:frost': 'mage_frost.glb',
  'mage:fire': 'mage_fire.glb',
  'rogue:subtlety': 'rogue_subtlety.glb',
  'rogue:assassination': 'rogue_assassination.glb',
  'priest:discipline': 'priest_discipline.glb',
  'priest:shadow': 'priest_shadow.glb',
  'shaman:elemental': 'shaman_elemental.glb',
  'shaman:enhancement': 'shaman_enhancement.glb',
  'hunter:beastmaster': 'hunter_beastmaster.glb',
  'hunter:sharpshooter': 'hunter_sharpshooter.glb',
  'necromancer:summoner': 'necromancer_summoner.glb',
  'necromancer:curser': 'necromancer_curser.glb',
  'druid:feral': 'druid_feral.glb',
  'druid:restoration': 'druid_restoration.glb',
  'dreadknight:frost': 'dreadknight_frost.glb',
  'dreadknight:blood': 'dreadknight_blood.glb',
  // pets on the same humanoid rig (UE5 Mannequin) and UAL clips
  gorilla: 'hunter_gorilla.glb', // Beastmaster's silverback gorilla
};
// Tripo normalises every model to the same height: races that should stand shorter / taller get a factor
// (applied on top of the class look's scale)
export const RACE_HEIGHT = { dwarf: 0.8 };
const DIR = 'assets/models/champions/';
// Remodel staging preview (docs/remodel/08 §3): `?v2` (every staged champion) or `?v2=mage_frost,rogue_subtlety` —
// or the same value in localStorage.remodelV2 — loads the Phase 3 champions from v2/ (tools/build-champion.mjs) in
// place of the live files. Keys that have no staged file keep theirs (a missing v2 file falls back like any other).
export const V2_STAGED = ['mage_frost', 'mage_fire', 'rogue_subtlety', 'rogue_assassination', 'warrior_protection', 'warrior_arms',
  'berserker_fury', 'berserker_executioner', 'paladin_crusader', 'priest_discipline', 'priest_shadow', 'shaman_elemental',
  'shaman_enhancement', 'hunter_beastmaster', 'hunter_sharpshooter', 'necromancer_summoner', 'necromancer_curser', 'druid_feral',
  'druid_restoration'];
export const V2_PREVIEW = (() => {
  let v = null;
  try { const q = new URLSearchParams(globalThis.location?.search || ''); v = q.has('v2') ? q.get('v2') : globalThis.localStorage?.getItem('remodelV2') ?? null; } catch (e) { v = null; }
  if (v === '0') return []; // live since 2026-11-28: the remodelled champions are the default, `?v2=0` shows the old ones
  const want = v === null || v === '' || v === '1' || v === 'all' ? V2_STAGED : v.split(',').map(s => s.trim()).filter(s => V2_STAGED.includes(s));
  for (const [k, f] of Object.entries(CHAMPION_MODELS)) if (want.includes(f.replace(/.glb$/, ''))) CHAMPION_MODELS[k] = 'v2/' + f;
  if (want.length) console.info('remodel preview: v2 champions', want.join(', '));
  return want;
})();

const loaded = {};   // key -> { scene, clips, remodel, A, fit } once loaded, null if failed
const pending = {};

export const DISABLED = new Set(); // keys forced back to the code-built champion (viewer comparison)
// render layer of the champions' shadow proxies (LOD2 of an assembled model): drawn only into the sun's shadow map
// (World enables it on every shadow-casting light's shadow camera; the main camera never renders it)
export const SHADOW_LAYER = 5;

// Shipped champions are compressed by tools/glb-compress.mjs: KTX2 textures (KHR_texture_basisu) and meshopt
// geometry (EXT_meshopt_compression, KHR_mesh_quantization). The decoders come from the same CDN path as three; the
// KTX2 transcoder picks the GPU's formats from a throwaway WebGL2 context (same GPU and browser as the game's).
function prepareLoader(loader) {
  if (loader.__remodel) return loader.__remodel;
  return (loader.__remodel = (async () => {
    try {
      const [{ KTX2Loader }, { MeshoptDecoder }] = await Promise.all([import('three/addons/loaders/KTX2Loader.js'), import('three/addons/libs/meshopt_decoder.module.js')]);
      let base = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/';
      try { base = import.meta.resolve('three/addons/'); } catch (e) { /* older browsers: the pinned CDN path */ }
      const ktx2 = new KTX2Loader().setTranscoderPath(new URL('libs/basis/', base).href);
      const gl = document.createElement('canvas').getContext('webgl2');
      ktx2.detectSupport({ extensions: { has: n => !!(gl && gl.getExtension(n)), get: n => gl && gl.getExtension(n) } });
      loader.setKTX2Loader(ktx2); loader.setMeshoptDecoder(MeshoptDecoder);
    } catch (e) { console.warn('KTX2 / meshopt decoders unavailable: compressed champion models fall back to the code-built ones', e); }
  })());
}
// LOD meshes of an assembled model (assemble-champion --lods → asset.extras.remodel.lods): LOD0 shown and kept out
// of the shadow pass (userData.noShadow), the middle LODs hidden (the 5v5 distance switch shows them), the last one
// is the shadow proxy on SHADOW_LAYER
function markLods(scene, r) {
  const lods = Array.isArray(r?.lods) ? r.lods : [];
  if (lods.length < 2) return;
  const meshes = lods.map(l => { let m = null; scene.traverse(o => { if (!m && o.isMesh && (o.name === l.node || o.parent?.name === l.node)) m = o; }); return m; });
  if (meshes.some(m => !m)) { console.warn('champion LODs missing in the scene', lods.map(l => l.node)); return; }
  meshes.forEach((m, i) => {
    m.userData.lod = i;
    if (i === 0) m.userData.noShadow = true;
    else if (i === meshes.length - 1) { m.userData.shadowProxy = true; m.layers.set(SHADOW_LAYER); m.castShadow = true; m.receiveShadow = false; }
    else m.visible = false;
  });
}
export const championModel = key => (DISABLED.has(key) ? null : loaded[key] || null);

export function loadChampion(loader, key) {
  if (!key || !CHAMPION_MODELS[key]) return Promise.resolve(null);
  if (key in loaded) return Promise.resolve(loaded[key]);
  if (pending[key]) return pending[key];
  pending[key] = prepareLoader(loader).then(() => new Promise(res => loader.load(DIR + CHAMPION_MODELS[key], g => {
    // assembled champions (tools/assemble-champion.mjs) carry their items merged into the skin on socket joints:
    // asset.extras.remodel = { key, bodyHeightScene, metresPerUnit, items: [{ name, socket, file, tris }], sockets, lods? }
    const r = g.asset?.extras?.remodel;
    if (r && typeof r === 'object') markLods(g.scene, r);
    loaded[key] = { scene: g.scene, clips: {}, remodel: r && typeof r === 'object' ? r : null }; res(loaded[key]);
  }, undefined, err => { console.warn('champion model failed, using fallback:', key, err); loaded[key] = null; res(null); })));
  return pending[key];
}

// ------------------------------------------------------------------ rest-pose analysis
const lc = s => s.toLowerCase();
const parentBone = b => (b.parent && b.parent.isBone ? b.parent : null);
function bonesOf(root) { const m = {}; root.traverse(o => { if (o.isBone) m[lc(o.name)] = o; }); return m; }
function childFor(b, bones) {
  const n = lc(b.name);
  if (n.startsWith('hand_')) return bones['middle_01_' + n.slice(-1)] || null;
  if (n === 'pelvis') return bones.spine_01 || null;
  // socket joints of assembled champions (grip_r, grip_l, shield_l) are never the limb's continuation
  const kids = b.children.filter(c => c.isBone && !/leaf|twist|ik_|^grip_|^shield_/.test(lc(c.name)));
  return kids.find(c => /^(spine|neck|head)/.test(lc(c.name))) || kids[0] || null;
}
function restInfo(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const bones = bonesOf(root), R = {}, M = {}, P = {};
  for (const [n, b] of Object.entries(bones)) {
    const m = new THREE.Matrix4().multiplyMatrices(inv, b.matrixWorld);
    M[n] = m; P[n] = new THREE.Vector3().setFromMatrixPosition(m);
    m.decompose(new THREE.Vector3(), R[n] = new THREE.Quaternion(), new THREE.Vector3());
  }
  // frame of whatever holds each root bone (often an Armature node rotated for Z-up exports)
  const parentM = b => new THREE.Matrix4().multiplyMatrices(inv, b.parent.matrixWorld);
  return { bones, R, M, P, parentM };
}
const rotOf = m => { const q = new THREE.Quaternion(); m.decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };

// source = a UAL-skinned body (the skeleton the clips were authored for), in its bind pose
let SRC = null;
export function setRetargetSource(sourceScene) { SRC = restInfo(sourceScene); }
// another source skeleton (bones already named like UAL's): clips authored on it retarget the same way
export const restOf = root => restInfo(root);

// UAL has three spine bones, the UE5 Mannequin five: spread them; a UAL-named target takes the names as they are
const ALIAS = { spine_02: ['spine_03', 'spine_02'], spine_03: ['spine_05', 'spine_04', 'spine_03'] };
function targetOf(n, T) { for (const c of (T.bones.spine_05 ? (ALIAS[n] || [n]) : [n])) if (T.bones[c]) return c; return null; }

// analyse a champion body in its bind pose (frames are relative to the body: scale-free); S = the source skeleton
export function analyse(body, S = SRC) {
  const T = restInfo(body);
  const twist = !!(T.bones.grip_r || T.bones.grip_l || T.bones.shield_l); // an assembled champion (sockets in the skin)
  // the knuckle line (index_01 → pinky_01, else ring_01) of one side, in body space; null without both joints
  const knuckles = (R, side) => { const i = R.P['index_01_' + side], p = R.P['pinky_01_' + side] || R.P['ring_01_' + side]; return i && p ? i.clone().sub(p) : null; };
  const map = {}, rev = {};                       // source -> target, target -> source
  for (const n of Object.keys(S.bones)) { const t = targetOf(n, T); if (t && !rev[t]) { map[n] = t; rev[t] = n; } }
  // swing alignment of target bones onto source bone directions (parents first)
  const order = []; body.traverse(o => { if (o.isBone) order.push(lc(o.name)); });
  const align = {};
  for (const t of order) {
    const p = parentBone(T.bones[t]); let q = p && align[lc(p.name)] ? align[lc(p.name)].clone() : new THREE.Quaternion();    const s = rev[t];
    if (s && /spine|neck|clavicle|upperarm|lowerarm|hand|thigh|calf|foot/.test(s)) {
      const tc = childFor(T.bones[t], T.bones), sc = childFor(S.bones[s], S.bones);
      if (tc && sc) {
        const dt = T.P[lc(tc.name)].clone().sub(T.P[t]).normalize();
        const ds = S.P[lc(sc.name)].clone().sub(S.P[s]).normalize();
        q = new THREE.Quaternion().setFromUnitVectors(dt, ds);
        // roll: turn the target about the source bone's axis until its knuckle line matches the source's; the hand
        // takes the whole turn, the forearm half of it (pronation spreads along the forearm, not at the elbow)
        // (the reference knuckle line is the UAL body's, carried into this source's bone direction; a turn over 120°
        // means a mirrored finger chain in the rig, not a rolled hand: left alone)
        const side = s.slice(-1), U = SRC || S, roll = twist && /^(lowerarm|hand)_[lr]$/.test(s) ? [knuckles(T, side), knuckles(U, side)] : null;
        if (roll && roll[0] && roll[1]) {
          const du = U === S || !U.bones[s] ? ds : (() => { const uc = childFor(U.bones[s], U.bones); return uc ? U.P[lc(uc.name)].clone().sub(U.P[s]).normalize() : ds; })();
          const ref = roll[1].applyQuaternion(new THREE.Quaternion().setFromUnitVectors(du, ds));
          const a = roll[0].applyQuaternion(q).projectOnPlane(ds), b = ref.projectOnPlane(ds);
          if (a.lengthSq() > 1e-10 && b.lengthSq() > 1e-10) {
            const full = Math.atan2(a.clone().cross(b).dot(ds), a.dot(b));
            if (Math.abs(full) < 2.1) q = new THREE.Quaternion().setFromAxisAngle(ds, full * (s.startsWith('hand') ? 1 : 0.5)).multiply(q);
          }
        }
      }
    }
    align[t] = q;
  }
  const Wt = {}; for (const t of order) Wt[t] = align[t].clone().multiply(T.R[t]);
  const pre = {}, post = {}, postT = {}, postTInv = {}, names = {};
  for (const [s, t] of Object.entries(map)) {
    const tp = parentBone(T.bones[t]), sp = parentBone(S.bones[s]);
    const WtP = tp ? Wt[lc(tp.name)] : rotOf(T.parentM(T.bones[t])), WsP = sp ? S.R[lc(sp.name)] : rotOf(S.parentM(S.bones[s]));
    pre[s] = WtP.clone().invert().multiply(WsP);
    post[s] = S.R[s].clone().invert().multiply(Wt[t]);
    postT[t] = post[s]; postTInv[t] = post[s].clone().invert();
    names[s] = T.bones[t].name;
  }
  // pelvis translation: scaled by leg length, expressed in the target pelvis parent's frame
  const sp = S.bones.pelvis && parentBone(S.bones.pelvis), tp = T.bones.pelvis && parentBone(T.bones.pelvis);
  const k = (T.P.pelvis && S.P.pelvis) ? Math.max(0.05, T.P.pelvis.y / Math.max(1e-4, S.P.pelvis.y)) : 1;
  const tParInv = (tp ? T.M[lc(tp.name)] : T.parentM(T.bones.pelvis)).clone().invert();
  return { map, rev, pre, post, postT, postTInv, names, k,
    sParM: sp ? S.M[lc(sp.name)] : S.parentM(S.bones.pelvis), tParRot: new THREE.Matrix3().setFromMatrix4(tParInv),
    sPelvisRest: S.P.pelvis ? S.P.pelvis.clone() : new THREE.Vector3(),
    tPelvisRestLocal: T.bones.pelvis ? T.bones.pelvis.position.clone() : new THREE.Vector3() };
}

// retarget one (cleaned) UAL clip onto an analysed body
export function retargetClip(clip, A) {
  const tracks = [], q = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.'), s = lc(tr.name.slice(0, dot)), prop = tr.name.slice(dot + 1);
    const tn = A.names[s]; if (!tn) continue;
    if (prop === 'quaternion') {
      const out = new Float32Array(tr.values.length);
      for (let i = 0; i < tr.values.length; i += 4) { q.fromArray(tr.values, i); q.premultiply(A.pre[s]).multiply(A.post[s]); q.toArray(out, i); }
      tracks.push(new THREE.QuaternionKeyframeTrack(tn + '.quaternion', tr.times, out));
    } else if (prop === 'position' && s === 'pelvis') {
      const out = new Float32Array(tr.values.length);
      for (let i = 0; i < tr.values.length; i += 3) {
        v.fromArray(tr.values, i).applyMatrix4(A.sParM).sub(A.sPelvisRest).multiplyScalar(A.k); // body-space offset from rest
        v.applyMatrix3(A.tParRot).add(A.tPelvisRestLocal).toArray(out, i);
      }
      tracks.push(new THREE.VectorKeyframeTrack(tn + '.position', tr.times, out));
    }
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}
