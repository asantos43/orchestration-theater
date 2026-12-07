// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): junta os JSON de uma pasta e escreve o resumo (markdown) e `result.json`.
//   node summary.mjs <pasta> [saida.md]
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const target = process.argv[3];
const read = (name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : undefined);
const mb = (bytes) => (typeof bytes === 'number' ? `${(bytes / 1048576).toFixed(1)} MB` : 'n/a');
const sec = (ms) => (typeof ms === 'number' ? `${(ms / 1000).toFixed(1)} s` : 'n/a');
const val = (x) => (x && x.unavailable ? `unavailable (${x.unavailable})` : x);
const med = (stat) => (stat && stat.median !== undefined ? `${mb(stat.median)} (max ${mb(stat.max)})` : 'n/a');

const rows = [];
const lines = [];
const merged = {};
for (const shell of ['electron', 'tauri']) {
  const build = read(`${shell}-build.json`);
  const run = read(`${shell}.json`);
  merged[shell] = { build, run };
  const folder = build?.folder;
  const keys = run?.phases?.keys?.combos ?? {};
  const keyText = Object.entries(keys)
    .map(([k, v]) => `${k}: ${v.unavailable ? 'unavailable' : `page ${v.reachedPage ? 'yes' : 'no'}/menu ${v.menuAcceleratorFired ? 'yes' : 'no'}`}`)
    .join('; ');
  const fid = run?.phases?.fidelity?.screens ?? {};
  const fidText = Object.entries(fid)
    .map(([k, v]) => `${k}: ${v.shellWebVsMockup?.fraction !== undefined ? v.shellWebVsMockup.fraction.toFixed(4) : 'unavailable'}`)
    .join('; ');
  rows.push([
    shell,
    mb(folder?.bytes),
    mb(folder?.gzipBytes),
    sec(build?.buildMs ?? build?.packageMs),
    med(run?.phases?.idle?.rssBytes),
    med(run?.phases?.busy?.rssBytes),
    keyText || 'n/a',
    String(val(run?.phases?.globalAndTray?.globalShortcutFiredWindowHidden?.fired ?? run?.phases?.globalAndTray?.globalShortcutFiredWindowHidden) ?? 'n/a'),
    fidText || 'n/a',
  ]);
}
lines.push('| shell | folder | gzip | build | RSS idle | RSS piece | keys | global hidden | fidelity (fraction) |');
lines.push('|---|---|---|---|---|---|---|---|---|');
for (const row of rows) lines.push(`| ${row.map((c) => String(c).replace(/\|/g, '/')).join(' | ')} |`);
const apt = ['apt-tooling.json', 'apt-tauri.json'].map(read).filter(Boolean);
for (const a of apt) lines.push('', `apt ${a.name}: ${JSON.stringify(a.apt)}; new packages ${String(a.newPackages)} (${String(a.newPackagesInstalledKiB)} KiB installed)`);

const text = `## spike-desktop-shell\n\n${lines.join('\n')}\n`;
writeFileSync(join(dir, 'result.json'), `${JSON.stringify(merged, null, 2)}\n`);
writeFileSync(join(dir, 'summary.md'), text);
if (target) appendFileSync(target, text);
console.log(text);
