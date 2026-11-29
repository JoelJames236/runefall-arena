// Effect harness (docs/remodel/08 §3 phase 6 gate: "per class: every ability fired in the viewer harness, screenshots,
// budgets"). Runs inside the game page (needs window.__rf): a 1v1 against a passive dummy in the real sim, World and
// event wiring (main.js handleEvents), every ability of a class + its basic attack fired one after another, four
// frames per ability caught at its phases — A hands / cast, B delivery, C impact, D what stays (1 s later) — into a
// contact sheet, with the budget numbers (draw calls, FX draws, live particles, CPU ms per frame).
//
//   __fx.harness('mage', 'frost')                 → { sheet: dataURL (jpeg), rows: [...budget per ability], totals }
//   __fx.harness('rogue', 'assassination', { only: ['envenom'], cell: [480, 270] })
// The page's own loop is paused (S.paused) while it runs; it drives sim.step / handleEvents / updateGame / render
// itself at a fixed 30 fps, so a hidden tab gives the same frames. Each call starts a fresh duel.
import * as THREE from 'three';
import { kit, CLASSES } from '../../data/classes.js';
import { REG } from './classes/index.js';

const STEP = 1 / 60, FRAME = 1 / 30;

export async function runHarness(world, cls, spec, opts = {}) {
  const rf = window.__rf; if (!rf) throw new Error('fx harness: the game page only (window.__rf)');
  const S = rf.S, M = REG.classes[cls] || {}, H = M.harness || {};
  const [dc, ds] = opts.dummy || H.dummy || ['warrior', 'protection'];
  rf.startMatch([{ cls, spec, team: 0, name: 'Caster' }, { cls: dc, spec: ds, team: 1, name: 'Dummy' }], 'duel', 0);
  S.ais.clear(); S.paused = true;
  const sim = S.sim, me = sim.fighters[0], du = sim.fighters[1];
  sim.state = 'fight'; sim.stateT = 0; sim.fightT = 0; sim.noDamp = true;
  const K = kit(cls, spec);
  const list = [{ id: 'auto', name: K.auto.name, auto: true, ranged: !!K.auto.ranged }];
  K.abilities.forEach((a, i) => { if (a && (!opts.only || opts.only.includes(a.id))) list.push({ id: a.id, name: a.name, idx: i, ab: a }); });
  if (opts.only && !opts.only.includes('auto')) list.shift();
  const [CW, CH] = opts.cell || [480, 270], cols = 4, head = 34, rowH = CH + 20;
  const sheet = document.createElement('canvas'); sheet.width = CW * cols; sheet.height = head + rowH * list.length;
  const g = sheet.getContext('2d'); g.fillStyle = '#141018'; g.fillRect(0, 0, sheet.width, sheet.height);
  const R = world.renderer, fx = world.fx, sp = world.spells;
  // render 16:9 at a fixed size whatever the window (restored at the end)
  const [RW, RH] = opts.size || [1280, 720];
  R.setSize(RW, RH, false); world.composer.setSize(RW, RH); world.bloom.setSize(RW / 2, RH / 2); world.camera.aspect = RW / RH; world.camera.updateProjectionMatrix();
  const events = [];
  const view = () => ({ fighters: sim.fighters, projectiles: sim.projectiles, minions: sim.minions, zones: sim.zones, state: sim.state, stateT: sim.stateT, round: sim.round, score: sim.score, fightT: sim.fightT, damp: 0, lastWinner: -1, bg: null });
  let camMid = new THREE.Vector3(), camSep = 8;
  // what each phase looks at: A the caster's hands / cast, B both (the flight), C + D the impact point (AoE: wide on it)
  const cam = { x: 0, y: 1, z: 0, d: 6 }, impact = { x: 0, z: 0, set: false }, stage = { x0: 0, x1: 0, z: 0 };
  const frameOn = (what, L) => {
    const wide = (H.wide && H.wide[L.id]) || 0;
    if (what === 'caster') { cam.x = me.x; cam.z = me.z; cam.d = wide ? Math.max(4.6, wide * 1.05) : 3.8; }
    else if (what === 'start') { cam.x = stage.x0; cam.z = stage.z; cam.d = wide ? Math.max(4.6, wide * 1.05) : 3.8; }
    else if (what === 'pair') { cam.x = (stage.x0 + stage.x1) / 2; cam.z = stage.z; cam.d = Math.max(5.2, camSep * 0.62 + 2.6); }
    else { const p = what === 'target' || !impact.set ? du : impact; cam.x = p.x; cam.z = p.z; cam.d = wide ? Math.max(4.6, wide * 1.05) : 3.4; }
  };
  const place = (sep) => {
    const z = 5.5; // between the bridge (|z| < 2.5) and the pillars (r 13 on the diagonals); the sun lights it from the camera's side
    me.x = -sep / 2; me.z = z; me.y = 0; me.yaw = Math.PI / 2; du.x = sep / 2; du.z = z; du.y = 0; du.yaw = -Math.PI / 2;
    for (const f of [me, du]) { f.forceSeq++; f.forceYaw++; f.dash = null; f.locked = false; f.cast = null; f.buffs = []; f.alive = true; f.hp = f.maxHp; f.strikes = []; f.swing = null; f.queued = null; f.atkReq = 0; }
    me.cds.fill(0); me.gcd = 0; me.res = me.maxRes; me.cp = 5; me.autoT = 0; me.target = 1; me.ch = K.abilities.map(a => a?.charges || 0);
    camMid.set(0, 1.0, z); camSep = sep; stage.x0 = me.x; stage.x1 = du.x; stage.z = z;
  };
  const camera = () => {
    const c = world.camera, d = cam.d;
    c.position.set(cam.x + 0.8, 1.0 + 1.3 + d * 0.12, cam.z + d); c.lookAt(cam.x, 1.0 + 0.25, cam.z); c.updateMatrixWorld();
  };
  let cpu = [], draws = 0, fxDraws = 0, parts = 0;
  const frame = (inp0) => {
    const t0 = performance.now();
    for (let k = 0; k < 2; k++) {
      sim.step(STEP, [k === 0 ? inp0 : { mx: 0, mz: 0, yaw: me.yaw, abilities: [] }, { mx: 0, mz: 0, yaw: du.yaw, abilities: [] }]);
      me.hp = Math.max(me.hp, me.maxHp * 0.5); du.hp = Math.max(du.hp, du.maxHp * 0.5); // nobody dies
      const evs = sim.drainEvents(); for (const e of evs) events.push({ t: T, e }); if (evs.length) rf.handleEvents(evs, view());
    }
    world.updateGame(FRAME, view(), 0, rf.input, 0);
    camera();
    R.info.autoReset = false; R.info.reset();
    world.render(FRAME);
    const calls = R.info.render.calls; R.info.autoReset = true;
    cpu.push(performance.now() - t0);
    draws = Math.max(draws, calls); fxDraws = Math.max(fxDraws, fx.lastDraws + sp.meshes.draws());
    T += FRAME;
  };
  const grab = (col, row, label) => {
    const cv = R.domElement, w = cv.width, h = cv.height, a = CW / CH;
    let sw = w, sh = w / a; if (sh > h) { sh = h; sw = h * a; }
    g.drawImage(cv, (w - sw) / 2, (h - sh) / 2, sw, sh, col * CW, head + row * rowH + 20, CW, CH);
    g.fillStyle = '#e8c37a'; g.font = '12px sans-serif'; g.fillText(label, col * CW + 6, head + row * rowH + 34);
    parts = Math.max(parts, fx.stats().liveParticles);
  };
  let T = 0;
  const rows = [];
  for (let r = 0; r < list.length; r++) {
    const L = list[r], ab = L.ab;
    const melee = L.auto ? !L.ranged : !!(ab.melee || /bull_rush|bladestorm|shadow_leap|death_mark/.test(ab.id));
    const sep = (H.dist && H.dist[L.id]) || (L.id === 'bull_rush' || L.id === 'bladestorm' ? 10 : L.id === 'death_mark' ? 5 : melee ? 2.3 : 11);
    // reset: fresh pools, positions, a moment to settle
    world.spells.clear(); fx.clearAll(); world.vfx.clearAll();
    place(sep); events.length = 0; cpu = []; draws = 0; fxDraws = 0; parts = 0; impact.set = false; frameOn('caster', L);
    for (let k = 0; k < (r === 0 ? 30 : 8); k++) frame({ mx: 0, mz: 0, yaw: me.yaw, abilities: [] }); // (the first row also warms up shaders and models)
    cpu = []; draws = 0; fxDraws = 0;
    const t0 = T, cast = ab ? ab.cast || 0 : 0;
    const dir = { x: 1, z: 0 }; // blinks / dashes: toward the dummy (stage distance per ability: harness.dist)
    const press = L.auto ? { mx: 0, mz: 0, yaw: me.yaw, abilities: [], attack: true } : { mx: 0, mz: 0, yaw: me.yaw, abilities: [{ i: L.idx, tid: 1, dir }] };
    frame(press);
    const shots = [false, false, false, false], at = [cast > 0 ? t0 + cast * 0.6 : -1, -1, -1, -1];
    let rel = -1, imp = -1, start = null;
    const end = t0 + cast + 4;
    while (T < end && !shots[3]) {
      // phase times from the events: the release ('ab' / 'auto'), the impact ('hit' / 'dmg' / 'fx' / 'dashEnd' / 'blink')
      for (const E of events) {
        const e = E.e;
        if (rel < 0 && ((e.e === 'ab' && e.id === 0) || (e.e === 'auto' && e.id === 0))) rel = E.t;
        if (imp < 0 && rel >= 0 && ((e.e === 'hit' && e.src === 0) || (e.e === 'dmg' && e.src === 0 && !e.dot) || (e.e === 'fx' && (e.id === 0 || e.id === 1)) || e.e === 'blink' || (e.e === 'dashEnd' && e.id === 0) || (e.e === 'miss' && e.id === 0))) {
          imp = E.t;
          const p = e.e === 'blink' ? { x: e.x1, z: e.z1 } : e.x !== undefined ? e : e.e === 'dmg' ? sim.fighters[e.id] : e.e === 'dashEnd' ? sim.fighters[e.id] : du;
          impact.x = p.x; impact.z = p.z; impact.set = true;
        }
      }
      if (rel >= 0 && at[0] < 0) at[0] = rel + (L.auto && L.ranged ? 0.19 : 0.12); // just after the release marker (ranged basic attacks: 0.14 s)
      if (rel >= 0 && at[1] < 0) {
        // delivery: a projectile of ours ~45 % of the way, else 0.12 s after the release
        const p = sim.projectiles.find(q => q.owner === 0);
        if (p) { if (!start) start = { x: p.x, z: p.z }; if (Math.hypot(p.x - start.x, p.z - start.z) >= Math.max(0.6, sep * 0.42)) at[1] = T; }
        else if (T > rel + 0.25 || imp >= 0) at[1] = Math.max(T, rel + 0.14);
      }
      if (imp >= 0 && at[2] < 0) at[2] = imp + ((H.cDelay && H.cDelay[L.id]) ?? 0.07);
      if (at[2] < 0 && rel >= 0 && T > rel + 1.6) at[2] = T; // nothing landed (a self buff): its look
      if (at[2] >= 0 && at[3] < 0) at[3] = at[2] + 1.0;
      for (let k = 0; k < 4; k++) if (!shots[k] && at[k] >= 0 && T >= at[k]) { shots[k] = true; grab(k, r, `${L.name} · ${'ABCD'[k]} ${(T - t0).toFixed(2)}s`); }
      // the camera for the next phase (the views per ability: harness.views)
      const next = shots.indexOf(false); if (next >= 0) frameOn((H.views && H.views[L.id] && H.views[L.id][next]) || ['caster', 'pair', 'impact', 'impact'][next], L);
      frame({ mx: 0, mz: 0, yaw: me.yaw, abilities: [] });
    }
    for (let k = 0; k < 4; k++) if (!shots[k]) grab(k, r, `${L.name} · ${'ABCD'[k]} (late)`);
    const avg = cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length), mx = Math.max(...cpu);
    const st = fx.stats();
    const row = { id: L.id, name: L.name, draws, fxDraws, particles: parts, fxCpuMs: st.cpuMsMax, frameMsAvg: +avg.toFixed(2), frameMsMax: +mx.toFixed(2), events: [...new Set(events.map(E => E.e.e + (E.e.ab ? ':' + E.e.ab : E.e.fx ? ':' + E.e.fx : E.e.kind ? ':' + E.e.kind : '') + (E.e.crit ? '!crit' : '')))].slice(0, 14) };
    rows.push(row);
    g.fillStyle = '#ffffff'; g.font = 'bold 13px sans-serif';
    g.fillText(`${L.name}  —  draws ≤ ${draws} (FX ${fxDraws}) · particles ≤ ${parts} · frame ${row.frameMsAvg} ms avg / ${row.frameMsMax} max · FX CPU ≤ ${row.fxCpuMs} ms`, 6, head + r * rowH + 14);
    await new Promise(res => setTimeout(res, 0)); // let the page breathe between abilities
  }
  g.fillStyle = '#e8c37a'; g.font = 'bold 16px sans-serif';
  const C = CLASSES[cls];
  g.fillText(`${C ? C.name : cls} · ${spec} — Phase 6 effects harness (A hands / cast · B delivery · C impact · D what stays) · dummy ${dc}:${ds} · ${new Date().toISOString().slice(0, 10)}`, 8, 22);
  const totals = { draws: Math.max(...rows.map(r => r.draws)), fxDraws: Math.max(...rows.map(r => r.fxDraws)), particles: Math.max(...rows.map(r => r.particles)), frameMsMax: Math.max(...rows.map(r => r.frameMsMax)), errors: sp.errors.slice() };
  S.paused = false; world.resize();
  return { sheet: sheet.toDataURL('image/jpeg', opts.quality ?? 0.86), rows, totals };
}

// A bot match through the real sim / event / World path, every fighter AI-driven (also "me"), at a fixed 30 fps:
// the in-game check of the converted classes (no errors, budgets, frame time). Returns frame-time percentiles, the
// FX numbers (live particles, FX draws, FX CPU per frame) sampled every 0.5 s, the whole frame's draw calls and the
// effect errors caught. opts: { seconds (60), diff ('hard'), shots: n screenshots → a strip (dataURL) }
export async function runBotMatch(world, roster, opts = {}) {
  const rf = window.__rf; if (!rf) throw new Error('fx bot match: the game page only (window.__rf)');
  const S = rf.S, { AI } = await import('../../sim/ai.js');
  rf.startMatch(roster, 'bots2v2', 0);
  S.paused = true; S.ais.clear();
  const sim = S.sim, ais = roster.map((r, i) => new AI(sim, i, opts.diff || 'hard'));
  const R = world.renderer, fx = world.fx, sp = world.spells;
  const [RW, RH] = opts.size || [1280, 720];
  R.setSize(RW, RH, false); world.composer.setSize(RW, RH); world.bloom.setSize(RW / 2, RH / 2); world.camera.aspect = RW / RH; world.camera.updateProjectionMatrix();
  rf.input.zoom = rf.input.zoom || 9; rf.input.pitch = 0.32;
  const view = () => ({ fighters: sim.fighters, projectiles: sim.projectiles, minions: sim.minions, zones: sim.zones, state: sim.state, stateT: sim.stateT, round: sim.round, score: sim.score, fightT: sim.fightT, damp: sim.damp, lastWinner: -1, bg: null });
  const ms = [], fxCpu = [], counts = {}; let maxPart = 0, maxFxDraws = 0, maxDraws = 0, sumDraws = 0, nDraws = 0, T = 0, nextSample = 0, nextShot = 0;
  const heap0 = performance.memory ? performance.memory.usedJSHeapSize : 0;
  const shots = opts.shots || 0, strip = shots ? document.createElement('canvas') : null, SW = 480, SH = 270;
  if (strip) { strip.width = SW * Math.min(4, shots); strip.height = SH * Math.ceil(shots / 4); }
  let shot = 0;
  const secs = opts.seconds || 60, end = secs;
  while (T < end && sim.state !== 'matchEnd') {
    const until = Math.min(end, T + 4); // ~4 s of match per task, then let the page breathe
    while (T < until && sim.state !== 'matchEnd') {
      const t0 = performance.now();
      for (let k = 0; k < 2; k++) {
        const inputs = sim.fighters.map((f, i) => ais[i].getInput(STEP));
        sim.step(STEP, inputs);
        const evs = sim.drainEvents(); for (const e of evs) counts[e.e] = (counts[e.e] || 0) + 1;
        if (evs.length) rf.handleEvents(evs, view());
      }
      const me = sim.fighters[0], foll = me.alive ? 0 : (sim.fighters.find(f => f.alive && f.team === me.team) || me).id;
      rf.input.yaw = me.yaw;
      world.updateGame(FRAME, view(), 0, rf.input, foll);
      const sample = T >= nextSample;
      if (sample) { R.info.autoReset = false; R.info.reset(); }
      world.render(FRAME);
      if (sample) {
        const calls = R.info.render.calls; R.info.autoReset = true; nextSample = T + 0.5;
        maxDraws = Math.max(maxDraws, calls); sumDraws += calls; nDraws++;
        const st = fx.stats(); maxPart = Math.max(maxPart, st.liveParticles); maxFxDraws = Math.max(maxFxDraws, fx.lastDraws + sp.meshes.draws()); fxCpu.push(st.cpuMsAvg);
      }
      if (strip && shot < shots && T >= nextShot) { nextShot = T + secs / shots; const c = R.domElement; strip.getContext('2d').drawImage(c, 0, 0, c.width, c.height, (shot % 4) * SW, Math.floor(shot / 4) * SH, SW, SH); shot++; }
      ms.push(performance.now() - t0);
      T += FRAME;
    }
    await new Promise(res => setTimeout(res, 0));
  }
  S.paused = false; world.resize();
  ms.sort((a, b) => a - b);
  const q = p => +ms[Math.min(ms.length - 1, Math.floor(ms.length * p))].toFixed(2);
  return { seconds: +T.toFixed(1), frames: ms.length, state: sim.state, score: sim.score.slice(), frameMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) },
    fxCpuMs: { avg: +(fxCpu.reduce((a, b) => a + b, 0) / Math.max(1, fxCpu.length)).toFixed(3), max: +Math.max(0, ...fxCpu).toFixed(3) },
    maxLiveParticles: maxPart, maxFxDraws, draws: { max: maxDraws, avg: Math.round(sumDraws / Math.max(1, nDraws)) },
    heapDeltaMB: heap0 ? +((performance.memory.usedJSHeapSize - heap0) / 1048576).toFixed(1) : null, events: counts, errors: sp.errors.slice(), spells: sp.stats(),
    strip: strip ? strip.toDataURL('image/jpeg', 0.82) : null };
}
