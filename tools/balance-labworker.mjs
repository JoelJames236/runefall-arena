// Balance-lab worker: balance.html's round() on the game's own modules, headless (Node worker thread).
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
const R = workerData.repo.replace(/\\/g, '/') + '/js/';
const SM = await import(pathToFileURL(R + 'sim/sim.js').href + (workerData.simQuery || ''));
const { AI } = await import(pathToFileURL(R + 'sim/ai.js').href);
const { TUNING } = await import(pathToFileURL(R + 'data/tuning.js').href);
const { Sim } = SM;

const DT = 1 / 30;
// exactly balance.html's round(), plus counters: R1 strikes / misses, the first kill
function round(roster, diff, st) {
  const sim = new Sim(roster), ais = sim.fighters.map(f => new AI(sim, f.id, diff));
  let first = -1;
  for (let t = 0; t < 400 && sim.state !== 'roundEnd'; t += DT) {
    sim.step(DT, ais.map(a => a.getInput(DT)));
    for (const ev of sim.events) {
      if (ev.e === 'ab' && ev.hit) { st.strikes++; const k = sim.fighters[ev.id].cls + ':' + sim.fighters[ev.id].spec; (st.by[k] || (st.by[k] = [0, 0, 0]))[0]++; }
      else if (ev.e === 'miss' && ev.ab) { st.misses++; const k = sim.fighters[ev.id].cls + ':' + sim.fighters[ev.id].spec; (st.by[k] || (st.by[k] = [0, 0, 0]))[1]++; }
      else if (ev.e === 'death' && first < 0) first = sim.fightT;
    }
    sim.events.length = 0;
  }
  const alive = [0, 1].map(team => sim.fighters.some(f => f.team === team && f.alive));
  return { w: sim.state !== 'roundEnd' ? -2 : alive[0] && !alive[1] ? 0 : alive[1] && !alive[0] ? 1 : -1, len: sim.fightT, first };
}

parentPort.on('message', msg => {
  if (msg.type === 'cfg') {
    if ('r1' in msg) SM.SIM_FLAGS.R1 = !!msg.r1;
    if (msg.tuning) for (const fmt of Object.keys(msg.tuning)) Object.assign(TUNING[fmt] || (TUNING[fmt] = {}), msg.tuning[fmt]);
    parentPort.postMessage({ type: 'cfg', r1: SM.SIM_FLAGS.R1 });
    return;
  }
  if (msg.type !== 'job') return;
  const J = msg.job, st = { strikes: 0, misses: 0, by: {} }, diff = J.diff || 'hard';
  const res = { type: 'res', id: J.id, w: {}, n: {}, lens: [], firsts: [], st };
  const add = (L, r) => L.forEach((e, k) => { res.n[e.id] = (res.n[e.id] || 0) + 1; res.w[e.id] = (res.w[e.id] || 0) + (r < 0 ? 0.5 : ((k < L.length / 2 ? 0 : 1) === r ? 1 : 0)); });
  const play = L => { const r = round(L.map((e, k) => ({ cls: e.cls, spec: e.spec, team: k < L.length / 2 ? 0 : 1 })), diff, st); res.lens.push(+r.len.toFixed(2)); if (L.length > 2) res.firsts.push(+r.first.toFixed(2)); add(L, r.w); };
  if (J.kind === 'pair') for (let r = 0; r < J.n; r++) play(r % 2 ? [J.b, J.a] : [J.a, J.b]);
  else if (J.kind === 'team') { const S = J.specs; const pick = () => S[Math.floor(Math.random() * S.length)]; for (let g = 0; g < J.n; g++) play([pick(), pick(), pick(), pick()]); }
  parentPort.postMessage(res);
});
parentPort.postMessage({ type: 'ready' });
