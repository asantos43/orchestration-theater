// SPDX-License-Identifier: MPL-2.0
// Fase 10b, P1, parte 3 (CI): lê os JSON e os textos que o job deixou numa pasta e escreve um resumo em
// Markdown no stdout (o job o anexa a $GITHUB_STEP_SUMMARY). Só dados de teste.
//
// Uso: node summary.mjs <pasta>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (dir === undefined) {
  console.error('uso: summary.mjs <pasta>');
  process.exit(2);
}

const files = readdirSync(dir).sort();
const lines = [`## Sem login (${process.platform})`, ''];
const cell = (value) => String(value ?? '[N]').replaceAll('|', '/').replaceAll('\n', ' ').slice(0, 160);

const probes = files.filter((f) => f.endsWith('.json') && /^(linux|windows|macos)-/.test(f));
if (probes.length === 0) {
  lines.push('[N] nenhuma sonda gravou resultado: veja o log do job.', '');
} else {
  lines.push('| Contexto | Usuário | Sessão (DBUS / XDG_RUNTIME_DIR / DISPLAY) | Daemon | API | Cofre trancado | fake-agent | Extras |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const file of probes) {
    let r;
    try {
      r = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch (error) {
      lines.push(`| ${file} | [N] JSON ilegível: ${cell(error.message)} | | | | | | |`);
      continue;
    }
    const env = r.context?.envPresent ?? {};
    const flag = (n) => (env[n] === true ? 'sim' : 'não');
    const d = r.steps?.daemon ?? {};
    lines.push(
      `| ${cell(r.label)} | ${cell(r.context?.user)} | ${flag('DBUS_SESSION_BUS_ADDRESS')} / ${flag('XDG_RUNTIME_DIR')} / ${flag('DISPLAY')} | ${cell(d.outcome)} | ${cell(d.http?.answered === true ? `HTTP ${d.http.status}` : d.http?.error)} | ${cell(d.vaultLockedNotice)} | ${cell(r.steps?.fakeAgent?.outcome)} | ${cell(r.steps?.extras?.outcome)} |`,
    );
  }
  lines.push('');
  for (const file of probes) {
    lines.push(`<details><summary>${file}</summary>`, '', '```json', readFileSync(join(dir, file), 'utf8').trim(), '```', '', '</details>', '');
  }
}

for (const file of files.filter((f) => f.endsWith('.txt'))) {
  const text = readFileSync(join(dir, file), 'utf8').trim().slice(0, 1500);
  if (text !== '') lines.push(`<details><summary>${file}</summary>`, '', '```', text, '```', '', '</details>', '');
}
console.log(lines.join('\n'));
