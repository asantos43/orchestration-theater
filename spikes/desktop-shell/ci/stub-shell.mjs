// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): so para ensaiar o driver na maquina local, sem Electron nem Tauri.
// Faz o papel de uma casca com o Chromium headless do Playwright: abre `OT_SPIKE_URL`, conta os eventos
// pelo mesmo protocolo (`started`, `ready`, `rect`, `hidden`...) e atende os comandos. Nao e usado na CI.
// Uso: node stub-shell.mjs <raiz do repositorio>   (com as variaveis OT_SPIKE_* do driver)
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const repo = process.argv[2];
const require = createRequire(join(repo, 'packages', 'web', 'package.json'));
const { chromium } = require('playwright-core');
const URL_ = process.env.OT_SPIKE_URL;
const CTRL = process.env.OT_SPIKE_CTRL;
const W = Number(process.env.OT_SPIKE_W ?? 1024);
const H = Number(process.env.OT_SPIKE_H ?? 700);
const screenFile = process.env.OT_SPIKE_STUB_SCREEN;

const report = (event) =>
  fetch(`${CTRL}/event`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: 'shell', shell: 'stub', t: Date.now(), ...event }) }).catch(() => undefined);

const browser = await chromium.launch({ headless: true, args: ['--disable-lcd-text'] });
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'reduce', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
const page = await context.newPage();
let visible = true;
await page.goto(URL_, { waitUntil: 'load' });
await report({ ev: 'started', pid: process.pid, version: 'stub', sessionType: 'stub' });
await report({ ev: 'registered', id: 'ctrl+alt+k', ok: false, error: 'stub: no global shortcut' });
await report({ ev: 'tray', status: 'error', error: 'stub: no tray' });

let after = 0;
for (;;) {
  const reply = await fetch(`${CTRL}/cmd?after=${String(after)}`).then((r) => r.text()).catch(() => '');
  if (!reply) continue;
  const [n, cmd] = reply.split(' ');
  after = Number(n);
  if (cmd === 'hide') {
    visible = false;
    await report({ ev: 'hidden', visible });
  } else if (cmd === 'show') {
    visible = true;
    await report({ ev: 'shown', visible });
  } else if (cmd === 'close') {
    visible = false;
    await report({ ev: 'closed-to-tray', visible });
  } else if (cmd === 'rect') {
    if (screenFile) writeFileSync(screenFile, await page.screenshot({ type: 'png' }));
    await report({ ev: 'rect', x: 0, y: 0, w: W, h: H, scale: 1 });
  } else if (cmd === 'quit') {
    await report({ ev: 'quit' });
    await browser.close();
    process.exit(0);
  }
}
