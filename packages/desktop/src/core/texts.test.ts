// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCALES_DIR } from './app.test-support.js';
import { loadDesktopTexts, translatorFor, type DesktopCatalog } from './texts.js';

function leaves(catalog: DesktopCatalog, prefix = ''): string[] {
  return Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`),
  );
}

/** The keys `app.ts` asks for (a `reason` is one per reason of `NoServiceReason`, a `hint` one per mode). */
const USED_KEYS = [
  'noService.title',
  'noService.configure',
  'noService.retry',
  'noService.quit',
  'noService.reason.no_daemon',
  'noService.reason.serve_off',
  'noService.reason.unreachable',
  'noService.hint.assistant',
  'noService.hint.message',
  'noService.initFailed.title',
  'noService.initFailed.message',
  'otMissing.title',
  'otMissing.message',
  'tray.show',
  'tray.quick',
  'tray.about',
  'about.windowTitle',
  'tray.quit',
  'tray.tooltip',
  'deepLink.rejected.title',
  'deepLink.rejected.reason.scheme',
  'deepLink.rejected.reason.route',
  'deepLink.rejected.reason.id',
  'deepLink.rejected.reason.length',
  'deepLink.rejected.reason.disabled',
  'quickChat.sent.title',
  'quickChat.sent.message',
  'quickChat.shortcutRefused.title',
  'quickChat.shortcutRefused.message',
];

describe('the catalogs of the app', () => {
  it('have the same keys in both languages', async () => {
    const texts = await loadDesktopTexts(LOCALES_DIR);
    expect(leaves(texts['pt-BR']).sort()).toEqual(leaves(texts.en).sort());
  });

  it('have every key the app uses, with a text', async () => {
    const texts = await loadDesktopTexts(LOCALES_DIR);
    for (const language of ['en', 'pt-BR'] as const) {
      const t = translatorFor(texts, language);
      for (const key of USED_KEYS) {
        expect(t(key), `${language}: ${key}`).not.toBe(key);
        expect(t(key).trim()).not.toBe('');
      }
    }
  });

  it('use the same placeholders in both languages', async () => {
    const texts = await loadDesktopTexts(LOCALES_DIR);
    const en = translatorFor(texts, 'en');
    const pt = translatorFor(texts, 'pt-BR');
    const holes = (text: string): string[] => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
    for (const key of USED_KEYS) expect(holes(pt(key)), key).toEqual(holes(en(key)));
  });
});

describe('translatorFor', () => {
  const texts = {
    en: { a: { b: 'Hello {{name}}, {{name}}!' }, only: 'English only' },
    'pt-BR': { a: { b: 'Olá {{name}}' } },
  };

  it('fills the placeholders', () => {
    expect(translatorFor(texts, 'en')('a.b', { name: 'Ana' })).toBe('Hello Ana, Ana!');
    expect(translatorFor(texts, 'pt-BR')('a.b', { name: 7 })).toBe('Olá 7');
  });

  it('leaves a placeholder with no value as it is', () => {
    expect(translatorFor(texts, 'en')('a.b')).toBe('Hello {{name}}, {{name}}!');
  });

  it('falls back to English, then to the key', () => {
    expect(translatorFor(texts, 'pt-BR')('only')).toBe('English only');
    expect(translatorFor(texts, 'pt-BR')('a.missing')).toBe('a.missing');
    expect(translatorFor(texts, 'en')('a')).toBe('a');
  });
});

describe('loadDesktopTexts', () => {
  it('names the file when it is missing', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ot-desktop-texts-'));
    try {
      await expect(loadDesktopTexts(folder)).rejects.toThrow(/desktop\.json/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('refuses a catalog that is not a tree of texts', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ot-desktop-texts-'));
    try {
      for (const language of ['en', 'pt-BR']) {
        await mkdir(join(folder, language), { recursive: true });
        await writeFile(join(folder, language, 'desktop.json'), '{"a":1}', 'utf8');
      }
      await expect(loadDesktopTexts(folder)).rejects.toThrow(/not a tree of texts/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
