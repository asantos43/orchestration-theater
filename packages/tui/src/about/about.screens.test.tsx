// SPDX-License-Identifier: MPL-2.0
import type { UiSettings } from '@otheater/client';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupApps, renderApp, TEST_UI_SETTINGS, waitFor } from '../ink.test-support.js';
import { fakeOnline, seedStores } from '../layout.test-support.js';
import { MemoryAboutSeenStore } from './seen.js';

/**
 * The window "Sobre o OTheater" and the splash inside the whole app (N404): the three ways to open
 * the window (the palette, the link of the help, the splash at start), and the three modes of
 * `ui.about.splash`. The daemon is a fake that is online (N57); no browser is opened.
 */

afterEach(cleanupApps);

const SIZE = { columns: 140, rows: 42 };
const F1 = '\x1bOP';

function withAbout(about: Partial<UiSettings['about']>): UiSettings {
  return { ...TEST_UI_SETTINGS, about: { ...TEST_UI_SETTINGS.about, ...about } };
}

async function open(settings: UiSettings = TEST_UI_SETTINGS, aboutSeen?: MemoryAboutSeenStore) {
  const online = fakeOnline();
  seedStores(online.stores);
  return renderApp({ connector: online.connector, size: SIZE, settings, aboutSeen });
}

describe('the window "Sobre o OTheater"', () => {
  it('opens from the palette, shows the curtain and the keys, and Esc closes it', async () => {
    const app = await open();
    await app.waitForText('127.0.0.1');
    app.press(F1);
    await app.waitForText('Command palette');
    app.press('About');
    await app.waitForText('About OTheater');
    app.press('\r');
    const frame = await app.waitForText('Version and build');
    expect(frame).toContain('█');
    expect(frame).toContain('MPL-2.0');
    expect(frame).toContain('r repository');
    app.press('\x1b');
    await waitFor(
      () => !app.frame().includes('Version and build') || undefined,
      'the window closed',
    );
  });

  it('opens from the link "a About" in the footer of the help', async () => {
    const app = await open();
    await app.waitForText('127.0.0.1');
    app.press(F1);
    await app.waitForText('Command palette');
    app.press('keyboard shortcuts');
    await app.waitForText('Show the keyboard shortcuts');
    app.press('\r');
    const help = await app.waitForText('a About');
    expect(help).not.toContain('Version and build');
    app.press('a');
    await app.waitForText('Version and build');
  });
});

describe('the splash of the start', () => {
  it('always: it takes the whole screen, then any key goes on to the app', async () => {
    const app = await open(withAbout({ splash: 'always', splashSeconds: 30 }));
    const splash = await app.waitForText('any key continues');
    expect(splash).toContain('█');
    expect(splash).toContain('OTheater 0.0.0');
    // It is not an overlay: nothing of the screen of the app shows through.
    expect(splash).not.toContain('SCENARIOS');
    app.press('x');
    await app.waitForText('SCENARIOS');
  });

  it('off: no splash, even with a store that has not seen it', async () => {
    const store = new MemoryAboutSeenStore(false);
    const app = await open(withAbout({ splash: 'off' }), store);
    await app.waitForText('SCENARIOS');
    expect(app.frame()).not.toContain('any key continues');
    expect(await store.seen()).toBe(false);
  });

  it('first_run: shown once, and the mark says it was seen', async () => {
    const store = new MemoryAboutSeenStore(false);
    const first = await open(withAbout({ splash: 'first_run', splashSeconds: 30 }), store);
    await first.waitForText('any key continues');
    expect(await store.seen()).toBe(true);
    first.unmount();
    const second = await open(withAbout({ splash: 'first_run', splashSeconds: 30 }), store);
    await second.waitForText('SCENARIOS');
    expect(second.frame()).not.toContain('any key continues');
  });
});
