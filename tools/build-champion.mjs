// Build a remodel champion end to end from assets/models/champions/champions.json:
//   fit-sockets (src/<key>_v2.glb, the look's height factor, the key's hand corrections `adjust`) → assemble-champion (its items, LOD1 + shadow proxy)
//   → glb-compress (KTX2 + meshopt) → assets/models/champions/v2/<key>.glb (staged; `--live` writes <key>.glb instead).
//
//   node tools/build-champion.mjs <key> [<key> …] | --all  [--live] [--no-fit]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2), LIVE = args.includes('--live'), FIT = !args.includes('--no-fit');
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/models/champions/champions.json'), 'utf8')).champions;
const keys = args.includes('--all') ? Object.keys(spec) : args.filter(a => !a.startsWith('--'));
const node = (script, a) => execFileSync('node', [path.join(ROOT, 'tools', script), ...a], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const tmp = path.join(ROOT, 'assets/models/champions/src/_build');
fs.mkdirSync(tmp, { recursive: true }); fs.mkdirSync(path.join(ROOT, 'assets/models/champions/v2'), { recursive: true });
for (const key of keys) {
  const s = spec[key]; if (!s) { console.log(key + ': not in champions.json'); continue; }
  const body = `assets/models/champions/src/${key}_v2.glb`;
  if (!fs.existsSync(path.join(ROOT, body))) { console.log(key + ': no ' + body); continue; }
  try {
    const fit = FIT ? node('fit-sockets.mjs', [body, key, '--scale', String(s.scale), ...(s.adjust ? ['--adjust', JSON.stringify(s.adjust)] : [])]).split('\n').pop() : '(sockets kept)';
    const items = Object.entries(s.items).flatMap(([sock, id]) => ['--item', `${sock}=assets/models/items/${id}.glb`]);
    const out = path.join(tmp, key + '.glb');
    const asm = node('assemble-champion.mjs', ['--body', body, '--key', key, ...items, '--out', out, '--lods', '0.5,0.17']).split('\n');
    const dst = LIVE ? `assets/models/champions/${key}.glb` : `assets/models/champions/v2/${key}.glb`;
    const cmp = node('glb-compress.mjs', [out, dst]).split('\n').pop();
    console.log(`${key}: ${fit.replace(/^\S+ sockets /, 'sockets ').slice(0, 160)}\n  ${asm.filter(l => /LODs|tris /.test(l)).join('\n  ')}\n  ${cmp}`);
  } catch (e) { console.log(key + ': FAILED ' + (e.stderr?.toString() || e.message).split('\n').slice(0, 4).join(' | ')); }
}
