// SPDX-License-Identifier: MPL-2.0
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { serveFolder } from '../fidelity/serve.ts';

/*
 * The e2e of the keymap of the web (Phase 12, P10): one test per shortcut of the `claude` preset,
 * in the Chromium of `playwright-core`, on the build of `packages/web` served with the examples of
 * the mockup (`?data=sample`, no daemon). `pnpm --filter @otheater/web e2e` (after
 * `pnpm --filter @otheater/web build`). The exit code is 1 when a test fails.
 *
 * Playwright sends the keys to the page, so a key the browser itself keeps (such as Ctrl+Shift+T in
 * a real browser window) reaches the page here: what the tests prove is the side of the page. The
 * rename, the archive and the reopen need a daemon, so in this mode they are tried only as far as
 * the page goes (the dialog opens; there is nothing archived to reopen); the daemon side is the
 * vitest of the routes and of the provider (docs/32, P10).
 */

const PACKAGE_ROOT = resolve(import.meta.dirname, '..');
const WEB_DIST = join(PACKAGE_ROOT, 'dist');
const LOCALE = 'pt-BR';
const TIMEZONE = 'America/Sao_Paulo';
const SCENARIOS = [
  'loja-api',
  'relatorio-mensal',
  'app-mobile',
  'pesquisa-acp',
  'migracao-db',
] as const;

interface Shortcut {
  /** The action of the registry and the keys the test presses (more than one: each is a test). */
  readonly action: string;
  readonly keys: readonly string[];
  readonly run: (page: Page, keys: string) => Promise<void>;
}

const hasClass = (page: Page, selector: string, name: string): Promise<boolean> =>
  page.locator(selector).evaluate((element, wanted) => element.classList.contains(wanted), name);

const selectedScenario = async (page: Page): Promise<string> =>
  (await page.locator('.side .item.on .nm > div').first().innerText()).trim();

const activeTab = (page: Page): Promise<string | null> =>
  page.locator('.wtab.on').first().getAttribute('data-tab');

const areaOfFocus = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    for (const area of ['side', 'chat', 'work']) {
      if (document.querySelector(`.${area}`)?.contains(active)) return area;
    }
    return 'none';
  });

async function ensureWorkOpen(page: Page): Promise<void> {
  if (await hasClass(page, '#app', 'work-off')) {
    await page.keyboard.press('Control+Period');
    await page.waitForFunction(
      () => !document.getElementById('app')?.classList.contains('work-off'),
    );
  }
}

/** Presses the keys and waits for the tab of the mockup to be the active one. */
async function pressAndExpectTab(page: Page, keys: string, tab: string): Promise<void> {
  await page.keyboard.press(keys);
  await page.waitForSelector(`.wtab.on[data-tab="${tab}"]`);
  assert.equal(await activeTab(page), tab);
}

const SHORTCUTS: readonly Shortcut[] = [
  {
    action: 'layout.toggleSidebar',
    keys: ['Control+b'],
    async run(page, keys) {
      assert.equal(await hasClass(page, '#app', 'side-off'), false);
      await page.keyboard.press(keys);
      await page.waitForSelector('#app.side-off');
      await page.keyboard.press(keys);
      await page.waitForSelector('#app:not(.side-off)');
    },
  },
  {
    action: 'layout.togglePanel',
    keys: ['Control+Period'],
    async run(page, keys) {
      const before = await hasClass(page, '#app', 'work-off');
      await page.keyboard.press(keys);
      await page.waitForFunction(
        (was) => document.getElementById('app')?.classList.contains('work-off') !== was,
        before,
      );
      await page.keyboard.press(keys);
      await page.waitForFunction(
        (was) => document.getElementById('app')?.classList.contains('work-off') === was,
        before,
      );
    },
  },
  {
    action: 'layout.closePanel',
    keys: ['Control+Backslash'],
    async run(page, keys) {
      await ensureWorkOpen(page);
      await page.keyboard.press(keys);
      await page.waitForSelector('#app.work-off');
    },
  },
  {
    action: 'layout.focusNext',
    keys: ['F6'],
    async run(page, keys) {
      await ensureWorkOpen(page);
      await page.locator('.side button').first().focus();
      assert.equal(await areaOfFocus(page), 'side');
      await page.keyboard.press(keys);
      assert.equal(await areaOfFocus(page), 'chat');
      await page.keyboard.press(keys);
      assert.equal(await areaOfFocus(page), 'work');
    },
  },
  {
    action: 'layout.focusPrev',
    keys: ['Shift+F6'],
    async run(page, keys) {
      await ensureWorkOpen(page);
      await page.locator('.work button').first().focus();
      assert.equal(await areaOfFocus(page), 'work');
      await page.keyboard.press(keys);
      assert.equal(await areaOfFocus(page), 'chat');
      await page.keyboard.press(keys);
      assert.equal(await areaOfFocus(page), 'side');
    },
  },
  {
    action: 'palette.open',
    keys: ['Control+k'],
    async run(page, keys) {
      await page.keyboard.press(keys);
      await page.waitForSelector('#ovl.on');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'pal-q');
      const first = await page.locator('#pal-l .pal-i').count();
      assert.ok(first > 0, 'the palette lists the commands and the scenarios');
      await page.keyboard.press(keys);
      await page.waitForSelector('#ovl.on', { state: 'detached' });
      await page.keyboard.press(keys);
      await page.waitForSelector('#ovl.on');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#ovl.on', { state: 'detached' });
    },
  },
  {
    action: 'help.show',
    keys: ['Control+Slash', 'F1'],
    async run(page, keys) {
      await pressAndExpectTab(page, 'Control+Comma', 'settings');
      await pressAndExpectTab(page, keys, 'shortcuts');
      assert.ok((await page.locator('#k-out tr[data-action]').count()) > 10);
    },
  },
  {
    action: 'tabs.open.files',
    keys: ['Control+Shift+f'],
    run: (page, keys) => pressAndExpectTab(page, keys, 'files'),
  },
  {
    action: 'tabs.open.overview',
    keys: ['Control+Alt+n'],
    run: (page, keys) => pressAndExpectTab(page, keys, 'overview'),
  },
  {
    action: 'tabs.open.settings',
    keys: ['Control+Comma'],
    run: (page, keys) => pressAndExpectTab(page, keys, 'settings'),
  },
  {
    action: 'scenarios.next',
    keys: ['Control+Shift+BracketRight'],
    async run(page, keys) {
      assert.equal(await selectedScenario(page), SCENARIOS[0]);
      await page.keyboard.press(keys);
      await page.waitForFunction(
        (name) => document.querySelector('.side .item.on .nm > div')?.textContent === name,
        SCENARIOS[1],
      );
    },
  },
  {
    action: 'scenarios.prev',
    keys: ['Control+Shift+BracketLeft'],
    async run(page, keys) {
      await page.keyboard.press('Control+Shift+BracketRight');
      await page.waitForFunction(
        (name) => document.querySelector('.side .item.on .nm > div')?.textContent === name,
        SCENARIOS[1],
      );
      await page.keyboard.press(keys);
      await page.waitForFunction(
        (name) => document.querySelector('.side .item.on .nm > div')?.textContent === name,
        SCENARIOS[0],
      );
    },
  },
  ...SCENARIOS.map((name, index): Shortcut => ({
    action: `scenarios.go${String(index + 1)}`,
    keys: [`Control+${String(index + 1)}`],
    async run(page, keys) {
      // Starts from another scenario, so the key has something to change.
      await page.keyboard.press(index === 0 ? 'Control+2' : 'Control+1');
      await page.keyboard.press(keys);
      await page.waitForFunction(
        (wanted) => document.querySelector('.side .item.on .nm > div')?.textContent === wanted,
        name,
      );
    },
  })),
  {
    action: 'navigation.search',
    keys: ['Control+Shift+k'],
    async run(page, keys) {
      await page.keyboard.press(keys);
      await page.waitForSelector('#ovl.on');
      const entries = await page
        .locator('#pal-l .pal-i')
        .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.id ?? ''));
      assert.equal(entries.length, SCENARIOS.length);
      assert.ok(entries.every((id) => id.startsWith('scenario:')));
      await page.keyboard.type('mensal');
      assert.equal(await page.locator('#pal-l .pal-i').count(), 1);
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        (name) => document.querySelector('.side .item.on .nm > div')?.textContent === name,
        'relatorio-mensal',
      );
      await page.waitForSelector('#ovl.on', { state: 'detached' });
    },
  },
  {
    action: 'navigation.back',
    keys: ['Alt+ArrowLeft'],
    async run(page, keys) {
      await page.keyboard.press('Control+2');
      await page.waitForFunction(() => window.location.hash === '#/s/relatorio-mensal');
      await page.keyboard.press(keys);
      await page.waitForFunction(() => window.location.hash === '#/s/loja-api');
      assert.equal(await selectedScenario(page), SCENARIOS[0]);
    },
  },
  {
    action: 'navigation.forward',
    keys: ['Alt+ArrowRight'],
    async run(page, keys) {
      await page.keyboard.press('Control+2');
      await page.waitForFunction(() => window.location.hash === '#/s/relatorio-mensal');
      await page.keyboard.press('Alt+ArrowLeft');
      await page.waitForFunction(() => window.location.hash === '#/s/loja-api');
      await page.keyboard.press(keys);
      await page.waitForFunction(() => window.location.hash === '#/s/relatorio-mensal');
      assert.equal(await selectedScenario(page), SCENARIOS[1]);
    },
  },
  {
    action: 'scenarios.copyLink',
    keys: ['Control+Alt+l'],
    async run(page, keys) {
      await page.keyboard.press('Control+3');
      await page.waitForFunction(() => window.location.hash === '#/s/app-mobile');
      await page.keyboard.press(keys);
      await page.waitForSelector('.keys-note');
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(copied.endsWith('#/s/app-mobile'), copied);
      assert.ok(copied.startsWith('http'), copied);
    },
  },
  {
    action: 'scenarios.rename',
    keys: ['Control+Alt+r'],
    async run(page, keys) {
      await page.keyboard.press(keys);
      await page.waitForSelector('#rename-ovl');
      assert.equal(await page.locator('#rename-name').inputValue(), SCENARIOS[0]);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'rename-name');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#rename-ovl', { state: 'detached' });
    },
  },
  {
    action: 'scenarios.archive',
    keys: ['Control+Shift+Backspace', 'Control+Alt+a'],
    async run(page, keys) {
      // No daemon in this mode: the key is taken (the page does not fall to the browser) and nothing changes.
      const before = await selectedScenario(page);
      await page.keyboard.press(keys);
      await page.waitForTimeout(150);
      assert.equal(await selectedScenario(page), before);
      assert.equal(await page.locator('#rename-ovl').count(), 0);
    },
  },
  {
    action: 'scenarios.reopen',
    keys: ['Control+Shift+t'],
    async run(page, keys) {
      // Nothing is archived in the examples: the page says so.
      await page.keyboard.press(keys);
      await page.waitForSelector('.keys-note');
    },
  },
];

async function newPage(
  browser: Browser,
  origin: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: LOCALE,
    timezoneId: TIMEZONE,
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  await page.goto(`${origin}/?data=sample`, { waitUntil: 'load' });
  await page.waitForSelector('.app .wtab.on');
  // The page takes the keys at the document; the focus starts on the body, as for a person who clicked the page.
  await page.mouse.click(720, 450);
  return {
    page,
    close: async () => {
      await context.close();
      assert.deepEqual(errors, [], 'the page raised errors');
    },
  };
}

async function main(): Promise<number> {
  if (!existsSync(join(WEB_DIST, 'index.html'))) {
    console.error('e2e: packages/web/dist is missing; run `pnpm --filter @otheater/web build`');
    return 2;
  }
  const server = await serveFolder(WEB_DIST);
  let browser: Browser | undefined;
  let failed = 0;
  let total = 0;
  try {
    browser = await chromium.launch({ headless: true });
    for (const shortcut of SHORTCUTS) {
      for (const keys of shortcut.keys) {
        total += 1;
        const label = `${shortcut.action} (${keys})`;
        const { page, close } = await newPage(browser, server.origin);
        try {
          await shortcut.run(page, keys);
          await close();
          console.log(`ok    ${label}`);
        } catch (error) {
          failed += 1;
          console.log(`FAIL  ${label}: ${error instanceof Error ? error.message : String(error)}`);
          await close().catch(() => undefined);
        }
      }
    }
  } finally {
    await browser?.close();
    await server.close();
  }
  console.log(`e2e: ${String(total)} shortcuts, ${String(failed)} failed`);
  return failed > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`e2e: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  process.exitCode = 2;
}
