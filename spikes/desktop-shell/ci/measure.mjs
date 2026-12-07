// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): o driver da medicao de UMA casca (electron ou tauri) com a web atual.
//
//   node measure.mjs --shell electron --bin <exe> [--arg <a>]... --repo <raiz> --out <json>
//        [--idle 20] [--busy 60] [--settle 5] [--only keys,fidelity]
//
// Sobe o daemon real do repositorio (o harness do e2e da web: fake-agent, dados temporarios, so
// 127.0.0.1) atras do proxy de `bus.mjs`, abre a casca na URL com o codigo e mede, em ordem:
//   startup -> RSS ocioso -> RSS com a peca do fake-agent rodando (`#script:slow`, ~60 s) -> teclas
//   (Ctrl+N, W, T, Tab, K na janela) -> atalho global Ctrl+Alt+K com a janela escondida -> fechar
//   vai para a bandeja -> sair -> fidelidade (captura da tela cortada na janela, comparada com o
//   mockup pelo `comparePngs` de packages/web/fidelity). O que nao for possivel vira
//   `{ "unavailable": "<motivo>" }`; nada e inventado. O JSON sai sempre, mesmo com erro.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, platform as osPlatform, release, cpus, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { startBus } from './bus.mjs';
import { OS, captureScreen, killTree, measureTree, pidAlive, sendKeys } from './os.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = { arg: [], idle: 20, busy: 60, settle: 5, only: 'keys,fidelity' };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!flag.startsWith('--')) continue;
    const name = flag.slice(2);
    const value = argv[i + 1];
    i += 1;
    if (name === 'arg') out.arg.push(value);
    else if (['idle', 'busy', 'settle'].includes(name)) out[name] = Number(value);
    else out[name] = value;
  }
  for (const required of ['shell', 'bin', 'repo', 'out']) {
    if (!out[required]) throw new Error(`--${required} is required`);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
// One viewport for every system and shell: the 1024x768 screens (Windows, macOS) with the taskbar, the menu bar
// and the 8 px shadow offset of an undecorated Tauri window on Windows leave no room for 1024x700 [proposta].
const VIEW = { w: 1000, h: 640 };
const repo = resolve(args.repo);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${args.shell}: ${text}`);
const unavailable = (reason) => ({ unavailable: String(reason).slice(0, 400) });

/** No path with a user name, no e-mail, no token goes into the JSON. */
function scrub(text) {
  return String(text)
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, 'C:\\Users\\<user>')
    .replace(/\/(home|Users)\/[^/\s"']+/g, '/$1/<user>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    .replace(/code=[A-Za-z0-9_-]+/g, 'code=<code>')
    .replace(/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '<token>');
}

const webRequire = createRequire(join(repo, 'packages', 'web', 'package.json'));
const stat = (values) => {
  if (values.length === 0) return unavailable('no sample');
  const sorted = [...values].sort((a, b) => a - b);
  return { n: values.length, min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1], last: values[values.length - 1] };
};

const result = {
  shell: args.shell,
  os: OS,
  machine: { platform: osPlatform(), release: release(), cpus: cpus().length, totalMemBytes: totalmem(), node: process.version },
  startedAt: new Date().toISOString(),
  phases: {},
  notes: [],
};
if (args.arg.includes('--no-sandbox')) {
  result.notes.push('the shell ran with --no-sandbox (the CI runner has no SUID chrome-sandbox); a real install needs the sandbox helper or user namespaces [N]');
}
const outDir = dirname(resolve(args.out));
mkdirSync(outDir, { recursive: true });
const flush = () => writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);

async function phase(name, body) {
  log(`phase ${name}`);
  const began = Date.now();
  try {
    result.phases[name] = await body();
  } catch (error) {
    result.phases[name] = { error: scrub(error && error.stack ? error.stack : error).slice(0, 1500) };
    log(`phase ${name} failed: ${String(error && error.message ? error.message : error)}`);
  }
  if (result.phases[name] && typeof result.phases[name] === 'object') result.phases[name].tookMs = Date.now() - began;
  flush();
}

let harness;
let bus;
let session; // the running shell

async function launch(phaseName, url) {
  bus.resetShell();
  const mark = bus.mark();
  const logPath = join(outDir, `${args.shell}-${phaseName}.log`);
  const fd = openSync(logPath, 'w');
  const env = {
    ...process.env,
    OT_SPIKE_URL: url,
    OT_SPIKE_CTRL: bus.ctrl,
    OT_SPIKE_PHASE: phaseName,
    OT_SPIKE_W: String(VIEW.w),
    OT_SPIKE_H: String(VIEW.h),
  };
  const began = Date.now();
  const child = spawn(args.bin, args.arg, { env, stdio: ['ignore', fd, fd], windowsHide: false });
  closeSync(fd);
  const state = { child, pid: child.pid, mark, exited: undefined, logPath, began };
  child.on('exit', (code, signal) => {
    state.exited = { code, signal, at: Date.now() };
  });
  child.on('error', (error) => {
    state.exited = { code: -1, signal: String(error.message), at: Date.now() };
  });
  const started = await bus.waitFor((e) => e.source === 'shell' && e.ev === 'started', 90000, mark);
  const ready = await bus.waitFor((e) => e.source === 'page' && e.type === 'ready', 90000, mark);
  state.started = started;
  state.ready = ready;
  state.startMs = started ? started.t - began : undefined;
  state.readyMs = ready ? ready.t - began : undefined;
  state.pid = started?.pid ?? child.pid;
  session = state;
  return state;
}

async function finish(state, reason) {
  bus.shellCommand('quit');
  const deadline = Date.now() + 15000;
  while (!state.exited && Date.now() < deadline) await sleep(200);
  const clean = state.exited !== undefined;
  if (!clean) killTree(state.child.pid);
  await sleep(500);
  session = undefined;
  return { reason, exitedByItself: clean, exit: state.exited ? { code: state.exited.code, signal: state.exited.signal } : null };
}

const webkitServices = args.shell === 'tauri' && OS === 'macos' ? /com\.apple\.WebKit\./ : undefined;
const tree = (state) => measureTree(state.pid, webkitServices);

async function sampleFor(state, seconds, label) {
  const samples = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const began = Date.now();
    samples.push(tree(state));
    await sleep(Math.max(0, 2000 - (Date.now() - began)));
  }
  const total = samples.map((s) => s.rss + (s.rssSystemServices ?? 0));
  const out = {
    label,
    seconds,
    rssBytes: stat(total),
    ownRssBytes: stat(samples.map((s) => s.rss)),
    processes: stat(samples.map((s) => s.processes)),
    processNames: samples[samples.length - 1]?.names,
  };
  if (OS === 'linux') out.pssBytes = stat(samples.map((s) => s.pss ?? 0));
  if (OS === 'windows') out.privateBytes = stat(samples.map((s) => s.private ?? 0));
  if (webkitServices) out.systemServicesRssBytes = stat(samples.map((s) => s.rssSystemServices));
  return out;
}

// ---- the 60 s piece of the fake agent: a direct session whose agent streams chunks for ~60 s ----
async function startPiece(seconds) {
  const token = readFileSync(join(harness.dataDir, 'api-token'), 'utf8').trim();
  const call = async (method, path, body) => {
    const reply = await fetch(`${harness.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await reply.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 200) };
    }
    return { status: reply.status, json };
  };
  const opened = await call('POST', `/v1/scenarios/${harness.scenarioId}/direct`, { workspace: 'readonly' });
  if (opened.status !== 200) throw new Error(`open direct session: ${String(opened.status)} ${scrub(JSON.stringify(opened.json)).slice(0, 300)}`);
  const id = opened.json.session?.id;
  if (!id) throw new Error(`the open answer has no session id: ${scrub(JSON.stringify(opened.json)).slice(0, 200)}`);
  const intervalMs = 400;
  const chunks = Math.round((seconds * 1000) / intervalMs);
  const sent = await call('POST', `/v1/direct/${id}/messages`, { text: `#script:slow {"chunks":${String(chunks)},"intervalMs":${String(intervalMs)}}` });
  if (sent.status >= 300) throw new Error(`send message: ${String(sent.status)} ${scrub(JSON.stringify(sent.json)).slice(0, 300)}`);
  return { id, chunks, intervalMs, call };
}

// ---- keys ----
const keyMatches = (event, combo) => {
  const parts = combo.split('+');
  const key = parts[parts.length - 1];
  const named = key === 'tab' ? 'tab' : key;
  return String(event.key).toLowerCase() === named && event.ctrl === parts.includes('ctrl') && event.alt === parts.includes('alt');
};

async function testKeys(state) {
  const out = { combos: {} };
  for (const combo of ['ctrl+n', 'ctrl+w', 'ctrl+t', 'ctrl+tab', 'ctrl+k']) {
    const mark = bus.mark();
    const sent = sendKeys(combo, state.pid);
    if (!sent.ok) {
      out.combos[combo] = unavailable(sent.reason);
      continue;
    }
    const injection = sent.note ?? null;
    await sleep(1800);
    const events = bus.since(mark);
    const page = events.find((e) => e.source === 'page' && e.type === 'key' && keyMatches(e, combo));
    const menu = events.find((e) => e.source === 'shell' && e.ev === 'menu' && e.id === combo);
    out.combos[combo] = {
      reachedPage: Boolean(page),
      defaultPreventedByPage: page ? page.defaultPrevented : null,
      menuAcceleratorFired: Boolean(menu),
      ...(injection ? { injection } : {}),
    };
  }
  const stray = bus.since(state.mark, (e) => e.source === 'page' && e.type === 'key').length;
  out.pageKeyEventsInTotal = stray;
  return out;
}

async function testGlobalAndTray(state) {
  const out = {};
  const registered = bus.since(state.mark, (e) => e.source === 'shell' && e.ev === 'registered')[0];
  const tray = bus.since(state.mark, (e) => e.source === 'shell' && e.ev === 'tray')[0];
  out.registration = registered ? { ok: registered.ok, error: registered.error ?? null } : unavailable('the shell did not report the registration');
  out.tray = tray ? { status: tray.status, error: tray.error ?? null } : unavailable('the shell did not report the tray');

  // The window hidden (what "closed to the tray" looks like), then the global shortcut.
  let mark = bus.mark();
  bus.shellCommand('hide');
  const hidden = await bus.waitFor((e) => e.source === 'shell' && e.ev === 'hidden', 10000, mark);
  out.hidden = Boolean(hidden) && hidden.visible === false;
  mark = bus.mark();
  const sent = sendKeys('ctrl+alt+k', state.pid);
  if (!sent.ok) {
    out.globalShortcutFiredWindowHidden = unavailable(sent.reason);
  } else {
    const fired = await bus.waitFor((e) => e.source === 'shell' && e.ev === 'global', 5000, mark);
    out.globalShortcutFiredWindowHidden = fired
      ? { fired: true, windowVisibleAtTheTime: fired.visible }
      : { fired: false, note: 'no event in 5 s (registered: ' + String(out.registration.ok) + ')' };
  }

  // Closing the window sends it to the tray: the process stays, and so does its memory.
  mark = bus.mark();
  bus.shellCommand('show');
  await bus.waitFor((e) => e.source === 'shell' && e.ev === 'shown', 10000, mark);
  await sleep(500);
  mark = bus.mark();
  bus.shellCommand('close');
  const closed = await bus.waitFor((e) => e.source === 'shell' && e.ev === 'closed-to-tray', 10000, mark);
  await sleep(1500);
  out.closeGoesToTray = {
    eventSeen: Boolean(closed),
    windowVisibleAfter: closed ? closed.visible : null,
    processAlive: pidAlive(state.pid),
    rssAfterCloseBytes: tree(state).rss + (tree(state).rssSystemServices ?? 0),
  };
  return out;
}

// ---- fidelity ----
async function fidelity(state, webOrigin) {
  const fidelityDir = join(outDir, `fidelity-${args.shell}`);
  mkdirSync(fidelityDir, { recursive: true });
  const { comparePngs } = await import(pathToFileURL(join(repo, 'packages/web/fidelity/compare.ts')).href);
  const { loadFidelityConfig, SCREENS } = await import(pathToFileURL(join(repo, 'packages/web/fidelity/fidelity.config.ts')).href);
  const { serveFolder } = await import(pathToFileURL(join(repo, 'packages/web/fidelity/serve.ts')).href);
  const config = loadFidelityConfig();
  const { PNG } = webRequire('pngjs');
  const { chromium } = webRequire('playwright-core');
  const wanted = ['shell', 'settings', 'shortcuts'].map((id) => SCREENS.find((screen) => screen.id === id)).filter(Boolean);
  const width = VIEW.w;
  const height = VIEW.h;
  const out = {
    viewport: `${String(width)}x${String(height)}`,
    threshold: config.threshold,
    pixelTolerance: config.pixelTolerance,
    note: 'same limit as packages/web/fidelity (threshold, pixelTolerance); viewport 1000x640 instead of 1024x900 so the window fits the 1024x768 screens of the Windows and macOS runners',
    screens: {},
  };

  // The references, in the Chromium of Playwright, as `pnpm --filter @otheater/web fidelity` does.
  const mockupServer = await serveFolder(join(repo, 'docs/framework-ideas/mockup'));
  const webServer = await serveFolder(join(repo, 'packages/web/dist'));
  const browser = await chromium.launch({ headless: true, args: config.textAntialias === 'grayscale' ? ['--disable-lcd-text'] : [] });
  const STILL = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
  const reference = async (url, tab) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'reduce', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    try {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForSelector('.app .wtab.on');
      await page.addStyleTag({ content: STILL });
      if (tab !== undefined) {
        const button = page.locator(`.wtab[data-tab="${tab}"]`);
        if ((await button.count()) === 0) {
          await page.click('#menu-add > .ib');
          await page.click(`#menu-pop [data-open="${tab}"]`);
        } else {
          await button.click();
        }
        await page.waitForSelector(`.wtab.on[data-tab="${tab}"]`);
      }
      await page.evaluate(async () => {
        await document.fonts.ready;
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(150);
      return await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' });
    } finally {
      await context.close();
    }
  };

  const dpr = state.ready?.dpr;
  const compare = (a, b) => {
    const r = comparePngs(a, b, config.pixelTolerance);
    if ('sizeMismatch' in r) return { sizeMismatch: r.sizeMismatch };
    return { different: r.different, fraction: r.fraction, withinThreshold: r.fraction <= config.threshold, where: r.where };
  };
  try {
    for (const screen of wanted) {
      const row = {};
      out.screens[screen.id] = row;
      try {
        const refMockup = await reference(`${mockupServer.origin}/app.html`, screen.mockupTab);
        const refWeb = await reference(`${webServer.origin}/?data=sample`, screen.webTab);
        writeFileSync(join(fidelityDir, `${screen.id}.ref-mockup.png`), refMockup);
        writeFileSync(join(fidelityDir, `${screen.id}.ref-web.png`), refWeb);
        row.referenceWebVsMockup = compare(refMockup, refWeb);

        if (dpr !== 1) {
          row.shell = unavailable(`the page reports devicePixelRatio ${String(dpr)}: the OS capture would not be 1:1`);
          continue;
        }
        const done = await bus.pageCommand('screen', { tab: screen.webTab });
        if (!done.ok) {
          row.shell = unavailable(`the page could not be prepared: ${done.error}`);
          continue;
        }
        out.pageGeometry = { innerWidth: done.innerWidth, innerHeight: done.innerHeight, screen: `${String(done.screenW)}x${String(done.screenH)} (available ${String(done.availW)}x${String(done.availH)})` };
        if (done.innerWidth !== width || done.innerHeight !== height) {
          row.shell = unavailable(`the page viewport is ${String(done.innerWidth)}x${String(done.innerHeight)}, not ${String(width)}x${String(height)} (the OS or the shell resized the window)`);
          continue;
        }
        let mark = bus.mark();
        bus.shellCommand('rect');
        const rect = await bus.waitFor((e) => e.source === 'shell' && e.ev === 'rect' && e.w !== undefined, 8000, mark);
        if (!rect) {
          row.shell = unavailable('the shell did not report the rectangle of the window');
          continue;
        }
        await sleep(600);
        const full = join(fidelityDir, `${screen.id}.screen.png`);
        const shot = captureScreen(full);
        if (!shot.ok) {
          row.shell = unavailable(shot.reason);
          continue;
        }
        const screenPng = PNG.sync.read(readFileSync(full));
        const cropped = new PNG({ width: rect.w, height: rect.h });
        if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > screenPng.width || rect.y + rect.h > screenPng.height) {
          row.shell = unavailable(`the window (${String(rect.x)},${String(rect.y)} ${String(rect.w)}x${String(rect.h)}) is not inside the screen capture (${String(screenPng.width)}x${String(screenPng.height)})`);
          continue;
        }
        PNG.bitblt(screenPng, cropped, rect.x, rect.y, rect.w, rect.h, 0, 0);
        rmSync(full, { force: true });
        const buffer = PNG.sync.write(cropped);
        writeFileSync(join(fidelityDir, `${screen.id}.shell.png`), buffer);
        const first = cropped.data.subarray(0, 4);
        let flat = true;
        for (let i = 4; i < cropped.data.length && flat; i += 4) {
          if (cropped.data[i] !== first[0] || cropped.data[i + 1] !== first[1] || cropped.data[i + 2] !== first[2]) flat = false;
        }
        if (flat) {
          row.shell = unavailable('the capture is a single flat color (no screen access, or the window was not painted)');
          continue;
        }
        row.shellRect = { x: rect.x, y: rect.y, w: rect.w, h: rect.h, scale: rect.scale };
        row.shellWebVsMockup = compare(refMockup, buffer);
        row.shellWebVsReferenceWeb = compare(refWeb, buffer);
      } catch (error) {
        row.error = scrub(error && error.message ? error.message : error).slice(0, 500);
      }
    }
  } finally {
    await browser.close();
    await mockupServer.close();
    await webServer.close();
  }
  return out;
}

// ---- main ----
async function main() {
  log(`os=${OS} node=${process.version} bin=${scrub(args.bin)}`);
  const { startHarness } = await import(pathToFileURL(join(repo, 'packages/web/e2e/daemon-harness.ts')).href);
  harness = await startHarness({
    openChat: true,
    prepare: async (h) => {
      await h.daemon.store.profiles.create({ client: 'fake', name: 'one', kind: 'token_plan', provider: 'fake', dir: join(h.dataDir, 'profiles-of-the-test', 'one'), secretRef: null });
    },
  });
  const target = harness.url;
  bus = await startBus({ target, mockupRoot: join(repo, 'docs', 'framework-ideas', 'mockup') });
  log(`daemon ${target}, proxy ${bus.origin}`);
  const only = new Set(args.only.split(','));

  const loginUrl = new URL(await harness.loginUrl());
  const webUrl = `${bus.origin}${loginUrl.pathname}${loginUrl.search}`;

  await phase('session', async () => {
    const state = await launch('keys', webUrl);
    const out = {
      startedEvent: state.started ? { pid: state.started.pid, version: state.started.version, chrome: state.started.chrome ?? null, webview: state.started.webview ?? null, sessionType: state.started.sessionType } : unavailable('the shell never reported "started" (see the log)'),
      pageReady: state.ready ? { dpr: state.ready.dpr, innerWidth: state.ready.innerWidth, innerHeight: state.ready.innerHeight, screen: `${String(state.ready.screenW)}x${String(state.ready.screenH)} (available ${String(state.ready.availW)}x${String(state.ready.availH)})`, userAgent: scrub(state.ready.userAgent) } : unavailable('the page never reported "ready"'),
      startupMs: { toShellStarted: state.startMs ?? null, toPageReady: state.readyMs ?? null },
      exitedEarly: state.exited ? { code: state.exited.code, signal: state.exited.signal } : null,
    };
    if (!state.started || state.exited) {
      out.logTail = scrub(readFileSync(state.logPath, 'utf8').slice(-1500));
      if (!state.exited) killTree(state.child.pid);
      throw Object.assign(new Error('the shell did not start'), { partial: out });
    }
    result.phases.session = out;
    flush();

    await sleep(args.settle * 1000);
    result.phases.idle = await sampleFor(state, args.idle, 'idle (the page loaded and logged in, no activity)');
    flush();

    // The piece of the fake agent, ~60 s, with the page open on the chat.
    const streamBefore = { ...bus.stats };
    const piece = await startPiece(args.busy).catch((error) => ({ error: scrub(error.message) }));
    if (piece.error) {
      result.phases.busy = { error: piece.error };
    } else {
      const midState = await sleep(3000).then(() => piece.call('GET', `/v1/direct/${piece.id}`)).then((r) => r.json?.state ?? null).catch(() => null);
      result.phases.busy = await sampleFor(state, args.busy - 3, `with the fake-agent piece (#script:slow, ${String(piece.chunks)} chunks every ${String(piece.intervalMs)} ms)`);
      result.phases.busy.eventStreamDuringThePiece = {
        sseChunks: bus.stats.sseChunks - streamBefore.sseChunks,
        sseBytes: bus.stats.sseBytes - streamBefore.sseBytes,
        webSocketBytes: bus.stats.wsBytes - streamBefore.wsBytes,
        note: 'bytes that crossed the local proxy: the event stream of the daemon (SSE over fetch) and any WebSocket',
      };
      result.phases.busy.pageBeats = bus.since(state.mark, (e) => e.source === 'page' && e.type === 'beat').length;
      const snapshot = await piece.call('GET', `/v1/direct/${piece.id}`).catch(() => undefined);
      result.phases.busy.directSessionStateAfter3s = midState;
      result.phases.busy.directSessionState = snapshot?.json?.state ?? null;
    }
    flush();

    if (only.has('keys')) {
      result.phases.keys = await testKeys(state);
      flush();
      result.phases.globalAndTray = await testGlobalAndTray(state);
      flush();
    }
    out.finish = await finish(state, 'end of the session phases');
    return out;
  }).then(() => undefined);
  if (result.phases.session?.error && session) await finish(session, 'error').catch(() => undefined);

  if (only.has('fidelity')) {
    await phase('fidelity', async () => {
      const state = await launch('fidelity', `${bus.origin}/?data=sample`);
      if (!state.started || !state.ready) {
        if (!state.exited) killTree(state.child.pid);
        throw new Error('the shell did not open the page in the fidelity phase');
      }
      await sleep(1500);
      try {
        return await fidelity(state, bus.origin);
      } finally {
        await finish(state, 'end of the fidelity phase').catch(() => undefined);
      }
    });
  }
}

try {
  await main();
} catch (error) {
  result.fatal = scrub(error && error.stack ? error.stack : error).slice(0, 2000);
  log(`fatal: ${String(error && error.message ? error.message : error)}`);
  process.exitCode = 1;
} finally {
  if (session) killTree(session.child.pid);
  result.finishedAt = new Date().toISOString();
  flush();
  try {
    await bus?.close();
    await harness?.stop();
  } catch {
    // Best effort.
  }
}
process.exit(process.exitCode ?? 0);
