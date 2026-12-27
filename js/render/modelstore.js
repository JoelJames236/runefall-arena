// The model store: one queue for every GLB a character is drawn with (champions, the gorilla, the druid's cat and
// bear, the arrow). It exists so that the right model is on screen as early as possible, whatever the line does:
//   - several downloads at once, what is needed now before what may be needed later;
//   - one entry (and one promise) per model, however many callers ask for it;
//   - a failed try is repeated with growing pauses. Only a real 404 is final; after GIVE_UP failed tries the callers
//     are told (they show the old code-built body) but the store goes on trying, and a late success still counts;
//   - a model that arrived without one of its textures (GLTFLoader swallows that) is a failed try, not a white champion;
//   - what nobody needs yet is downloaded gently, and decoded only while no match is running.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const PRIO = { NOW: 0, SOON: 1, BACK: 2 }; // on screen / likely next / the rest
const SLOTS = 6, SLOW_SLOTS = 2, BACK_SLOTS = 3; // downloads at once: in all, on a slow line (the first one is there sooner), and of those nobody waits for
const DECODES = 2;                          // decoded at once (parsing runs partly on the main thread)
const SLOW = 4000;                          // bytes per ms (32 Mbit/s): below it a download or two fill the line
const PAUSES = [400, 1000, 2000, 4000], LATER = 15000, GIVE_UP = 5;
const FIRST_BYTE = 20000, SILENCE = 15000;  // ms without a byte before a try is given up, longer with every try (the request may still
                                            // wait behind others). Never a limit on the whole: a slow line is no failure

const PATIENCE = 60000;                     // ms: a model wanted now whose tries fail for that long gets its stand-in (the store goes on trying)
const DECODE_TIME = 25000;                  // ms: a decoder that never answers (its download hangs, or its file arrived broken) counts as a failed one

// key -> { key, url(), finish(gltf), prio, asked, state, tries, got, size, buf, ctl, value, final, promise, settle }
// state: idle | queued | loading | bytes (here, not decoded) | decoding | ready | retry (pausing) | missing (never coming)
const E = new Map();
const watchers = new Set();
let mode = 'free', clock = 0;

export function define(key, url, finish = g => g) {
  if (E.has(key)) return;
  const e = { key, url, finish, prio: PRIO.BACK, asked: 0, state: 'idle', tries: 0, got: 0, size: 0, buf: null, ctl: null, value: null, final: false, promise: null, settle: null };
  e.promise = new Promise(r => { e.settle = r; });
  E.set(key, e);
}
// The model of `key` (null: unknown, or given up on). Never rejects.
export function request(key, prio = PRIO.NOW) {
  const e = E.get(key); if (!e) return Promise.resolve(null);
  if (e.value) return Promise.resolve(e.value);
  if (e.state === 'missing') return Promise.resolve(null);
  e.prio = Math.min(e.prio, prio);
  if (prio === PRIO.NOW) e.wanted ||= performance.now();
  e.asked = ++clock;
  if (e.state === 'idle') e.state = 'queued';
  else if (e.state === 'retry' && e.final && prio === PRIO.NOW) { clearTimeout(e.timer); e.state = 'queued'; } // asked for again: don't sit out the long pause
  const p = e.final ? Promise.resolve(null) : e.promise;
  schedule();
  return p;
}
export const getModel = key => E.get(key)?.value || null;
// 'ready' | 'pending' (can still come) | 'failed' (given up on, or no such model)
export const stateOf = key => { const e = E.get(key); return !e ? 'failed' : e.value ? 'ready' : e.final ? 'failed' : 'pending'; };
// the share (0..1) of these models that is here, by bytes
export function progressOf(keys) {
  let got = 0, all = 0;
  for (const k of keys) { const e = E.get(k); if (!e) continue; const n = e.size || 2e6, done = e.value || e.final; all += n; got += done ? n : e.buf ? n * 0.95 : Math.min(e.got, n * 0.95); }
  return all ? got / all : 1;
}
export function watch(fn) { watchers.add(fn); return () => watchers.delete(fn); } // called whenever progressOf may have changed
// Only these models matter now (another champion was picked, a match starts): the others go behind them, and on a slow
// line a download that is not half done makes room (it starts again later).
export function focus(keys) {
  const want = new Set(keys);
  const wait = [...want].some(k => { const e = E.get(k); return e && !e.value && e.state !== 'missing'; }); // (else nobody needs the room)
  for (const e of E.values()) {
    if (want.has(e.key) || e.value) continue;
    if (e.asked) e.prio = PRIO.BACK;
    if (wait && e.state === 'loading' && e.ctl && rate() < SLOW && e.got < (e.size || 2e6) / 2) { e.dropped = true; e.ctl.abort(); }
  }
}
// 'free' (menus) | 'match' (nothing is decoded that the match doesn't need) | 'online' (the peer-to-peer line stays clear too)
export function setBusy(m) { mode = m; schedule(); }
// A GLB outside of the champion tables, with the same care
export function loadGlb(url, prio = PRIO.SOON) { define(url, () => url); return request(url, prio); }
export const storeStats = () => { const n = {}; for (const e of E.values()) n[e.state] = (n[e.state] || 0) + 1; return { mode, rate: Math.round(rate()), tries: [...E.values()].reduce((a, e) => a + e.tries, 0), ...n }; };

// ------------------------------------------------------------------ the queue
const urgentFirst = (a, b) => a.prio - b.prio || (a.prio === PRIO.BACK ? a.asked - b.asked : b.asked - a.asked); // the latest click first
let moved = 0, active = 0, activeMs = 0, since = 0;
const rate = () => { const ms = activeMs + (active ? performance.now() - since : 0); return ms > 300 ? moved / ms : Infinity; };
let idleAsked = false;
const whenIdle = f => (globalThis.requestIdleCallback ? requestIdleCallback(f, { timeout: 250 }) : setTimeout(f, 40));

function schedule() {
  const L = [...E.values()].filter(e => e.state !== 'idle' && !e.value).sort(urgentFirst), count = f => L.reduce((n, e) => n + (f(e) ? 1 : 0), 0);
  const urgent = count(e => e.prio < PRIO.BACK && (e.state === 'queued' || e.state === 'loading'));
  const backMax = urgent || mode === 'online' ? 0 : mode === 'match' || rate() < SLOW ? 1 : BACK_SLOTS;
  const slots = rate() < SLOW ? SLOW_SLOTS : SLOTS;
  let run = count(e => e.state === 'loading'), back = count(e => e.state === 'loading' && e.prio === PRIO.BACK);
  let dec = count(e => e.state === 'decoding');
  for (const e of L) {
    if (e.state === 'queued') {
      if (run >= slots || (e.prio === PRIO.BACK && back >= backMax)) continue;
      run++; if (e.prio === PRIO.BACK) back++;
      fetchModel(e);
    } else if (e.state === 'bytes') {
      if (e.prio < PRIO.BACK) { if (dec < DECODES) { dec++; decode(e); } } else if (mode === 'free' && !dec && !idleAsked) {
        idleAsked = true;
        whenIdle(() => { idleAsked = false; if (mode === 'free' && e.state === 'bytes' && ![...E.values()].some(x => x.state === 'decoding')) decode(e); schedule(); });
      }
    }
  }
}

async function fetchModel(e) {
  e.state = 'loading'; e.got = 0; e.dropped = false;
  const ctl = e.ctl = new AbortController();
  let timer = setTimeout(() => ctl.abort(), FIRST_BYTE * (e.tries + 1));
  if (!active++) since = performance.now();
  try {
    const r = await fetch(e.url(), { signal: ctl.signal, priority: e.prio === PRIO.BACK ? 'low' : 'high', cache: e.spoiled ? 'reload' : 'default' }); // (spoiled: the browser's copy is broken too)
    if (r.status === 404 || r.status === 410) throw Object.assign(new Error('HTTP ' + r.status), { missing: true });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    e.size = +r.headers.get('content-length') || e.size;
    const parts = [], rd = r.body.getReader();
    for (;;) {
      clearTimeout(timer); timer = setTimeout(() => ctl.abort(), SILENCE * (e.tries + 1));
      const { done, value } = await rd.read(); if (done) break;
      parts.push(value); e.got += value.length; moved += value.length;
      for (const f of watchers) f();
    }
    const buf = new Uint8Array(e.got); let at = 0; for (const p of parts) { buf.set(p, at); at += p.length; }
    const H = buf.length >= 20 ? new DataView(buf.buffer) : null;
    if (!H || H.getUint32(0, true) !== 0x46546c67 || H.getUint32(8, true) !== buf.length) { e.spoiled = true; throw new Error('not a whole GLB (' + buf.length + ' bytes)'); }
    e.size = buf.length; e.buf = buf.buffer; e.state = 'bytes';
  } catch (err) {
    if (e.dropped) { e.state = 'queued'; e.got = 0; } else failed(e, err); // (dropped: it only made room)
  } finally {
    clearTimeout(timer); e.ctl = null;
    if (!--active) activeMs += performance.now() - since;
    schedule();
  }
}

const inTime = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error('the decoder does not answer'), { hung: true })), DECODE_TIME); })]).finally(() => clearTimeout(t)); };
async function decode(e) {
  e.state = 'decoding';
  const buf = e.buf; let D = null;
  try {
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, new DataView(buf).getUint32(12, true))));
    const packed = /KHR_texture_basisu|EXT_meshopt_compression/.test((head.extensionsUsed || []).join());
    if (packed) { D = await inTime(decoders()); D.users++; }
    let g;
    try { g = await inTime((D ? D.loader : plain ||= new GLTFLoader()).parseAsync(buf, '')); } catch (err) { if (!err?.hung) e.spoiled = true; throw err; }
    // a texture that failed is null by now, and the model would be drawn without it
    const T = await inTime(Promise.all((head.textures || []).map((_, i) => g.parser.getDependency('texture', i))));
    if (T.some(t => !t)) { dropDecoders(D); throw new Error('a texture was lost'); }
    e.value = e.finish(g); e.state = 'ready'; e.final = false;
    e.settle(e.value);
  } catch (err) {
    if (err?.hung) { if (D) dropDecoders(D); else if (making) { making = null; spoilt++; } } // the next try starts with fresh decoders from the other host
    failed(e, err);
  }
  if (D) { D.users--; if (D !== current) retire(D); }
  e.buf = null;
  for (const f of watchers) f();
  schedule();
}

function failed(e, err) {
  e.tries++; e.buf = null; e.got = 0;
  const gone = !!err?.missing;
  if ((gone || e.tries >= GIVE_UP || (e.wanted && performance.now() - e.wanted > PATIENCE)) && !e.final) { e.final = true; console.warn('model failed, using the old body:', e.key, String(err?.message || err)); e.settle(null); for (const f of watchers) f(); }
  if (gone) { e.state = 'missing'; return; }
  e.state = 'retry';
  e.timer = setTimeout(() => { e.state = 'queued'; schedule(); }, (PAUSES[e.tries - 1] || LATER) * (0.8 + Math.random() * 0.4));
}
// back on the line: don't sit out the pauses
globalThis.addEventListener?.('online', () => { for (const e of E.values()) if (e.state === 'retry') { clearTimeout(e.timer); e.state = 'queued'; } schedule(); });

// ------------------------------------------------------------------ decoders
// Shipped models are compressed by tools/glb-compress.mjs: KTX2 textures (KHR_texture_basisu) and meshopt geometry
// (EXT_meshopt_compression, KHR_mesh_quantization). The decoders come from the same CDN path as three. A set of
// decoders that failed is thrown away whole (KTX2Loader keeps a failed transcoder download for good), and the next set
// comes from the CDN's second host: browsers remember a module that failed under its address.
let plain = null, current = null, making = null, spoilt = 0, gpu = null;
function decoders() {
  if (current) return Promise.resolve(current);
  const mine = making ||= (async () => {
    try {
      let base = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/';
      try { base = import.meta.resolve('three/addons/'); } catch (e) { /* older browsers: the pinned CDN path */ }
      if (spoilt % 2) base = base.replace('//cdn.jsdelivr.net/', '//fastly.jsdelivr.net/');
      const get = p => import(spoilt ? base + p + '?again=' + spoilt : 'three/addons/' + p);
      const [{ KTX2Loader }, { MeshoptDecoder }] = await Promise.all([get('loaders/KTX2Loader.js'), get('libs/meshopt_decoder.module.js')]);
      const ktx2 = new KTX2Loader().setTranscoderPath(new URL('libs/basis/', base).href);
      if (gpu) ktx2.workerConfig = gpu;
      else {
        // the transcoder picks the GPU's formats from a throwaway WebGL2 context (same GPU and browser as the game's)
        const gl = document.createElement('canvas').getContext('webgl2');
        ktx2.detectSupport({ extensions: { has: n => !!(gl && gl.getExtension(n)), get: n => gl && gl.getExtension(n) } });
        gpu = ktx2.workerConfig; gl?.getExtension('WEBGL_lose_context')?.loseContext(); // (browsers allow about 16 contexts and drop the oldest: the game's)
      }
      return (current = { loader: new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder), ktx2, users: 0 });
    } catch (e) { if (making === mine) spoilt++; throw e; } finally { if (making === mine) making = null; }
  })();
  return mine;
}
function dropDecoders(D) { if (D && D === current) { current = null; spoilt++; } }
function retire(D) { if (D.users <= 0 && !D.gone) { D.gone = true; try { D.ktx2.dispose(); } catch (e) { /* its workers never started */ } } }

// ------------------------------------------------------------------ the look of a body that is still on its way
// Motes in the champion's colour, rising in a slow column where it stands (never call it for someone the player must
// not see: particles don't fade with the champion).
export function motes(vfx, x, y, z, color, dt) {
  let n = dt * 34; n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
  for (; n > 0; n--) {
    const a = Math.random() * 6.283, r = 0.18 + Math.random() * 0.3, h = Math.random();
    vfx.emit({ x: x + Math.sin(a) * r, y: y + 0.1 + h * 1.5, z: z + Math.cos(a) * r, vx: Math.cos(a) * 0.5, vy: 0.35 + Math.random() * 0.4, vz: -Math.sin(a) * 0.5,
      life: 0.9 + Math.random() * 0.5, size: 0.1 + Math.random() * 0.14, color: Math.random() < 0.25 ? 0xffffff : color, grow: -0.05, alpha: 0.75 });
  }
}
