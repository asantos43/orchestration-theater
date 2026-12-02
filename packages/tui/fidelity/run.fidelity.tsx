// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parseAnsi } from './ansi-grid.js';
import { compareScreen, type ScreenResult } from './compare.js';
import { MOCKUP_SIZE, readFidelityConfig } from './fidelity.config.js';
import { FIXTURES, layoutText, MOCKUP_ADDRESS, seedMockupData } from './fixtures.js';
import { parseMockup } from './mockup-grid.js';
import { diffText, json, markdown, violations } from './report.js';
import { useChalkLevel } from '../src/color.test-support.js';
import { cleanupApps, renderApp, TEST_UI_SETTINGS } from '../src/ink.test-support.js';
import { fakeOnline, MemoryLayoutFile } from '../src/layout.test-support.js';

/**
 * The comparison of the TUI with the mockup (P22a of Phase 12, N402). It draws each screen of
 * `docs/framework-ideas/mockup/tui.html` in the TUI over `ink-testing-library` (140x42, the theme
 * `otheater`, the margins of the mockup, truecolor), compares it with the grid of the mockup cell by
 * cell, writes the report and the diffs to `out/` and, in `fail` mode, fails when a screen goes over
 * the limits of `fidelity.config.ts`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const MOCKUP = resolve(here, '../../../docs/framework-ideas/mockup/tui.html');
const OUT = process.env.OT_TUI_FIDELITY_OUT ?? join(here, 'out');

it('the TUI follows the mockup', async () => {
  const config = readFidelityConfig();
  if (config.mode === 'off') return;
  const mockup = parseMockup(readFileSync(MOCKUP, 'utf8'));
  expect(mockup.screens.length).toBeGreaterThan(0);

  const restore = await useChalkLevel(3);
  const results: ScreenResult[] = [];
  const skipped: string[] = [];
  try {
    for (const screen of mockup.screens) {
      const fixture = FIXTURES.find((item) => item.id === screen.id);
      if (
        fixture === undefined ||
        (config.screens.length > 0 && !config.screens.includes(screen.id))
      ) {
        skipped.push(screen.id);
        continue;
      }
      const file = new MemoryLayoutFile();
      file.text = layoutText(fixture);
      const online = fakeOnline({ file, address: MOCKUP_ADDRESS });
      seedMockupData(online.stores);
      const app = await renderApp({
        connector: online.connector,
        size: MOCKUP_SIZE,
        systemLocale: 'pt_BR.UTF-8',
        settings: {
          ...TEST_UI_SETTINGS,
          theme: 'otheater',
          tuiLayout: {
            ...TEST_UI_SETTINGS.tuiLayout,
            density: 'comfortable',
            columns: fixture.columns ?? 'two',
          },
        },
      });
      await app.waitForText(MOCKUP_ADDRESS);
      await app.settle();
      const frame = app.rawFrame();
      app.unmount();
      cleanupApps();
      results.push(
        compareScreen(mockup, screen.id, screen.title, screen.grid, parseAnsi(frame), MOCKUP_SIZE),
      );
    }
  } finally {
    restore();
  }

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'report.md'), markdown(results, skipped, config));
  writeFileSync(join(OUT, 'report.json'), json(results, skipped, config));
  for (const result of results) writeFileSync(join(OUT, `${result.id}.diff.txt`), diffText(result));

  expect(results.length).toBeGreaterThan(0);
  if (config.mode === 'fail') {
    expect(violations(results, config)).toEqual([]);
  }
});
