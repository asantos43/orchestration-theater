// SPDX-License-Identifier: MPL-2.0
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { startHarness, type Harness } from '../../web/e2e/daemon-harness.ts';

/*
 * The e2e of the desktop app (Phase 13, P9): the REAL app (Electron 45, `dist/electron/main.js`) in a
 * real window, driven by `_electron` of `playwright-core`, against the REAL daemon of the web
 * acceptance e2e (`packages/web/e2e/daemon-harness.ts`: in this process, the fake agent as every
 * role, a temporary data folder, loopback only). No real client, no login and no network beyond
 * 127.0.0.1.
 *
 * Run it with `pnpm --filter @otheater/desktop e2e`, after `pnpm build`,
 * `pnpm --filter @otheater/web build` and `pnpm --filter @otheater/desktop fetch-electron`; on Linux
 * without a display, `xvfb-run -a pnpm --filter @otheater/desktop e2e`, and `OT_DESKTOP_NO_SANDBOX=1`
 * where the sandbox of Chromium has no `chrome-sandbox` with the setuid bit (the CI sets both). The
 * exit code is 1 when a section fails and 2 when the e2e cannot start.
 *
 * How the app finds the daemon: like `pnpm --filter @otheater/desktop dev`. `OT_DESKTOP_WORKSPACE`
 * makes it run `node packages/daemon/dist/cli.js`, and `OT_DATA_DIR` points that `ot` at the data
 * folder of the daemon of the harness, so `ot web --json --surface desktop` returns the address
 * (and a one-use code) of that daemon, as it does for a person. The settings come from the
 * `config.yaml` of the harness (`app.desktop.*`, `app.quick_chat.*`, `ui.locale`). The profile of
 * Electron is a temporary folder (`--user-data-dir`): the state file, the lock of the single
 * instance and the first-run mark are never the ones of the machine.
 *
 * What it covers, and what each way of acting on the app really exercises:
 *
 * - The N39 actions, by KEY and by PALETTE (the `claude` preset; `Control`, `Meta` on macOS; the keys
 *   go to the page of the window, as for a person at the keyboard): `layout.toggleSidebar` (Ctrl+B),
 *   `layout.togglePanel` (Ctrl+.), `palette.open` (Ctrl+K), `tabs.open.settings` (Ctrl+,). The palette
 *   runs `layout.toggleSidebar` through its row. The same action also goes through the NATIVE MENU
 *   (the item of the View menu: the app sends the key of the item to the page) and `help.about` goes
 *   through the menu of the app. The rest of the registry is covered by the web e2e
 *   (`packages/web/e2e/shortcuts.ts`, one test per shortcut); here only what the shell adds.
 * - The keys a browser keeps for itself (the acceptance criterion of Phase 13, section `browser-keys`):
 *   Ctrl+T opens the menu of new tabs, Ctrl+W closes the tab and the window stays (no
 *   `desktop.closed_to_tray`, no quit), Ctrl+N opens the dialog of a new scenario, Ctrl+Tab and
 *   Ctrl+Shift+Tab step to the next and the previous scenario (a second one is made through the
 *   daemon when the side bar has one only). On macOS `Ctrl` becomes `Cmd` (`MOD`) in the first three
 *   and stays `Ctrl` in the two Tab keys (`claudeMacCombo`).
 * - The QUICK CHAT (P6, P6c): the global shortcut (`Ctrl+Alt+K`) opens the window, a message is typed
 *   and sent with Enter, and the receipt is the proof: the page waits for the `message_accepted` frame
 *   of the daemon and only then tells the app, which writes `desktop.quick_chat.sent` (with the new
 *   scenario and without the text) and hides the window. The tray item opens it again, and Esc closes it.
 *   It also opens with the app only in the tray (the main window hidden after `closed_to_tray`): the
 *   shortcut shows the quick window and leaves the main one hidden, a message goes through, Esc hides it.
 * - The ABOUT window (P12): it opens from the menu (`help.about`) and from the tray, and closes with
 *   Esc and with its own button.
 * - CLOSING the window with the piece running (P5, P10): `app.desktop.close: tray` hides the window
 *   and the app keeps running (`desktop.closed_to_tray`), and the tray menu brings the window back and
 *   quits; with no tray (the system could not make one: `desktop.tray_unavailable`), or with
 *   `close: quit`, closing the window quits the app (`desktop.quit`). Three runs: `close: tray` (the
 *   runners of the CI all have a tray, so it must take the tray branch), `close: quit`, and
 *   `close: tray` with no tray (P9c: the hook makes the creation of the tray fail, see below, and the
 *   run checks the event and the quit).
 * - THE PIECE GOES ON (P10, the acceptance criterion of Phase 13: closing the window does not
 *   interrupt the piece). Before each close a real piece is started in the daemon of the harness
 *   (`producer.send`, as the chat of the web does) with the fake agent as Actor: `#ot-play write alpha
 *   #actor-answer:alpha=ok`, whose Actor waits about 15 s (`FAKE_AGENT_ANSWER_MS`) for a relayed
 *   question that never comes, and then finishes its work. The run waits for the attempt to be
 *   `executing`, closes the window, and afterwards (with the window hidden, and, with `quit`, once the
 *   process of the app is gone) checks that the attempt and the play were not cancelled, failed,
 *   timed out or interrupted, and that the piece still advances: the attempt reaches `completed` and
 *   the play has events with an id above the one the log had when the close was asked. The daemon of
 *   the harness lives in the process of the e2e, not in the app, so this proves the app does not stop
 *   or touch the piece on a close or a quit; it does not prove a daemon the app started would survive.
 *
 * What it cannot do, and how it gets around it. Playwright sends keys to a window, never to the
 * operating system, and it cannot click what the system draws (the tray icon, the menu bar). So
 * `e2e/main-hook.cjs`, loaded in the main process before the app, keeps the callback of every
 * `globalShortcut.register` and the menus `Menu.buildFromTemplate` builds, and this file runs them:
 * the callback of the shortcut, the `click` of the item of the tray menu or of the menu of the app.
 * That is the code the system would have run. What stays untested here, by design: that the system
 * delivers the global key to Electron (a keyboard that does not exist on CI), that the tray icon is
 * drawn, and the look of the windows (the web has its own fidelity check).
 *
 * Linux CI. Under `xvfb-run` there is no session bus and no tray host, yet the runs of the CI so far
 * made a tray there (the icon is created and nobody sees it), like Windows and macOS (the
 * notification area, the menu bar). So the run with a tray requires the tray branch, and the branch
 * with no tray is tried on purpose: `OT_E2E_NO_TRAY=1`, which only this file sets, tells the hook to
 * make the tray fail the way a system with no notification area would.
 */

const PACKAGE_ROOT = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');
const HOOK = join(PACKAGE_ROOT, 'e2e', 'main-hook.cjs');
const OUT_DIR = process.env.OT_E2E_OUT ?? join(PACKAGE_ROOT, 'e2e-out');
/** `Control` on Linux and Windows, `Meta` (Command) on macOS: the modifier of the `claude` preset. */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
/** The accelerator the menu shows for `Ctrl+B` on this system. */
const SIDEBAR_ACCELERATOR = process.platform === 'darwin' ? 'Command+B' : 'Ctrl+B';

type ElectronModule = typeof import('electron');

/** What `e2e/main-hook.cjs` keeps in the main process. */
interface HookItem {
  readonly path: string[];
  readonly label: string;
  readonly item: { click(): void; readonly accelerator?: string | null };
}
interface HookState {
  readonly shortcuts: { accelerator: string; ok: boolean; callback: () => void }[];
  readonly errors: string[];
  /** How many times the hook made the creation of the tray fail (only with `OT_E2E_NO_TRAY=1`). */
  readonly trayFailures: number;
  flatten(menu: unknown): HookItem[];
  trayMenu(): unknown;
}

interface DaemonEvent {
  readonly id: number;
  readonly type: string;
  readonly payload: unknown;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

// ---- The app --------------------------------------------------------------------------------

/** One running app with its daemon. */
interface Running {
  readonly harness: Harness;
  readonly app: ElectronApplication;
  readonly main: Page;
  /** The standard output and error of the app, for the report of a failure. */
  readonly output: string[];
  /** True once the process of the app is gone. */
  readonly exited: () => boolean;
  readonly profile: string;
}

/** The path of the binary that `pnpm --filter @otheater/desktop fetch-electron` downloaded. */
function electronBinary(): string {
  const require = createRequire(import.meta.url);
  let path: unknown;
  try {
    // The `electron` package exports the path of the binary and throws when it was never downloaded.
    path = require('electron');
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} (run "pnpm --filter @otheater/desktop fetch-electron")`,
      { cause: error },
    );
  }
  if (typeof path !== 'string') throw new Error('the package electron gave no path of the binary');
  return path;
}

/** The preloads of the quick chat and of the About window are CommonJS: `tsc` does not make them (see `scripts/dev.mjs`). */
async function buildPreloads(): Promise<void> {
  for (const preload of ['quick-preload', 'about-preload']) {
    await build({
      entryPoints: [join(PACKAGE_ROOT, 'src', 'electron', `${preload}.ts`)],
      outfile: join(PACKAGE_ROOT, 'dist', 'electron', `${preload}.cjs`),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      logLevel: 'warning',
    });
  }
}

/** The settings of the app, as the YAML the harness gives the daemon. [proposta] Names of the keys are the daemon's. */
function configFor(close: 'tray' | 'quit'): string {
  return `
ui:
  locale: en
app:
  desktop:
    close: ${close}
    about:
      splash: off
      splash_min: 0
  quick_chat:
    shortcut: Ctrl+Alt+K
    target: new_chat
`;
}

/**
 * `noTray` sets `OT_E2E_NO_TRAY=1` for this one app: the hook makes the creation of the tray fail,
 * as on a system with no notification area (the runners of the CI all have one).
 */
async function launch(close: 'tray' | 'quit', noTray = false): Promise<Running> {
  const harness = await startHarness({ extra: configFor(close), openChat: true });
  let app: ElectronApplication | undefined;
  let profile: string | undefined;
  try {
    profile = await mkdtemp(join(tmpdir(), 'otheater-desktop-e2e-'));
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined && name !== 'ELECTRON_RUN_AS_NODE') env[name] = value;
    }
    if (noTray) env.OT_E2E_NO_TRAY = '1';
    else delete env.OT_E2E_NO_TRAY;
    env.OT_DESKTOP_WORKSPACE = REPO_ROOT;
    env.OT_DESKTOP_NODE = process.execPath;
    env.OT_DESKTOP_LOCALES = join(REPO_ROOT, 'locales');
    env.OT_DATA_DIR = harness.dataDir;
    const args = [
      // [N] The sandbox of Chromium on Linux needs `chrome-sandbox` with the setuid bit; the CI image has none.
      ...(process.platform === 'linux' || process.env.OT_DESKTOP_NO_SANDBOX === '1'
        ? ['--no-sandbox']
        : []),
      `--user-data-dir=${profile}`,
      '-r',
      HOOK,
      PACKAGE_ROOT,
    ];
    app = await electron.launch({
      executablePath: electronBinary(),
      args,
      cwd: PACKAGE_ROOT,
      env,
      timeout: 90_000,
    });
    const output: string[] = [];
    const keep = (chunk: unknown): void => {
      output.push(String(chunk).trimEnd());
    };
    app.process().stdout?.on('data', keep);
    app.process().stderr?.on('data', keep);
    let gone = false;
    app.on('close', () => {
      gone = true;
    });
    const main = await app.firstWindow({ timeout: 90_000 });
    return { harness, app, main, output, exited: () => gone, profile };
  } catch (error) {
    await app?.close().catch(() => undefined);
    await harness.stop().catch(() => undefined);
    if (profile !== undefined)
      await rm(profile, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

async function dispose(running: Running): Promise<void> {
  await running.app.close().catch(() => undefined);
  await running.harness.stop().catch(() => undefined);
  await rm(running.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
    () => undefined,
  );
}

// ---- Helpers --------------------------------------------------------------------------------

/** The events of the log of a type, newest last. */
const eventsOf = (running: Running, type: string): Promise<readonly DaemonEvent[]> =>
  running.harness.events(type);

/** Waits for an event of the type with an id above `after`. */
function waitEvent(
  running: Running,
  type: string,
  after = 0,
  timeoutMs = 60_000,
): Promise<DaemonEvent> {
  return running.harness.waitFor(
    `the event ${type}`,
    async () => (await eventsOf(running, type)).find((event) => event.id > after),
    timeoutMs,
  );
}

/** The id of the last event of the log, to tell what happened after a point. */
async function lastEventId(running: Running): Promise<number> {
  const all = await running.harness.daemon.store.events.readFrom(0, 100_000);
  return all.reduce((top, event) => Math.max(top, event.id), 0);
}

/** The data of the events `desktop.*` of the run, for a failure report. */
async function desktopEvents(running: Running): Promise<string> {
  const all = await running.harness.daemon.store.events.readFrom(0, 100_000);
  return all
    .filter((event) => event.type.startsWith('desktop.'))
    .map((event) => `${String(event.id)} ${event.type} ${JSON.stringify(event.payload)}`)
    .join('\n');
}

interface WindowState {
  readonly kind: 'main' | 'quick' | 'about';
  readonly visible: boolean;
}

/** The windows the app holds, with their kind and whether they are on screen (asked of the main process). */
function windowStates(running: Running): Promise<WindowState[]> {
  return running.app.evaluate(({ BrowserWindow }: ElectronModule) =>
    BrowserWindow.getAllWindows()
      .filter((window) => !window.isDestroyed())
      .map((window): WindowState => {
        let hash = '';
        try {
          hash = new URL(window.webContents.getURL()).hash;
        } catch {
          // A window with no address yet is the main one, still loading.
        }
        return {
          kind: hash.startsWith('#/quick')
            ? 'quick'
            : hash.startsWith('#/about')
              ? 'about'
              : 'main',
          visible: window.isVisible(),
        };
      }),
  );
}

async function isShown(running: Running, kind: WindowState['kind']): Promise<boolean> {
  return (await windowStates(running)).some((state) => state.kind === kind && state.visible);
}

/** Waits until a window of the kind is shown (or hidden: `shown` false). */
function waitShown(running: Running, kind: WindowState['kind'], shown: boolean): Promise<boolean> {
  return running.harness.waitFor(
    `the ${kind} window ${shown ? 'shown' : 'hidden'}`,
    async () => (await isShown(running, kind)) === shown || undefined,
    20_000,
  );
}

/** The page of the window whose address has this hash (`#/quick`, `#/about`). */
async function pageOf(running: Running, hash: string): Promise<Page> {
  return running.harness.waitFor(
    `the page ${hash}`,
    () => Promise.resolve(running.app.windows().find((page) => page.url().includes(hash))),
    30_000,
  );
}

function waitPageClosed(running: Running, hash: string): Promise<boolean> {
  return running.harness.waitFor(
    `the page ${hash} closed`,
    () =>
      Promise.resolve(
        !running.app.windows().some((page) => page.url().includes(hash)) || undefined,
      ),
    20_000,
  );
}

/** The shortcut the app registered with the system (the hook keeps its callback). */
async function registeredShortcuts(
  running: Running,
): Promise<{ accelerator: string; ok: boolean }[]> {
  return running.app.evaluate(() => {
    const hook = (globalThis as unknown as { __otE2e: HookState }).__otE2e;
    return hook.shortcuts.map(({ accelerator, ok }) => ({ accelerator, ok }));
  });
}

/** Presses the global shortcut as the system would: runs the callback the app registered. */
async function pressGlobalShortcut(running: Running, accelerator: string): Promise<void> {
  const found = await running.app.evaluate((_electron: ElectronModule, wanted: string) => {
    const hook = (globalThis as unknown as { __otE2e: HookState }).__otE2e;
    const shortcut = hook.shortcuts.find((entry) => entry.accelerator === wanted);
    if (shortcut === undefined) return false;
    shortcut.callback();
    return true;
  }, accelerator);
  assert.ok(found, `the app did not register ${accelerator}`);
}

/** The labels of the items of the tray menu, or `undefined` when the app made no tray menu. */
async function trayLabels(running: Running): Promise<string[] | undefined> {
  return running.app.evaluate(() => {
    const hook = (globalThis as unknown as { __otE2e: HookState }).__otE2e;
    const menu = hook.trayMenu();
    return menu === undefined ? undefined : hook.flatten(menu).map(({ label }) => label);
  });
}

/** Clicks an item of the tray menu, as the person would from the icon. */
async function clickTrayItem(running: Running, label: string): Promise<void> {
  const clicked = await running.app.evaluate((_electron: ElectronModule, wanted: string) => {
    const hook = (globalThis as unknown as { __otE2e: HookState }).__otE2e;
    const menu = hook.trayMenu();
    const found =
      menu === undefined ? undefined : hook.flatten(menu).find((x) => x.label === wanted);
    if (found === undefined) return false;
    found.item.click();
    return true;
  }, label);
  assert.ok(clicked, `the tray menu has no item "${label}"`);
}

interface MenuWanted {
  /** A regular expression (source) for the label, or the accelerator Electron shows. */
  readonly label: string;
  readonly accelerator?: string;
}

/** Every item of the menu of the app: the path of its labels and its accelerator (for a failure report). */
async function menuDump(running: Running): Promise<string[]> {
  return running.app.evaluate(({ Menu }: ElectronModule) => {
    const hook = (globalThis as unknown as { __otE2e: HookState }).__otE2e;
    return hook
      .flatten(Menu.getApplicationMenu())
      .map(({ path, item }) => `${path.join(' > ')} [${item.accelerator ?? ''}]`);
  });
}

/** Clicks an item of the menu of the app (the menu bar the system draws, which Playwright cannot reach). */
async function clickMenuItem(running: Running, wanted: MenuWanted): Promise<string> {
  const path = await running.app.evaluate(({ Menu }: ElectronModule, what: MenuWanted) => {
    const hook = (globalThis as unknown as { __otE2e: HookState }).__otE2e;
    const label = new RegExp(what.label, 'i');
    const found = hook
      .flatten(Menu.getApplicationMenu())
      .find(
        ({ item, label: text }) =>
          text !== '' &&
          (item.accelerator === what.accelerator ||
            (what.accelerator === undefined && label.test(text))),
      );
    if (found === undefined) return undefined;
    found.item.click();
    return found.path.join(' > ');
  }, wanted);
  if (path === undefined) {
    throw new Error(
      `the menu of the app has no item ${JSON.stringify(wanted)}; it has:\n${(await menuDump(running)).join('\n')}`,
    );
  }
  return path;
}

/** Closes the main window as its close button does: through the `close` event the app listens to. */
async function closeMainWindow(running: Running): Promise<void> {
  await running.app.evaluate(({ BrowserWindow }: ElectronModule) => {
    const main = BrowserWindow.getAllWindows().find((window) => {
      try {
        const hash = new URL(window.webContents.getURL()).hash;
        return !hash.startsWith('#/quick') && !hash.startsWith('#/about');
      } catch {
        return true;
      }
    });
    main?.close();
  });
}

const hasClass = (page: Page, selector: string, name: string): Promise<boolean> =>
  page.locator(selector).evaluate((element, wanted) => element.classList.contains(wanted), name);

/**
 * The first-run wizard of the web opens by itself over the app (the daemon of the harness has no
 * account yet) and takes the pointer; a person closes it with its X. Waits `waitMs` for it to show up.
 */
async function dismissWizard(page: Page, waitMs: number): Promise<void> {
  const wizard = page.locator('#wiz-ovl');
  try {
    await wizard.waitFor({ state: 'visible', timeout: waitMs });
  } catch {
    return;
  }
  await wizard.locator('.dlg-h .ib').click();
  await wizard.waitFor({ state: 'detached', timeout: 15_000 });
}

/** The page takes the keys at the document: the focus starts on the window, as for a person who clicked it. */
async function focusMain(running: Running): Promise<void> {
  await running.main.bringToFront();
  await dismissWizard(running.main, 200);
  await running.main
    .locator('.side')
    .first()
    .click({ position: { x: 4, y: 4 } });
}

async function pressAndExpectTab(page: Page, keys: string, tab: string): Promise<void> {
  await page.keyboard.press(keys);
  await page.waitForSelector(`.wtab.on[data-tab="${tab}"]`, { timeout: 15_000 });
}

// ---- The sections ---------------------------------------------------------------------------

interface Section {
  readonly id: string;
  readonly title: string;
  readonly run: (running: Running) => Promise<void>;
}

/** `desktop.started` comes after the page and the session cookie: the app is up and signed in. */
async function started(running: Running): Promise<void> {
  const event = await waitEvent(running, 'desktop.started');
  const data = event.payload as { platform?: string; framework?: string };
  assert.equal(data.platform, process.platform);
  assert.equal(data.framework, 'electron');
  // The page is the web of the daemon, signed in by the code `ot web` gave (daemon mode: a project in the side bar).
  const item = running.main.locator('.side .item').first();
  await item.waitFor({ timeout: 60_000 });
  await dismissWizard(running.main, 10_000);
  await item.click();
  await running.main.waitForSelector('.side .item.on', { timeout: 30_000 });
  const hooks = await running.app.evaluate(
    () => (globalThis as unknown as { __otE2e: HookState }).__otE2e.errors,
  );
  assert.deepEqual(hooks, [], 'the e2e hook could not install itself');
}

/** N39 by key: the keys go to the page, as for a person at the keyboard. */
async function keys(running: Running): Promise<void> {
  const page = running.main;
  await focusMain(running);

  const sidebar = await hasClass(page, '#app', 'side-off');
  await page.keyboard.press(`${MOD}+b`);
  await page.waitForFunction(
    (before) => document.querySelector('#app')?.classList.contains('side-off') !== before,
    sidebar,
  );
  await page.keyboard.press(`${MOD}+b`);
  await page.waitForFunction(
    (before) => document.querySelector('#app')?.classList.contains('side-off') === before,
    sidebar,
  );

  const panel = await hasClass(page, '#app', 'work-off');
  await page.keyboard.press(`${MOD}+Period`);
  await page.waitForFunction(
    (before) => document.querySelector('#app')?.classList.contains('work-off') !== before,
    panel,
  );
  await page.keyboard.press(`${MOD}+Period`);
  await page.waitForFunction(
    (before) => document.querySelector('#app')?.classList.contains('work-off') === before,
    panel,
  );

  await pressAndExpectTab(page, `${MOD}+Comma`, 'settings');
}

/** N39 by palette: the palette opens by key, lists the commands and runs one. */
async function palette(running: Running): Promise<void> {
  const page = running.main;
  await focusMain(running);
  const before = await hasClass(page, '#app', 'side-off');
  await page.keyboard.press(`${MOD}+k`);
  await page.waitForSelector('#ovl.on');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'pal-q');
  assert.ok((await page.locator('#pal-l .pal-i').count()) > 0, 'the palette lists the commands');
  // The search matches the title and the id of the action.
  await page.keyboard.type('togglesidebar');
  await page.waitForSelector('#pal-l .pal-i.on[data-id="layout.toggleSidebar"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#ovl.on', { state: 'detached' });
  await page.waitForFunction(
    (was) => document.querySelector('#app')?.classList.contains('side-off') !== was,
    before,
  );
  // Back to how it was, by the palette's key twice (open, close).
  await page.keyboard.press(`${MOD}+b`);
  await page.waitForFunction(
    (was) => document.querySelector('#app')?.classList.contains('side-off') === was,
    before,
  );
  await page.keyboard.press(`${MOD}+k`);
  await page.waitForSelector('#ovl.on');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#ovl.on', { state: 'detached' });
}

/** The names and the active one of the scenarios in the side bar (the list, not the rail). */
const scenarioItems = (page: Page): Promise<{ names: string[]; active: number }> =>
  page.evaluate(() => {
    const items = [...document.querySelectorAll('.side [data-sec="cen"] .sec-b .item')].filter(
      (item) => item.querySelector('.nm div') !== null,
    );
    return {
      names: items.map((item) => item.querySelector('.nm div')?.textContent ?? ''),
      active: items.findIndex((item) => item.classList.contains('on')),
    };
  });

/**
 * The keys a browser keeps for itself, on the `desktop` surface (the acceptance criterion of Phase
 * 13): Ctrl+T opens the menu of new tabs, Ctrl+W closes the tab and NOT the window, Ctrl+N opens the
 * dialog of a new scenario, Ctrl+Tab and Ctrl+Shift+Tab step through the scenarios. `Cmd` replaces
 * `Ctrl` on macOS except in the two Tab keys (`claudeMacCombo`). The keys go to the page of the
 * window, as for a person at the keyboard.
 */
async function browserKeys(running: Running): Promise<void> {
  const page = running.main;
  await focusMain(running);

  // Ctrl+T (`tabs.add`): the menu of the bar of tabs opens, and a second press closes it.
  await page.keyboard.press(`${MOD}+t`);
  await page.waitForSelector('#menu-add.open', { timeout: 15_000 });
  await page.keyboard.press(`${MOD}+t`);
  await page.waitForSelector('#menu-add.open', { state: 'detached', timeout: 15_000 });

  // Ctrl+W (`tabs.close`): the tab closes and the window stays (the browser would close the window).
  await pressAndExpectTab(page, `${MOD}+Comma`, 'settings');
  await page.keyboard.press(`${MOD}+w`);
  await page.waitForSelector('.wtab[data-tab="settings"]', { state: 'detached', timeout: 15_000 });
  await sleep(500);
  assert.equal(page.isClosed(), false, 'Ctrl+W closed the page of the window');
  assert.ok(await isShown(running, 'main'), 'Ctrl+W hid or closed the main window');
  assert.equal(running.exited(), false, 'Ctrl+W ended the app');
  assert.equal(
    (await eventsOf(running, 'desktop.closed_to_tray')).length,
    0,
    'Ctrl+W sent the window to the tray',
  );
  assert.equal((await eventsOf(running, 'desktop.quit')).length, 0, 'Ctrl+W quit the app');

  // Ctrl+N (`scenarios.new`): the dialog of a new scenario opens. The dialog takes no focus when
  // it opens, so Esc (handled inside it) does not reach it; its close button closes it.
  await page.keyboard.press(`${MOD}+n`);
  const dialog = page.locator('.dlg.wiz[role="dialog"]');
  await dialog.waitFor({ timeout: 15_000 });
  await dialog.locator('.dlg-h button.ib').click();
  await dialog.waitFor({ state: 'detached', timeout: 15_000 });
  await focusMain(running);

  // Ctrl+Tab and Ctrl+Shift+Tab (`scenarios.next`, `scenarios.prev`) need two scenarios in the side bar.
  if ((await scenarioItems(page)).names.length < 2) {
    const created = await running.harness.daemon.producer?.openChat({
      type: 'chat',
      name: 'e2e-second',
    });
    assert.ok(created !== undefined, 'the harness has no Producer to make a second scenario');
  }
  await running.harness.waitFor(
    'two scenarios in the side bar',
    async () => (await scenarioItems(page)).names.length >= 2 || undefined,
    30_000,
  );
  await focusMain(running);
  const first = await scenarioItems(page);
  assert.ok(first.active >= 0, 'a scenario is the active one');
  await page.keyboard.press('Control+Tab');
  await running.harness.waitFor(
    'Ctrl+Tab to pick the next scenario',
    async () =>
      (await scenarioItems(page)).active === (first.active + 1) % first.names.length || undefined,
    15_000,
  );
  await page.keyboard.press('Control+Shift+Tab');
  await running.harness.waitFor(
    'Ctrl+Shift+Tab to pick the previous scenario',
    async () => (await scenarioItems(page)).active === first.active || undefined,
    15_000,
  );
}

/** N39 by the native menu: the item of the menu sends the key of the action to the page. */
async function menu(running: Running): Promise<void> {
  const page = running.main;
  await focusMain(running);
  const before = await hasClass(page, '#app', 'side-off');
  await clickMenuItem(running, { label: 'side ?bar', accelerator: SIDEBAR_ACCELERATOR });
  await page.waitForFunction(
    (was) => document.querySelector('#app')?.classList.contains('side-off') !== was,
    before,
  );
  await clickMenuItem(running, { label: 'side ?bar', accelerator: SIDEBAR_ACCELERATOR });
  await page.waitForFunction(
    (was) => document.querySelector('#app')?.classList.contains('side-off') === was,
    before,
  );
}

/** The About window opens from the menu of the app and from the tray, and closes by Esc and by its button. */
async function about(running: Running): Promise<void> {
  const path = await clickMenuItem(running, { label: '^about' });
  const window = await pageOf(running, '#/about');
  await window.waitForSelector('[role="dialog"]', { timeout: 30_000 });
  assert.ok(await isShown(running, 'about'), `the About window (${path}) is on screen`);
  // The window closes on the key itself, so the press can end with "the page has been closed": that is the effect asked for.
  await window.keyboard.press('Escape').catch(() => undefined);
  await waitPageClosed(running, '#/about');

  const labels = await trayLabels(running);
  assert.ok(
    labels?.includes('About OTheater'),
    `the tray menu has the About item: ${String(labels)}`,
  );
  await clickTrayItem(running, 'About OTheater');
  const again = await pageOf(running, '#/about');
  await again.waitForSelector('[role="dialog"]', { timeout: 30_000 });
  await again
    .locator('.sob-x')
    .click()
    .catch(() => undefined);
  await waitPageClosed(running, '#/about');
}

/**
 * Types a message in the quick chat window and sends it with Enter until the app writes
 * `desktop.quick_chat.sent` (an id above `before`); gives the text it typed and the event.
 */
async function sendQuickMessage(
  running: Running,
  quick: Page,
  before: number,
): Promise<{ marker: string; sent: DaemonEvent }> {
  const box = quick.locator('textarea.qk-ta');
  await box.waitFor({ timeout: 30_000 });
  await quick.locator('.qk-tit .badge.ok').waitFor({ timeout: 30_000 });
  const marker = `e2e-quick-${String(Date.now())}`;
  await box.fill(`${marker}: a message from the quick chat`);
  // The page ignores Enter until it knows the mode of the quick chat and the scenarios: press until it goes.
  const deadline = Date.now() + 60_000;
  for (;;) {
    if ((await box.inputValue()) !== '') await box.press('Enter');
    const sent = (await eventsOf(running, 'desktop.quick_chat.sent')).find(
      (event) => event.id > before,
    );
    if (sent !== undefined) return { marker, sent };
    if (Date.now() > deadline) {
      const note = await quick
        .locator('.note')
        .first()
        .innerText({ timeout: 1_000 })
        .catch(() => '(no note)');
      throw new Error(`the daemon never confirmed the quick message; the page says: ${note}`);
    }
    await sleep(750);
  }
}

/** The quick chat: the global shortcut, a message, the receipt, the window that hides, the tray item and Esc. */
async function quickChat(running: Running): Promise<void> {
  const shortcuts = await registeredShortcuts(running);
  assert.deepEqual(
    shortcuts.map(({ accelerator }) => accelerator),
    ['Ctrl+Alt+K'],
    'the quick chat registers exactly one global shortcut',
  );
  if (shortcuts[0]?.ok === false) {
    // [N] A system that refuses the grab (a Wayland session, a taken key) is a case of its own (`desktop.shortcut_unavailable`):
    // the callback is still the one the key would run, so the rest of the section stands.
    console.log('note  the system refused the global shortcut; its callback is run directly');
    await waitEvent(running, 'desktop.shortcut_unavailable');
  }

  const before = await lastEventId(running);
  await pressGlobalShortcut(running, 'Ctrl+Alt+K');
  const quick = await pageOf(running, '#/quick');
  await waitShown(running, 'quick', true);

  const box = quick.locator('textarea.qk-ta');
  const { marker, sent } = await sendQuickMessage(running, quick, before);

  // The receipt: the page told the app only after the `message_accepted` frame of the daemon.
  const data = sent.payload as { mode?: string; target?: string; scenarioId?: string };
  assert.equal(data.target, 'new_chat');
  assert.equal(data.mode, 'new_chat');
  assert.ok(
    typeof data.scenarioId === 'string' && data.scenarioId !== '',
    'the event names the new chat',
  );
  // The chat exists in the daemon, and the text is in no event of the app.
  const log = await running.harness.daemon.store.events.readFrom(0, 100_000);
  assert.ok(
    log.some((event) => JSON.stringify(event.payload).includes(data.scenarioId ?? '')),
    'the daemon recorded the new chat',
  );
  assert.ok(
    !log
      .filter((event) => event.type.startsWith('desktop.'))
      .some((event) => JSON.stringify(event.payload).includes(marker)),
    'the text of the message is in no event of the app',
  );
  await waitShown(running, 'quick', false);

  // The tray item opens the same window; Esc hides it again, and the chat box is empty after the send.
  await clickTrayItem(running, 'Quick chat');
  await waitShown(running, 'quick', true);
  assert.equal(await box.inputValue(), '', 'the box is empty after a send');
  await quick.keyboard.press('Escape');
  await waitShown(running, 'quick', false);
}

// ---- The piece that runs while the window closes (P10) ---------------------------------------

/** What the harness types of `producer`: it holds `openChat` only; the daemon has `send` too. */
interface ProducerSend {
  send(scenarioId: string, text: string): Promise<void>;
}

/**
 * The need of the piece. The Actor of the demand `alpha` waits for a relayed question for
 * `FAKE_AGENT_ANSWER_MS` (15 s by default; the harness does not set it), finds none and writes its
 * file: a piece that is still running when the window is closed and that ends by itself soon after.
 */
const PIECE_NEED = '#ot-play write alpha #actor-answer:alpha=ok #outcome:approved';

/** The states of an attempt or a play that mean the piece was stopped, not that it goes on. */
const STOPPED_ATTEMPT = ['interrupted', 'failed', 'timed_out', 'cancelled'];
const STOPPED_PLAY = ['CANCELLED', 'FAILED'];

interface Piece {
  readonly playId: string;
  readonly attemptId: string;
}

/** Starts a piece in the chat scenario of the harness and waits until its Actor is executing. */
async function startPiece(running: Running): Promise<Piece> {
  const { harness } = running;
  const producer = harness.daemon.producer as unknown as ProducerSend | undefined;
  assert.ok(producer !== undefined && harness.scenarioId !== '', 'the harness has a chat scenario');
  await producer.send(harness.scenarioId, PIECE_NEED);
  const attempt = await harness.waitFor(
    'the Actor of the piece executing',
    async () =>
      (await harness.daemon.store.attempts.list()).find(
        (a) => a.state === 'executing' && a.attemptId.includes('/alpha/'),
      ),
    90_000,
  );
  return { playId: attempt.playId, attemptId: attempt.attemptId };
}

async function attemptState(running: Running, piece: Piece): Promise<string | undefined> {
  const attempts = await running.harness.daemon.store.attempts.list();
  return attempts.find((a) => a.attemptId === piece.attemptId)?.state;
}

/** Fails when the piece was stopped (what a close of the window must never do). */
async function assertPieceNotStopped(running: Running, piece: Piece, when: string): Promise<void> {
  const state = await attemptState(running, piece);
  assert.ok(
    state !== undefined && !STOPPED_ATTEMPT.includes(state),
    `the attempt of the piece is "${String(state)}" ${when}`,
  );
  const plays = await running.harness.daemon.store.plays.list({
    scenarioId: running.harness.scenarioId,
  });
  const play = plays.find((p) => p.id === piece.playId);
  assert.ok(
    play !== undefined && !STOPPED_PLAY.includes(play.state),
    `the play is "${String(play?.state)}" ${when}`,
  );
}

/**
 * The piece goes on after the close: its attempt ends by itself (`completed`) and its play has
 * events written after `before`, the last id of the log before the close was asked.
 */
async function assertPieceGoesOn(running: Running, piece: Piece, before: number): Promise<void> {
  await running.harness.waitFor(
    'the attempt of the piece to complete',
    async () => {
      const state = await attemptState(running, piece);
      assert.ok(
        state !== undefined && !STOPPED_ATTEMPT.includes(state),
        `the attempt of the piece is "${String(state)}" after the close`,
      );
      return state === 'completed' || undefined;
    },
    120_000,
  );
  await assertPieceNotStopped(running, piece, 'after it completed');
  const log = await running.harness.daemon.store.events.readFrom(0, 100_000);
  assert.ok(
    log.some((event) => event.playId === piece.playId && event.id > before),
    'the piece wrote no event after the window was closed',
  );
}

/**
 * Closing the window with the piece running (P5), with a tray (the three runners of the CI have
 * one; the branch with no tray has its own run, `closeNoTray`): the window is hidden and the app
 * lives on, and the tray brings the window back and quits.
 */
async function closeWithTray(running: Running): Promise<void> {
  const piece = await startPiece(running);
  assert.equal(await attemptState(running, piece), 'executing', 'the piece runs at the close');
  const before = await lastEventId(running);
  await closeMainWindow(running);
  await waitEvent(running, 'desktop.closed_to_tray', before, 30_000);
  assert.equal(
    (await eventsOf(running, 'desktop.tray_unavailable')).length,
    0,
    'the system said it could not make a tray, and this run needs one',
  );
  await waitShown(running, 'main', false);
  assert.equal(running.exited(), false, 'the app ended on a close that sends it to the tray');
  assert.equal(
    (await eventsOf(running, 'desktop.quit')).length,
    0,
    'the app quit on a close to the tray',
  );
  await assertPieceNotStopped(running, piece, 'with the window in the tray');

  // The quick chat opens with the app only in the tray: the global shortcut shows its window while the
  // main one stays hidden; a message is sent (the receipt, as in the `quick` section), and Esc hides it.
  const quickBefore = await lastEventId(running);
  await pressGlobalShortcut(running, 'Ctrl+Alt+K');
  const quick = await pageOf(running, '#/quick');
  await waitShown(running, 'quick', true);
  assert.equal(
    await isShown(running, 'main'),
    false,
    'the main window came back with the quick chat',
  );
  const { sent } = await sendQuickMessage(running, quick, quickBefore);
  assert.equal((sent.payload as { target?: string }).target, 'new_chat');
  await waitShown(running, 'quick', false);
  await pressGlobalShortcut(running, 'Ctrl+Alt+K');
  await waitShown(running, 'quick', true);
  await quick.keyboard.press('Escape');
  await waitShown(running, 'quick', false);
  assert.equal(await isShown(running, 'main'), false, 'the main window came back with Esc');
  assert.equal(running.exited(), false, 'the app ended with the quick chat');

  // The tray brings the window back, and the tray quits the app.
  await clickTrayItem(running, 'Open OTheater');
  await waitShown(running, 'main', true);
  await clickTrayItem(running, 'Quit');
  const quit = await waitEvent(running, 'desktop.quit', before);
  assert.equal((quit.payload as { reason?: string }).reason, 'user');
  await running.harness.waitFor(
    'the app process to end',
    () => Promise.resolve(running.exited() || undefined),
    30_000,
  );
  await assertPieceGoesOn(running, piece, before);
}

/**
 * `close: tray` on a system with no tray (P9c; the hook makes `Tray` fail, `OT_E2E_NO_TRAY=1`): the
 * app says so (`desktop.tray_unavailable`), makes no tray menu, and closing the window quits it.
 */
async function closeNoTray(running: Running): Promise<void> {
  await waitEvent(running, 'desktop.started');
  await waitEvent(running, 'desktop.tray_unavailable', 0, 30_000);
  const failures = await running.app.evaluate(
    () => (globalThis as unknown as { __otE2e: HookState }).__otE2e.trayFailures,
  );
  assert.ok(failures > 0, 'the hook did not make the tray fail (OT_E2E_NO_TRAY)');
  assert.equal(await trayLabels(running), undefined, 'the app made a tray menu with no tray');
  const piece = await startPiece(running);
  assert.equal(await attemptState(running, piece), 'executing', 'the piece runs at the close');
  const before = await lastEventId(running);
  await closeMainWindow(running);
  const quit = await waitEvent(running, 'desktop.quit', before, 30_000);
  assert.equal((quit.payload as { reason?: string }).reason, 'user');
  assert.equal(
    (await eventsOf(running, 'desktop.closed_to_tray')).length,
    0,
    'it went to a tray that does not exist',
  );
  await running.harness.waitFor(
    'the app process to end',
    () => Promise.resolve(running.exited() || undefined),
    30_000,
  );
  await assertPieceGoesOn(running, piece, before);
}

/** `close: quit`: closing the window quits the app, with a tray or without. */
async function closeQuits(running: Running): Promise<void> {
  await waitEvent(running, 'desktop.started');
  assert.equal((await eventsOf(running, 'desktop.closed_to_tray')).length, 0);
  const piece = await startPiece(running);
  assert.equal(await attemptState(running, piece), 'executing', 'the piece runs at the close');
  const before = await lastEventId(running);
  await closeMainWindow(running);
  const quit = await waitEvent(running, 'desktop.quit');
  assert.equal((quit.payload as { reason?: string }).reason, 'user');
  assert.equal(
    (await eventsOf(running, 'desktop.closed_to_tray')).length,
    0,
    'it went to the tray with close: quit',
  );
  await running.harness.waitFor(
    'the app process to end',
    () => Promise.resolve(running.exited() || undefined),
    30_000,
  );
  await assertPieceGoesOn(running, piece, before);
}

const TRAY_RUN: readonly Section[] = [
  { id: 'start', title: 'the app opens the web of the daemon and tells the daemon', run: started },
  { id: 'keys', title: 'N39 by key: sidebar, panel, settings', run: keys },
  { id: 'palette', title: 'N39 by palette: open, search, run, close', run: palette },
  {
    id: 'browser-keys',
    title: 'the keys a browser keeps: Ctrl+T, Ctrl+W (the window stays), Ctrl+N, Ctrl+Tab',
    run: browserKeys,
  },
  { id: 'menu', title: 'N39 by the native menu: the item sends its key', run: menu },
  { id: 'about', title: 'About: menu and tray open it, Esc and the button close it', run: about },
  { id: 'quick', title: 'quick chat: shortcut, message, receipt, tray, Esc', run: quickChat },
  {
    id: 'close',
    title: 'close the window: it goes to the tray, which brings it back; the piece goes on',
    run: closeWithTray,
  },
];

const NO_TRAY_RUN: readonly Section[] = [
  {
    id: 'close-no-tray',
    title: 'no tray: tray_unavailable, closing the window quits the app; the piece goes on',
    run: closeNoTray,
  },
];

const QUIT_RUN: readonly Section[] = [
  {
    id: 'close-quit',
    title: 'close: quit ends the app with the window; the piece goes on',
    run: closeQuits,
  },
];

// ---- The run --------------------------------------------------------------------------------

/** The report of a failed run: what the app printed, what it told the daemon, the screen. */
async function report(running: Running, name: string): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  const lines = [
    `--- the events of the app (${name})`,
    await desktopEvents(running).catch(() => '(the daemon did not answer)'),
    '--- the output of the app',
    ...running.output,
  ];
  await writeFile(join(OUT_DIR, `${name}.log`), `${lines.join('\n')}\n`);
  if (!running.exited()) {
    await running.main
      .screenshot({ path: join(OUT_DIR, `${name}.png`), timeout: 10_000 })
      .catch(() => undefined);
  }
  console.log(lines.join('\n'));
}

async function runGroup(
  name: string,
  close: 'tray' | 'quit',
  sections: readonly Section[],
  noTray = false,
): Promise<number> {
  let failed = 0;
  console.log(`--- ${name} (app.desktop.close: ${close}${noTray ? ', with no tray' : ''})`);
  const running = await launch(close, noTray);
  try {
    for (const section of sections) {
      const started = Date.now();
      try {
        await section.run(running);
        console.log(
          `ok    (${section.id}) ${section.title} [${String(Math.round((Date.now() - started) / 1000))}s]`,
        );
      } catch (error) {
        failed += 1;
        console.log(
          `FAIL  (${section.id}) ${section.title}\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
        await report(running, `${name}-${section.id}`);
        // The sections go in order and each leans on the one before (the app is up, the side bar is picked): stop at the first failure.
        break;
      }
    }
  } finally {
    await dispose(running);
  }
  return failed;
}

async function main(): Promise<number> {
  const needs: [string, string][] = [
    [join(PACKAGE_ROOT, 'dist', 'electron', 'main.js'), 'pnpm build'],
    [join(REPO_ROOT, 'packages', 'daemon', 'dist', 'cli.js'), 'pnpm build'],
    [join(REPO_ROOT, 'packages', 'web', 'dist', 'index.html'), 'pnpm --filter @otheater/web build'],
  ];
  for (const [file, command] of needs) {
    if (!existsSync(file)) {
      console.error(`e2e: ${file} is missing; run \`${command}\``);
      return 2;
    }
  }
  electronBinary();
  await buildPreloads();
  let failed = 0;
  failed += await runGroup('close: tray', 'tray', TRAY_RUN);
  failed += await runGroup('close: quit', 'quit', QUIT_RUN);
  failed += await runGroup('close: tray, no tray', 'tray', NO_TRAY_RUN, true);
  console.log(
    failed === 0
      ? 'desktop e2e: all sections passed'
      : `desktop e2e: ${String(failed)} section(s) failed`,
  );
  return failed > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`e2e: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  process.exitCode = 2;
}
