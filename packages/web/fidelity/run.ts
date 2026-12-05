// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { comparePngs } from './compare.ts';
import {
  FidelityConfigError,
  PENDING_SCREENS,
  SCREENS,
  THEMES,
  loadFidelityConfig,
  type FidelityConfig,
  type PrepareStep,
  type Screen,
  type Theme,
} from './fidelity.config.ts';
import { serveFolder } from './serve.ts';

/*
 * The fidelity comparison (Phase 12, P3, D2): opens the mockup and the built web app in the
 * Chromium of `playwright-core`, in the same viewport and color scheme, takes one capture per
 * screen, and counts the pixels that differ (pixelmatch). `pnpm --filter @otheater/web fidelity`
 * (after `pnpm --filter @otheater/web build`). The exit code is 1 only in mode `fail`.
 *
 * Each capture runs in a new browser context, so no page sees the storage of another. The color
 * scheme comes from `prefers-color-scheme`, which both pages follow when nothing is stored (the
 * mockup with no `data-theme`, the web in its `system` theme).
 */

const PACKAGE_ROOT = resolve(import.meta.dirname, '..');
const MOCKUP_ROOT = resolve(PACKAGE_ROOT, '../../docs/framework-ideas/mockup');
const WEB_DIST = join(PACKAGE_ROOT, 'dist');

/** The mockup is in Portuguese, so the web is asked for Portuguese too (`navigator.languages`). */
const LOCALE = 'pt-BR';
const TIMEZONE = 'America/Sao_Paulo';

type Target = 'mockup' | 'web';

interface Row {
  readonly theme: Theme;
  readonly width: number;
  readonly screen: string;
  readonly status: 'ok' | 'over' | 'error';
  readonly different?: number;
  readonly fraction?: number;
  readonly note?: string;
  readonly consoleErrors: readonly string[];
}

const STILL_CSS =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';

/** Runs the steps of a screen's preparation; a step that does not find its target fails the capture. */
async function prepare(page: Page, steps: readonly PrepareStep[]): Promise<void> {
  for (const step of steps) {
    if ('key' in step) await page.keyboard.press(step.key);
    else if ('type' in step) await page.keyboard.type(step.type);
    else if ('click' in step) await page.locator(step.click).first().click();
    else if ('dispatch' in step) await page.locator(step.dispatch).first().dispatchEvent('click');
    else if ('wait' in step) await page.locator(step.wait).first().waitFor({ state: 'visible' });
    else await page.locator(step.attached).first().waitFor({ state: 'attached' });
  }
}

async function capture(
  browser: Browser,
  url: string,
  target: Target,
  tab: string | undefined,
  steps: readonly PrepareStep[],
  theme: Theme,
  config: FidelityConfig,
  width: number,
  consoleErrors: string[],
): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: { width, height: config.height },
    deviceScaleFactor: 1,
    colorScheme: theme,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  try {
    const page: Page = await context.newPage();
    page.on('pageerror', (error) => {
      consoleErrors.push(`${target}: ${error.message}`);
    });
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`${target}: ${message.text()}`);
    });
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('.app .wtab.on');
    await page.addStyleTag({ content: STILL_CSS });
    if (tab !== undefined) {
      const tabButton = page.locator(`.wtab[data-tab="${tab}"]`);
      if ((await tabButton.count()) === 0) {
        await page.click('#menu-add > .ib');
        await page.click(`#menu-pop [data-open="${tab}"]`);
      } else {
        await tabButton.click();
      }
      await page.waitForSelector(`.wtab.on[data-tab="${tab}"]`);
    }
    await prepare(page, steps);
    await page.evaluate(async () => {
      await document.fonts.ready;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.mouse.move(0, 0);
    // TEMP P21d: geometry of the node palette in the CI log (reverted before the merge).
    if (tab === 'workflows' && (width === 760 || width === 1024) && theme === 'light')
      console.log(
        'PROBE',
        target,
        width,
        JSON.stringify(
          await page.evaluate(() => {
            const r = (e: Element) => {
              const q = e.getBoundingClientRect();
              return [+q.x.toFixed(2), +q.y.toFixed(2), +q.width.toFixed(2), +q.height.toFixed(2)];
            };
            const chip = document.querySelector('.wp .wp-t');
            const cs = chip ? getComputedStyle(chip) : undefined;
            const wpg = document.querySelector('.wpg');
            const gs = wpg ? getComputedStyle(wpg) : undefined;
            return {
              wp: [...document.querySelectorAll('.wp')].map(r),
              chipStyle: cs && [
                cs.fontFamily,
                cs.fontSize,
                cs.fontWeight,
                cs.lineHeight,
                cs.padding,
                cs.letterSpacing,
                cs.borderWidth,
              ],
              wpgStyle: gs && [gs.fontFamily, gs.fontSize, gs.lineHeight, gs.margin],
              items: [...document.querySelectorAll('.wp > *')].map((e) => [e.textContent, ...r(e)]),
              prev: [...(document.querySelector('.wp')?.parentElement?.children ?? [])]
                .slice(0, 4)
                .map((e) => [e.className, ...r(e)]),
            };
          }),
        ),
      );
    await page.waitForTimeout(150);
    return await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' });
  } finally {
    await context.close();
  }
}

async function write(path: string, data: Buffer | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

function percent(fraction: number): string {
  return `${(fraction * 100).toFixed(3)}%`;
}

function reportMarkdown(config: FidelityConfig, rows: readonly Row[]): string {
  const lines = [
    '# Web fidelity against the mockup',
    '',
    `mode \`${config.mode}\`, threshold ${percent(config.threshold)} of the pixels, pixel tolerance ${String(config.pixelTolerance)}, widths ${config.widths.join(', ')}, height ${String(config.height)}.`,
    '',
    '| theme | width | screen | status | different pixels | fraction |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (row) =>
        `| ${row.theme} | ${String(row.width)} | ${row.screen} | ${row.status} | ${row.different === undefined ? '-' : String(row.different)} | ${row.fraction === undefined ? (row.note ?? '-') : percent(row.fraction)} |`,
    ),
    '',
    PENDING_SCREENS.length === 0
      ? 'Every screen of the mockup is compared.'
      : `Screens of the mockup that the web does not have yet (not compared, never fail the run): ${PENDING_SCREENS.map((screen) => `${screen.id} (${screen.step})`).join(', ')}.`,
    '',
  ];
  const errors = rows.flatMap((row) =>
    row.consoleErrors.map((error) => `- ${row.theme} ${String(row.width)} ${row.screen}: ${error}`),
  );
  if (errors.length > 0) lines.push('Console errors:', '', ...errors, '');
  return lines.join('\n');
}

async function compareScreen(
  browser: Browser,
  config: FidelityConfig,
  mockupUrl: string,
  webUrl: string,
  theme: Theme,
  width: number,
  screen: Screen,
): Promise<Row> {
  const consoleErrors: string[] = [];
  const name = `${theme}-${String(width)}-${screen.id}`;
  const base = { theme, width, screen: screen.id, consoleErrors } as const;
  let mockupPng: Buffer;
  let webPng: Buffer;
  try {
    [mockupPng, webPng] = await Promise.all([
      capture(
        browser,
        mockupUrl,
        'mockup',
        screen.mockupTab,
        screen.prepare?.mockup ?? [],
        theme,
        config,
        width,
        consoleErrors,
      ),
      capture(
        browser,
        webUrl,
        'web',
        screen.webTab,
        screen.prepare?.web ?? [],
        theme,
        config,
        width,
        consoleErrors,
      ),
    ]);
  } catch (error) {
    return {
      ...base,
      status: 'error',
      note: error instanceof Error ? error.message : String(error),
    };
  }
  await write(join(config.outDir, `${name}.mockup.png`), mockupPng);
  await write(join(config.outDir, `${name}.web.png`), webPng);
  const result = comparePngs(mockupPng, webPng, config.pixelTolerance);
  if ('sizeMismatch' in result) {
    return { ...base, status: 'over', note: `size: ${result.sizeMismatch}` };
  }
  if (result.diff !== undefined) await write(join(config.outDir, `${name}.diff.png`), result.diff);
  return {
    ...base,
    status: result.fraction > config.threshold ? 'over' : 'ok',
    different: result.different,
    fraction: result.fraction,
    ...(result.where === '' ? {} : { note: result.where }),
  };
}

async function main(): Promise<number> {
  const config = loadFidelityConfig();
  if (config.mode === 'off') {
    console.log('fidelity: mode off (OT_WEB_FIDELITY_MODE), nothing to do');
    return 0;
  }
  if (!existsSync(join(WEB_DIST, 'index.html'))) {
    console.error(
      'fidelity: packages/web/dist is missing; run `pnpm --filter @otheater/web build`',
    );
    return 2;
  }
  const outDir = resolve(PACKAGE_ROOT, config.outDir);
  const resolved: FidelityConfig = { ...config, outDir };
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const [mockupServer, webServer] = await Promise.all([
    serveFolder(MOCKUP_ROOT),
    serveFolder(WEB_DIST),
  ]);
  let browser: Browser | undefined;
  const rows: Row[] = [];
  try {
    browser = await chromium.launch({ headless: true });
    for (const theme of THEMES) {
      for (const width of resolved.widths) {
        for (const screen of SCREENS) {
          const row = await compareScreen(
            browser,
            resolved,
            `${mockupServer.origin}/app.html`,
            // The bundle is the one the daemon serves (data mode `api`); with no daemon here, the
            // comparison asks for the mockup's examples (`?data=sample`, P2b of docs/32).
            `${webServer.origin}/?data=sample`,
            theme,
            width,
            screen,
          );
          rows.push(row);
          console.log(
            `${row.status.padEnd(5)} ${theme} ${String(width)} ${screen.id}: ${
              row.fraction === undefined
                ? (row.note ?? '')
                : `${percent(row.fraction)}${row.fraction > config.threshold / 4 && row.note !== undefined ? ` (${row.note})` : ''}`
            }`,
          );
        }
      }
    }
  } finally {
    await browser?.close();
    await Promise.all([mockupServer.close(), webServer.close()]);
  }

  await write(join(outDir, 'report.json'), JSON.stringify({ config: resolved, rows }, null, 2));
  await write(join(outDir, 'report.md'), reportMarkdown(resolved, rows));
  const bad = rows.filter((row) => row.status !== 'ok');
  console.log(
    `fidelity: ${String(rows.length)} captures, ${String(bad.length)} over the limit or with an error; ${String(PENDING_SCREENS.length)} screens pending; report in ${outDir}`,
  );
  return bad.length > 0 && resolved.mode === 'fail' ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(
    error instanceof FidelityConfigError
      ? `fidelity: ${error.message}`
      : `fidelity: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  process.exitCode = 2;
}
