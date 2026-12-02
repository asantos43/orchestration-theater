// SPDX-License-Identifier: MPL-2.0
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_UI_SETTINGS, type UiSettings } from '@otheater/client';
import { useChalkLevel } from './color.test-support.js';
import {
  cleanupApps,
  renderApp,
  TEST_UI_SETTINGS,
  waitFor,
  type RenderedApp,
} from './ink.test-support.js';
import { fakeOnline, seedStores, type FakeOnline } from './layout.test-support.js';

/**
 * The palette by sections, the theme picker with its live preview and the thick border of the
 * focus (N403, `drawPaleta`, `drawTema` and the `b-hot` of the mockup `tui.html`), over
 * `ink-testing-library` with a fake daemon that is online.
 */

let restore: (() => void) | undefined;
beforeAll(async () => {
  restore = await useChalkLevel(3);
});
afterAll(() => {
  restore?.();
});
afterEach(cleanupApps);

const SIZE = { columns: 140, rows: 42 };
/** The tests start from the thick border of the focus, which is the default of the app. */
const THICK_SETTINGS: UiSettings = { ...TEST_UI_SETTINGS, focusBorder: 'thick' };
/** `#ffb454` as a background and as a foreground: the thick border and the title chip of the focus, dark. */
const DARK_FOCUS = '48;2;255;180;84';
/** `#b36b00`: the same in the light twin. */
const LIGHT_FOCUS = '48;2;179;107;0';

async function open(
  settings: UiSettings = THICK_SETTINGS,
): Promise<{ app: RenderedApp; online: FakeOnline; calls: { path: string; body: unknown }[] }> {
  const online = fakeOnline();
  seedStores(online.stores);
  const calls: { path: string; body: unknown }[] = [];
  const fake = online.client as unknown as {
    call: (route: { path: string }, request?: { body?: unknown }) => unknown;
  };
  const original = fake.call.bind(online.client);
  fake.call = (route, request) => {
    if (route.path === '/v1/config') {
      calls.push({ path: route.path, body: request?.body });
      return Promise.resolve({});
    }
    return original(route, request);
  };
  const app = await renderApp({ connector: online.connector, size: SIZE, settings });
  await app.waitForText('127.0.0.1');
  return { app, online, calls };
}

async function openThemePicker(app: RenderedApp): Promise<void> {
  app.press('\x1bk');
  await app.waitForText('Command palette');
  app.press('theme');
  await app.waitForText('Change theme');
  app.press('\r');
  await app.waitForText('ui.theme: otheater');
}

describe('the palette by sections', () => {
  it('lists the screens first, then the commands and the scenarios, with the hints of the mockup', async () => {
    const { app } = await open();
    app.press('\x1bk');
    const first = await app.waitForText('Command palette');
    expect(first.indexOf('SCREENS')).toBeGreaterThan(-1);
    expect(first).toContain('enter');
    expect(first).toContain('tab');
    expect(first).toContain('esc');
    // the footer of the screen under it is the one of the palette (`footV`), not the shortcut bar
    expect(first).toContain('next section');
    // Tab goes to the first line of the next section: the commands, then the scenarios
    app.press('\t');
    const commands = await app.waitForText('COMMANDS');
    expect(commands.indexOf('SCREENS')).toBeLessThan(commands.indexOf('COMMANDS'));
    app.press('\t');
    const scenarios = await app.waitForText('Billing API');
    expect(scenarios).toContain('SCENARIOS');
    expect(scenarios.indexOf('COMMANDS')).toBeLessThan(scenarios.indexOf('SCENARIOS'));
    app.press('\x1b');
    await waitFor(
      () => !app.frame().includes('Command palette') || undefined,
      'the palette to close',
    );
  });

  it('ui.paletteLayout: flat has no section titles and no Tab hint', async () => {
    const { app } = await open({ ...THICK_SETTINGS, paletteLayout: 'flat' });
    app.press('\x1bk');
    const frame = await app.waitForText('Command palette');
    expect(frame).not.toContain('SCREENS');
    expect(frame).not.toContain('next section');
    expect(frame).toContain('Show or hide the side bar');
  });
});

describe('the theme picker', () => {
  it('shows the theme of the row at once, Esc goes back to the previous one', async () => {
    const { app } = await open();
    expect(app.rawFrame()).toContain(DARK_FOCUS);
    await openThemePicker(app);
    expect(app.frame()).toContain('Theme');
    app.press('\x1b[B');
    await waitFor(() => app.rawFrame().includes(LIGHT_FOCUS) || undefined, 'the light theme');
    expect(app.rawFrame()).not.toContain(DARK_FOCUS);
    app.press('\x1b');
    await waitFor(() => app.rawFrame().includes(DARK_FOCUS) || undefined, 'the previous theme');
    expect(app.rawFrame()).not.toContain(LIGHT_FOCUS);
    expect(app.frame()).not.toContain('ui.theme:');
  });

  it('Enter keeps the theme of the row and saves it in ui.theme', async () => {
    const { app, calls } = await open();
    await openThemePicker(app);
    app.press('\x1b[B');
    await waitFor(() => app.rawFrame().includes(LIGHT_FOCUS) || undefined, 'the light theme');
    app.press('\r');
    await waitFor(() => calls.length > 0 || undefined, 'the configuration to be written');
    expect(JSON.stringify(calls[0]?.body)).toContain('"path":["ui","theme"]');
    expect(JSON.stringify(calls[0]?.body)).toContain('"value":"otheater-light"');
    await waitFor(() => !app.frame().includes('ui.theme:') || undefined, 'the picker to close');
    expect(app.rawFrame()).toContain(LIGHT_FOCUS);
  });

  it('ui.themePreview: off moves the cursor without changing the screen until Enter', async () => {
    const { app } = await open({ ...THICK_SETTINGS, themePreview: 'off' });
    await openThemePicker(app);
    app.press('\x1b[B');
    await app.settle();
    expect(app.rawFrame()).toContain(DARK_FOCUS);
    expect(app.rawFrame()).not.toContain(LIGHT_FOCUS);
  });
});

describe('the border of the focus', () => {
  it('is thick (┏━┓) in the area that has the focus, and only there', async () => {
    const { app } = await open();
    const frame = app.frame();
    expect(frame).toContain('┏');
    expect(frame).toContain('┗');
    // the other areas keep the round border
    expect(frame).toContain('╭');
  });

  it('ui.focusBorder: round keeps the round border everywhere', async () => {
    const { app } = await open({ ...THICK_SETTINGS, focusBorder: 'round' });
    const frame = app.frame();
    expect(frame).not.toContain('┏');
    expect(frame).toContain('╭');
  });

  it('the defaults are the mockup', () => {
    expect(DEFAULT_UI_SETTINGS.focusBorder).toBe('thick');
    expect(DEFAULT_UI_SETTINGS.themePreview).toBe('live');
    expect(DEFAULT_UI_SETTINGS.paletteLayout).toBe('sections');
    expect(DEFAULT_UI_SETTINGS.keymap.preset).toBe('classic');
    expect(DEFAULT_UI_SETTINGS.keymap.labels).toBe('caret');
  });
});

describe('the keys of the mockup, the default of the app (N409)', () => {
  /** The defaults of the app for the keys: `classic` with the labels as the mockup writes them (`^B`). */
  const MOCKUP_KEYS: UiSettings = { ...THICK_SETTINGS, keymap: { ...DEFAULT_UI_SETTINGS.keymap } };

  it('the shortcut bar writes ^B, ^T, ^W and ^K', async () => {
    const { app } = await open(MOCKUP_KEYS);
    const frame = app.frame();
    for (const label of ['^B', '^T', '^W', '^K']) expect(frame, label).toContain(label);
    expect(frame).not.toContain('Alt+S');
  });

  it('Ctrl+K opens the palette, and the rows write their keys with the caret', async () => {
    const { app } = await open(MOCKUP_KEYS);
    app.press('\x0b');
    const frame = await app.waitForText('Command palette');
    expect(frame).toContain('^B');
    expect(frame).not.toContain('Ctrl+B');
  });
});
