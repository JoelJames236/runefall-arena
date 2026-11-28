// Rig the Beastmaster's bow (docs/remodel/03-weapons-and-sockets.md §4.4): the grip-space bow from tools/item-prep.mjs
// becomes a skinned item with 4 bones, so the string draws and the limbs flex in the game (heroes.js + bow.js).
//
//   bow_root    origin = the riser grip (bow space: +Y the top limb, +Z the string side = toward the archer, X = Y × Z)
//   limb_top    at the riser's top end (y ≈ +0.10, the riser's centre there); the upper limb is skinned to it
//   limb_bot    at the riser's bottom end (y ≈ −0.10); the lower limb
//   string_mid  on the string at the grip's height (brace): the string's middle, pulled to the right hand's nock
//
// The modelled string (Tripo makes it a sliver of a few long, thin triangles near the tip-to-tip chord) is removed and
// replaced by a thin triangular prism in two segments, limb_top → string_mid → limb_bot (each end ring weighted 1.0 to
// its bone), so pulling string_mid bends the string into a V. The prism's ends are open, so the LOD simplifier (open
// edges are locked) keeps the string whole. Limb vertices blend from bow_root to their limb over |y| = 0.07 … 0.13.
// The empties (nock_rest, fx_core) stay, as children of bow_root; string_mid is now a bone. One mesh, one primitive,
// the bow's own material.
//
// Mount: bow space is not the grip frame. In a real bow hold the left fist's knuckles (grip_l +X) point at the target,
// the thumb (+Y) up the riser and the palm (+Z) to the side of the handle, so the string side (bow +Z) is grip −X and the
// bow's +X is grip +Z (a −90° turn about Y; today's Tripo bow motion draws the right hand along grip_l −X, measured
// 2026-11-28). The output is written in grip space (vertices turned by the mount) with bow_root's bind frame = the mount,
// so bow_root's own frame stays bow space (the game's bow.js works in it) and the item still hangs on grip_l with an
// identity transform (assemble-champion).
//
//   node tools/rig-bow.mjs [in.glb] [out.glb] [--riser 0.10] [--blend 0.03] [--radius 0.0035] [--mount-yaw -90]
//        default in = assets/models/items/bow.glb, out = assets/models/items/bow_rigged.glb (bow.glb is kept)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGlb, readAccessor, imageBytes, worldMatrices, decompose, sub, add, scl, dot, cross, norm, GlbWriter, I4, inv, compose, xform, xdir } from './glb-lib.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const IN = files[0] || path.join(ROOT, 'assets/models/items/bow.glb'), OUT = files[1] || path.join(ROOT, 'assets/models/items/bow_rigged.glb');
const RISER = opt('--riser', 0.10), BLEND = opt('--blend', 0.03), RADIUS = opt('--radius', 0.0035), YAW = opt('--mount-yaw', -90) * Math.PI / 180;
const MOUNT_Q = [0, Math.sin(YAW / 2), 0, Math.cos(YAW / 2)], MOUNT = compose([0, 0, 0], MOUNT_Q);  // bow space → grip space
const die = m => { console.error('rig-bow: ' + m); process.exit(1); };

// ------------------------------------------------------------------ read the grip-space bow
const G = readGlb(IN), J = G.json, { W } = worldMatrices(J);
const meshNodes = J.nodes.map((n, i) => (n.mesh !== undefined ? i : -1)).filter(i => i >= 0);
if (meshNodes.length !== 1 || J.meshes[J.nodes[meshNodes[0]].mesh].primitives.length !== 1) die('expected one mesh with one primitive (run tools/item-prep.mjs first)');
if (J.skins?.length) die('the input is already skinned');
const mn = meshNodes[0], prim = J.meshes[J.nodes[mn].mesh].primitives[0];
const xf = W[mn], isId = xf.every((x, i) => Math.abs(x - I4()[i]) < 1e-9);
if (!isId) die('the mesh node must sit at the origin (grip space)');
const P0 = readAccessor(G, prim.attributes.POSITION), N0 = readAccessor(G, prim.attributes.NORMAL), T0 = readAccessor(G, prim.attributes.TEXCOORD_0);
const I0 = prim.indices !== undefined ? readAccessor(G, prim.indices) : Uint32Array.from({ length: P0.length / 3 }, (_, k) => k);
const empties = {}; J.nodes.forEach((n, i) => { if (i !== mn && n.mesh === undefined && n.name && !(n.children || []).length) empties[n.name] = decompose(W[i]).t; });
const v = k => [P0[k * 3], P0[k * 3 + 1], P0[k * 3 + 2]];
let ylo = Infinity, yhi = -Infinity; for (let k = 1; k < P0.length; k += 3) { ylo = Math.min(ylo, P0[k]); yhi = Math.max(yhi, P0[k]); }
const len = yhi - ylo;

// ------------------------------------------------------------------ the modelled string
// seed: long, thin triangles (longest edge > 30 % of the bow, height over it < 3 cm) on the string side (z > 0)
const triEdges = t => { const a = v(I0[t]), b = v(I0[t + 1]), c = v(I0[t + 2]); return { a, b, c, e: [Math.hypot(...sub(a, b)), Math.hypot(...sub(b, c)), Math.hypot(...sub(c, a))], area: Math.hypot(...cross(sub(b, a), sub(c, a))) / 2 }; };
const seed = [];
for (let t = 0; t < I0.length; t += 3) {
  const { a, b, c, e, area } = triEdges(t), L = Math.max(...e);
  if (L > 0.3 * len && 2 * area / L < 0.03 && a[2] > 0 && b[2] > 0 && c[2] > 0) seed.push(t);
}
if (!seed.length) die('no modelled string found (no long thin triangle on the string side)');
const sv = [...new Set(seed.flatMap(t => [I0[t], I0[t + 1], I0[t + 2]]))].map(v);
const symax = Math.max(...sv.map(p => p[1])), symin = Math.min(...sv.map(p => p[1]));
const mean = ps => scl(ps.reduce(add, [0, 0, 0]), 1 / ps.length);
const top = mean(sv.filter(p => p[1] > symax - 0.03)), bot = mean(sv.filter(p => p[1] < symin + 0.03));
// every triangle lying within 8 mm of the chord between the string's ends (away from the limb tips) is string too
const axis = norm(sub(top, bot)), segLen = Math.hypot(...sub(top, bot));
const offChord = p => { const d = sub(p, bot), s = dot(d, axis); return { s, r: Math.hypot(...sub(d, scl(axis, s))) }; };
const strTris = new Set(seed);
for (let t = 0; t < I0.length; t += 3) {
  const ok = [I0[t], I0[t + 1], I0[t + 2]].every(k => { const { s, r } = offChord(v(k)); return r < 0.008 && s > 0.08 * segLen && s < 0.92 * segLen; });
  if (ok) strTris.add(t);
}
// the string's colour: the texel the old string was mapped to (its first vertex)
const sUV = [T0[I0[seed[0]] * 2], T0[I0[seed[0]] * 2 + 1]];

// ------------------------------------------------------------------ bones (bow space, metres)
const yMid = 0, sAt = (yMid - bot[1]) / (top[1] - bot[1]), stringMid = add(bot, scl(sub(top, bot), sAt)); // the string at the grip's height
// the riser's centre at its ends: the non-string vertices within 2 cm of y = ±RISER
const keepV = new Set(); for (let t = 0; t < I0.length; t += 3) if (!strTris.has(t)) for (let j = 0; j < 3; j++) keepV.add(I0[t + j]);
const riserCentre = y => { const ps = [...keepV].map(v).filter(p => Math.abs(p[1] - y) < 0.02); if (ps.length < 3) die('no riser at y ' + y);
  const xs = ps.map(p => p[0]), zs = ps.map(p => p[2]); return [(Math.min(...xs) + Math.max(...xs)) / 2, y, (Math.min(...zs) + Math.max(...zs)) / 2]; };
const pivotTop = riserCentre(RISER), pivotBot = riserCentre(-RISER);
const BONES = [{ name: 'bow_root', at: [0, 0, 0], parent: -1 }, { name: 'limb_top', at: pivotTop, parent: 0 }, { name: 'limb_bot', at: pivotBot, parent: 0 }, { name: 'string_mid', at: stringMid, parent: 0 }];

// ------------------------------------------------------------------ geometry: the bow without its string, skinned
const remap = new Int32Array(P0.length / 3).fill(-1), P = [], N = [], T = [], JN = [], WT = [], I = [];
const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
for (let t = 0; t < I0.length; t += 3) {
  if (strTris.has(t)) continue;
  for (let j = 0; j < 3; j++) {
    const k = I0[t + j];
    if (remap[k] < 0) {
      remap[k] = P.length / 3;
      const p = v(k); P.push(...p); N.push(N0[k * 3], N0[k * 3 + 1], N0[k * 3 + 2]); T.push(T0[k * 2], T0[k * 2 + 1]);
      const w = smooth((Math.abs(p[1]) - (RISER - BLEND)) / (2 * BLEND)), limb = p[1] >= 0 ? 1 : 2;
      if (w >= 1) { JN.push(limb, 0, 0, 0); WT.push(1, 0, 0, 0); } else if (w <= 0) { JN.push(0, 0, 0, 0); WT.push(1, 0, 0, 0); } else { JN.push(0, limb, 0, 0); WT.push(1 - w, w, 0, 0); }
    }
    I.push(remap[k]);
  }
}
const trisBow = I.length / 3;
// the new string: a triangular prism per segment (open ends), radial normals, one texel; the two middle rings are
// 1 mm apart so they don't weld (each segment's middle ring stays an open, locked edge in the LOD simplifier)
const ring = (c, ax, r) => { const u = norm(Math.abs(ax[2]) < 0.9 ? cross(ax, [0, 0, 1]) : cross(ax, [1, 0, 0])), w = cross(ax, u);
  return [0, 1, 2].map(i => { const a = i * 2 * Math.PI / 3, d = add(scl(u, Math.cos(a)), scl(w, Math.sin(a))); return { p: add(c, scl(d, r)), n: d }; }); };
const segment = (pa, ja, pb, jb) => {
  const ax = norm(sub(pb, pa)), base = P.length / 3;
  for (const [c, jt] of [[pa, ja], [pb, jb]]) for (const { p, n } of ring(c, ax, RADIUS)) { P.push(...p); N.push(...n); T.push(...sUV); JN.push(jt, 0, 0, 0); WT.push(1, 0, 0, 0); }
  for (let i = 0; i < 3; i++) { const i1 = (i + 1) % 3, a0 = base + i, a1 = base + i1, b0 = base + 3 + i, b1 = base + 3 + i1; I.push(a0, b0, b1, a0, b1, a1); }
};
const gap = scl(axis, 0.0005);
segment(top, 1, add(stringMid, gap), 3);
segment(sub(stringMid, gap), 3, bot, 2);
// winding: outward faces (the prism's normal is radial); flip a segment's triangles if they face inward
for (let t = trisBow * 3; t < I.length; t += 3) {
  const p = k => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]], a = p(I[t]), b = p(I[t + 1]), c = p(I[t + 2]);
  const fn = cross(sub(b, a), sub(c, a)), nn = [N[I[t] * 3] + N[I[t + 1] * 3] + N[I[t + 2] * 3], N[I[t] * 3 + 1] + N[I[t + 1] * 3 + 1] + N[I[t + 2] * 3 + 1], N[I[t] * 3 + 2] + N[I[t + 1] * 3 + 2] + N[I[t + 2] * 3 + 2]];
  if (dot(fn, nn) < 0) { const x = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = x; }
}

// ------------------------------------------------------------------ write
const r6 = a => a.map(x => +x.toFixed(6));
const extras = { ...(J.asset?.extras?.item || {}), id: 'bow', rigged: {
  bones: BONES.map(b => b.name), brace: +stringMid[2].toFixed(4), stringMid: r6(stringMid), stringTop: r6(top), stringBot: r6(bot),
  limbPivot: [r6(pivotTop), r6(pivotBot)], riser: RISER, blend: BLEND, stringRadius: RADIUS, removedStringTris: strTris.size, tool: 'tools/rig-bow.mjs',
  mount: { yawDeg: YAW * 180 / Math.PI, q: r6(MOUNT_Q), note: 'vertices in grip space; bow_root frame = bow space (+Z string side = grip -X)' } } };
const o = { asset: { version: '2.0', generator: 'runefall rig-bow', extras: { item: extras } }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [], meshes: [], skins: [],
  materials: [JSON.parse(JSON.stringify(J.materials[prim.material ?? 0]))], samplers: JSON.parse(JSON.stringify(J.samplers || [])), textures: JSON.parse(JSON.stringify(J.textures || [])), images: [] };
const Wr = new GlbWriter(o);
for (const [i, im] of (J.images || []).entries()) { const b = imageBytes(G, i); o.images.push({ name: im.name, mimeType: b.mime, bufferView: Wr.view(b.bytes) }); }
if (!o.samplers.length) delete o.samplers;
o.nodes.push({ name: 'item', mesh: 0, skin: 0 });
const boneNode = BONES.map((b, i) => 1 + i);
// bow_root carries the mount (its frame = bow space inside grip space); the other bones and the empties are placed in
// bow space under it
BONES.forEach((b, i) => { const pa = b.parent >= 0 ? BONES[b.parent].at : [0, 0, 0], n = { name: b.name }; const t = sub(b.at, pa); if (Math.hypot(...t) > 0) n.translation = r6(t); if (b.parent < 0 && YAW) n.rotation = r6(MOUNT_Q); o.nodes.push(n); });
BONES.forEach((b, i) => { if (b.parent >= 0) (o.nodes[boneNode[b.parent]].children ||= []).push(boneNode[i]); });
for (const name of ['nock_rest', 'fx_core']) if (empties[name]) { o.nodes.push({ name, translation: r6(empties[name]) }); (o.nodes[1].children ||= []).push(o.nodes.length - 1); }
const ibm = new Float32Array(BONES.length * 16); BONES.forEach((b, i) => ibm.set(inv(compose(xform(MOUNT, b.at), MOUNT_Q)), i * 16));
o.skins.push({ name: 'bow', joints: boneNode, skeleton: 1, inverseBindMatrices: Wr.accessor(ibm, 'MAT4', 5126) });
const PG = new Float32Array(P.length), NG = new Float32Array(N.length);   // grip space
for (let k = 0; k < P.length; k += 3) { PG.set(xform(MOUNT, [P[k], P[k + 1], P[k + 2]]), k); NG.set(xdir(MOUNT, [N[k], N[k + 1], N[k + 2]]), k); }
o.meshes.push({ name: 'item', primitives: [{ attributes: {
  POSITION: Wr.accessor(PG, 'VEC3', 5126, { minmax: true, target: 34962 }),
  NORMAL: Wr.accessor(NG, 'VEC3', 5126, { target: 34962 }),
  TEXCOORD_0: Wr.accessor(Float32Array.from(T), 'VEC2', 5126, { target: 34962 }),
  JOINTS_0: Wr.accessor(Uint16Array.from(JN), 'VEC4', 5123, { target: 34962 }),
  WEIGHTS_0: Wr.accessor(Float32Array.from(WT), 'VEC4', 5126, { target: 34962 }),
}, indices: Wr.accessor(Uint32Array.from(I), 'SCALAR', 5125, { target: 34963 }), material: 0 }] });
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
const bytes = Wr.write(OUT);
const nW = { root: 0, limb: 0, blend: 0 }; for (let k = 0; k < WT.length; k += 4) { if (WT[k] === 1 && JN[k] === 0) nW.root++; else if (WT[k] === 1) nW.limb++; else nW.blend++; }
console.log(`${path.basename(OUT)}: ${I.length / 3} tris (bow ${trisBow} after removing ${strTris.size} string tris + string ${I.length / 3 - trisBow}), ${P.length / 3} vertices ` +
  `(riser ${nW.root}, limb/string ${nW.limb}, blended ${nW.blend}), bones ${BONES.map(b => `${b.name}@${r6(b.at).map(x => x.toFixed(3)).join(',')}`).join(' ')}, ` +
  `string ${r6(top).map(x => x.toFixed(3))} → ${r6(bot).map(x => x.toFixed(3))}, brace ${(stringMid[2] * 1000).toFixed(0)} mm, ${(bytes / 1024).toFixed(0)} kB`);
