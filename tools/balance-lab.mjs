// Headless balance lab: balance.html's measurements and Auto-tune on the game's own modules, in worker threads.
//   node tools/balance-lab.mjs mode=measure fmt=duel|team n=40 r1=1|0 workers=10 [tuning=file.json] [out=file.json]
//   node tools/balance-lab.mjs mode=tune fmt=duel|team n=20 r1=1 workers=10 [tuning=file.json] [out=file.json]
// duel: every pair of specs n rounds (sides alternate) — balance.html's Auto-tune measure; team: n × 150 random 2v2
// games (4 random picks). Draws count half. Tune: balance.html's runTune (8 passes, gains 0.005 … 0, factor 0.7–1.35).
import { Worker } from 'node:worker_threads';
import { pathToFileURL, fileURLToPath } from 'node:url';
import fs from 'node:fs';
const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
const A = Object.fromEntries(process.argv.slice(2).map(a => { const i = a.indexOf('='); return [a.slice(0, i), a.slice(i + 1)]; }));
const W = +A.workers || 10, N = +A.n || 20, R1 = A.r1 !== '0', MODE = A.mode || 'measure', FMT = A.fmt || 'duel';
const { CLASS_ORDER, specsOf } = await import(pathToFileURL(REPO + '/js/data/classes.js').href);
const { TUNING } = await import(pathToFileURL(REPO + '/js/data/tuning.js').href);
if (A.tuning) { const t = JSON.parse(fs.readFileSync(A.tuning, 'utf8')); for (const f of Object.keys(t)) Object.assign(TUNING[f], t[f]); }
const SPECS = CLASS_ORDER.flatMap(c => specsOf(c).filter(s => !s.soon).map(s => ({ cls: c, spec: s.id, id: c + ':' + s.id })));

const t0 = Date.now(), el = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';
const workers = await Promise.all(Array.from({ length: W }, () => new Promise((res, rej) => {
  const w = new Worker(new URL('./balance-labworker.mjs', import.meta.url), { workerData: { repo: REPO } });
  w.once('message', () => res(w)); w.on('error', e => { console.error('worker error', e); process.exit(1); });
})));
const ask = (w, msg) => new Promise(res => { w.once('message', res); w.postMessage(msg); });
const cfgAll = cfg => Promise.all(workers.map(w => ask(w, { type: 'cfg', ...cfg })));
async function runJobs(jobs) {
  const out = []; let next = 0;
  await Promise.all(workers.map(async w => { while (next < jobs.length) { const j = jobs[next++]; out.push(await ask(w, { type: 'job', job: j })); } }));
  return out;
}
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
async function measure(fmt, n) {
  const jobs = [];
  if (fmt === 'duel') { for (let i = 0; i < SPECS.length; i++) for (let j = i + 1; j < SPECS.length; j++) jobs.push({ kind: 'pair', a: SPECS[i], b: SPECS[j], n, id: jobs.length }); }
  else { const games = n * 150, per = 25; for (let g = 0; g < games; g += per) jobs.push({ kind: 'team', specs: SPECS, n: Math.min(per, games - g), id: jobs.length }); }
  const res = await runJobs(jobs);
  const w = {}, c = {}, lens = [], firsts = [], st = { strikes: 0, misses: 0, by: {} };
  for (const r of res) { for (const k in r.n) { c[k] = (c[k] || 0) + r.n[k]; w[k] = (w[k] || 0) + r.w[k]; } lens.push(...r.lens); firsts.push(...r.firsts.filter(x => x >= 0)); st.strikes += r.st.strikes; st.misses += r.st.misses; for (const k in r.st.by) { const b = st.by[k] || (st.by[k] = [0, 0, 0]); b[0] += r.st.by[k][0]; b[1] += r.st.by[k][1]; } }
  const pct = Object.fromEntries(SPECS.map(e => [e.id, +(100 * w[e.id] / c[e.id]).toFixed(2)]));
  const v = Object.values(pct), sd = Math.sqrt(v.reduce((s, x) => s + (x - 50) ** 2, 0) / v.length);
  return { pct, min: Math.min(...v), max: Math.max(...v), sd: +sd.toFixed(2), rounds: lens.length, lenMedian: +med(lens).toFixed(1), len90: +[...lens].sort((x, y) => x - y)[Math.floor(lens.length * 0.9)].toFixed(1), firstKillMedian: firsts.length ? +med(firsts).toFixed(1) : null, strikes: st.strikes, misses: st.misses, missRate: st.strikes ? +(100 * st.misses / st.strikes).toFixed(1) : 0, missBy: Object.fromEntries(Object.entries(st.by).map(([k, b]) => [k, [b[0], +(100 * b[1] / Math.max(1, b[0])).toFixed(1)]])) };
}
await cfgAll({ r1: R1, tuning: { [FMT]: TUNING[FMT] } });
console.log(`mode ${MODE} fmt ${FMT} n ${N} R1 ${R1} workers ${W} (${SPECS.length} specs)`);
let result;
if (MODE === 'measure') {
  result = { fmt: FMT, r1: R1, n: N, factors: { ...TUNING[FMT] }, ...(await measure(FMT, N)) };
  console.log(el(), JSON.stringify({ min: result.min, max: result.max, sd: result.sd, rounds: result.rounds, lenMedian: result.lenMedian, firstKillMedian: result.firstKillMedian, missRate: result.missRate }));
} else {
  const log = [];
  const GAINS = A.gains ? A.gains.split(',').map(Number) : [0.005, 0.005, 0.004, 0.003, 0.003, 0.002, 0.002, 0];
  for (const gain of GAINS) {
    await cfgAll({ tuning: { [FMT]: TUNING[FMT] } });
    const m = await measure(FMT, N);
    log.push({ gain, factors: { ...TUNING[FMT] }, ...m });
    console.log(el(), `pass ${log.length} / ${GAINS.length}: ${m.min.toFixed(1)}–${m.max.toFixed(1)} % sd ${m.sd} median ${m.lenMedian}s`);
    if (gain) for (const e of SPECS) TUNING[FMT][e.id] = Math.round(1000 * Math.max(0.7, Math.min(1.35, (TUNING[FMT][e.id] ?? 1) * (1 - gain * (m.pct[e.id] - 50))))) / 1000;
  }
  result = { fmt: FMT, r1: R1, n: N, log, factors: { ...TUNING[FMT] }, last: log[log.length - 1] };
  console.log('factors', JSON.stringify(TUNING[FMT]));
}
if (A.out) fs.writeFileSync(A.out, JSON.stringify(result, null, 1));
console.log(el(), 'done');
for (const w of workers) w.terminate();
