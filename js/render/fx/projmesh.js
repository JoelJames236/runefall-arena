// Projectile meshes (docs/remodel/06 §2 "Projectile meshes"): a few small lit models built in code — icicle, short
// icicle, burning rock, glass vial — one InstancedMesh per model, made once at load, ≤ 1 draw per model in use.
// They live in the WORLD scene (lit by the sun and the flash lights, depth-tested like any prop), not in the FX scene;
// their glow, trail and impact come from the FX pools. Thrown items (axes, shields, hammers) are not here: they reuse
// the item's own mesh (a later class).
//
// API: meshes.alloc(kind) → slot | -1; meshes.place(kind, slot, x, y, z, dx, dy, dz, len, spin) (+Y of the model
// along d, scaled to len, turned `spin` rad about its axis); meshes.free(kind, slot). Models point along +Y, base at 0.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// a long six-sided ice crystal: a short base pyramid, a faceted shaft that narrows, a long sharp point (length 1 along +Y)
function icicleGeometry(sides = 6) {
  const rings = [[0, 0], [0.06, 0.07], [0.42, 0.085], [0.7, 0.06], [1, 0]]; // [y, radius]
  const pos = [];
  for (let r = 0; r < rings.length - 1; r++) {
    const [y0, r0] = rings[r], [y1, r1] = rings[r + 1];
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * TAU + (r % 2) * 0.18, a1 = (i + 1) / sides * TAU + (r % 2) * 0.18;
      const b0 = i / sides * TAU + ((r + 1) % 2) * 0.18, b1 = (i + 1) / sides * TAU + ((r + 1) % 2) * 0.18;
      const p00 = [Math.cos(a0) * r0, y0, Math.sin(a0) * r0], p01 = [Math.cos(a1) * r0, y0, Math.sin(a1) * r0];
      const p10 = [Math.cos(b0) * r1, y1, Math.sin(b0) * r1], p11 = [Math.cos(b1) * r1, y1, Math.sin(b1) * r1];
      pos.push(...p00, ...p10, ...p01); if (r1 > 0) pos.push(...p01, ...p10, ...p11);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
// a lumpy rock, radius ~0.5 (diameter 1), centred on the origin
function rockGeometry() {
  const g = new THREE.IcosahedronGeometry(0.5, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 0.78 + 0.22 * (0.5 + 0.5 * Math.sin(x * 9.1 + y * 5.3) * Math.cos(z * 7.7 - x * 3.1)) + (Math.sin(i * 12.9898) * 0.5 + 0.5) * 0.08;
    p.setXYZ(i, x * k, y * k * 0.9, z * k);
  }
  g.computeVertexNormals(); // (a polyhedron is non-indexed: flat facets)
  return g;
}
// a small glass vial: round belly, neck, cork (height 1 along +Y)
function vialGeometry() {
  const pts = [[0, 0], [0.28, 0.02], [0.4, 0.14], [0.42, 0.3], [0.36, 0.48], [0.18, 0.6], [0.14, 0.78], [0.17, 0.82], [0.17, 0.98], [0, 1]].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 10);
}

const MODELS = {
  icicle: { geo: () => icicleGeometry(6), cap: 12, mat: () => new THREE.MeshStandardMaterial({ color: 0xd8f4ff, emissive: 0x4aa8e8, emissiveIntensity: 0.85, roughness: 0.08, metalness: 0.0, flatShading: true, transparent: true, opacity: 0.92 }) },
  rock: { geo: rockGeometry, cap: 4, mat: () => new THREE.MeshStandardMaterial({ color: 0x2a1a12, emissive: 0xff4a0a, emissiveIntensity: 0.9, roughness: 0.9, metalness: 0.0, flatShading: true }) },
  vial: { geo: vialGeometry, cap: 6, mat: () => new THREE.MeshStandardMaterial({ color: 0xb8f070, emissive: 0x4a9a1a, emissiveIntensity: 0.7, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.8 }) },
};

export class ProjMeshes {
  constructor(scene) {
    this.kinds = {};
    for (const [k, M] of Object.entries(MODELS)) {
      const mesh = new THREE.InstancedMesh(M.geo(), M.mat(), M.cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
      mesh.count = 0; mesh.visible = false; mesh.name = 'fx_proj_' + k;
      for (let i = 0; i < M.cap; i++) mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      scene.add(mesh);
      this.kinds[k] = { mesh, used: new Uint8Array(M.cap), n: 0 };
    }
  }
  alloc(kind) {
    const K = this.kinds[kind]; if (!K) return -1;
    for (let i = 0; i < K.used.length; i++) if (!K.used[i]) { K.used[i] = 1; K.n++; this.fit(K); return i; }
    return -1;
  }
  free(kind, i) {
    const K = this.kinds[kind]; if (!K || i < 0 || !K.used[i]) return;
    K.used[i] = 0; K.n--; K.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); K.mesh.instanceMatrix.needsUpdate = true; this.fit(K);
  }
  // draw only up to the last slot in use
  fit(K) { let hi = 0; for (let i = 0; i < K.used.length; i++) if (K.used[i]) hi = i + 1; K.mesh.count = hi; K.mesh.visible = hi > 0; }
  // the model's +Y along (dx, dy, dz), base at (x, y, z) − d * len * back (back 0.5: centred), scaled to len, spun about its axis
  place(kind, i, x, y, z, dx, dy, dz, len, spin = 0, back = 0.5, width = 1) {
    const K = this.kinds[kind]; if (!K || i < 0) return;
    _d.set(dx, dy, dz); if (_d.lengthSq() < 1e-8) _d.set(0, 1, 0); _d.normalize();
    _q.setFromUnitVectors(UP, _d); if (spin) _q.multiply(_q2.setFromAxisAngle(UP, spin));
    _p.set(x - _d.x * len * back, y - _d.y * len * back, z - _d.z * len * back);
    _s.set(len * width, len, len * width);
    K.mesh.setMatrixAt(i, _m.compose(_p, _q, _s)); K.mesh.instanceMatrix.needsUpdate = true;
  }
  // a tumbling model (rock): any orientation from a quaternion-free spin of two angles
  placeTumble(kind, i, x, y, z, size, a, b) {
    const K = this.kinds[kind]; if (!K || i < 0) return;
    _q.setFromAxisAngle(UP, a); _q.multiply(_q2.setFromAxisAngle(_d.set(1, 0, 0), b));
    _p.set(x, y, z); _s.set(size, size, size);
    K.mesh.setMatrixAt(i, _m.compose(_p, _q, _s)); K.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() { for (const K of Object.values(this.kinds)) { K.used.fill(0); K.n = 0; K.mesh.count = 0; K.mesh.visible = false; } }
  draws() { let n = 0; for (const K of Object.values(this.kinds)) if (K.mesh.visible) n++; return n; }
  live() { let n = 0; for (const K of Object.values(this.kinds)) n += K.n; return n; }
}
