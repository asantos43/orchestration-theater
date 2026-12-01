// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { clampChatWidth, maxChatWidth } from './chat-width.js';
import { CHAT_DEFAULT_WIDTH, DEFAULT_OPEN_TABS, TAB_IDS, webDefaultLayout } from './defaults.js';
import { detectBrowserLocale, localeFromTag } from './i18n.js';
import { TabRegistry } from './registry.js';
import {
  createStorageLayoutFile,
  LAYOUT_ASIDE_KEY,
  LAYOUT_KEY,
  readStored,
  writeStored,
  type KeyValueStorage,
} from './storage.js';
import { applyTheme, isThemeMode, nextThemeMode, readThemeMode, saveThemeMode } from './theme.js';

function memory(): KeyValueStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

describe('the width of the chat', () => {
  it('leaves room for the side bar, the narrowest work panel and the handle', () => {
    expect(maxChatWidth(1440, 240)).toBe(1440 - 240 - 320 - 6);
  });

  it('is never below the narrowest chat, even in a small window', () => {
    expect(maxChatWidth(600, 240)).toBe(340);
  });

  it('holds a width between the narrowest and the widest, rounded', () => {
    expect(clampChatWidth(100, 1440, 240)).toBe(340);
    expect(clampChatWidth(5000, 1440, 240)).toBe(874);
    expect(clampChatWidth(480.4, 1440, 240)).toBe(480);
    expect(clampChatWidth(CHAT_DEFAULT_WIDTH, 1440, 240)).toBe(480);
  });
});

describe('the registry of tabs', () => {
  const Pane = () => null;

  it('lists the tabs in the order of registration', () => {
    const registry = new TabRegistry([{ id: 'a', labelKey: 'tabs.a', Pane }]);
    registry.register({ id: 'b', labelKey: 'tabs.b', Pane });
    expect(registry.list().map((tab) => tab.id)).toEqual(['a', 'b']);
    expect(registry.has('b')).toBe(true);
    expect(registry.get('c')).toBeUndefined();
  });

  it('refuses an id that is already registered', () => {
    const registry = new TabRegistry([{ id: 'a', labelKey: 'tabs.a', Pane }]);
    expect(() => registry.register({ id: 'a', labelKey: 'tabs.a', Pane })).toThrow(
      /already registered/,
    );
  });
});

describe('the theme', () => {
  it('cycles system, light, dark and back', () => {
    expect(nextThemeMode('system')).toBe('light');
    expect(nextThemeMode('light')).toBe('dark');
    expect(nextThemeMode('dark')).toBe('system');
  });

  it('puts data-theme on the root for light and dark, and removes it for system', () => {
    const root = document.createElement('html');
    applyTheme('dark', root);
    expect(root.dataset.theme).toBe('dark');
    applyTheme('system', root);
    expect(root.dataset.theme).toBeUndefined();
  });

  it('reads the saved mode and falls back to system for anything else', () => {
    const storage = memory();
    expect(readThemeMode(storage)).toBe('system');
    saveThemeMode('light', storage);
    expect(readThemeMode(storage)).toBe('light');
    writeStored('theme', 'purple', storage);
    expect(readThemeMode(storage)).toBe('system');
    expect(isThemeMode('dark')).toBe(true);
    expect(isThemeMode(3)).toBe(false);
  });
});

describe('the browser storage', () => {
  it('works with no storage and with one that throws', () => {
    expect(readStored('x', undefined)).toBeUndefined();
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readStored('x', broken)).toBeUndefined();
    expect(() => {
      writeStored('x', '1', broken);
    }).not.toThrow();
  });

  it('answers with the layout of the mockup until something is saved', async () => {
    const file = createStorageLayoutFile(memory());
    const first = JSON.parse((await file.read()) ?? '') as {
      openTabs: string[];
      chatWidth: number;
    };
    expect(first.openTabs).toEqual([...DEFAULT_OPEN_TABS]);
    expect(first.chatWidth).toBe(480);
    expect(webDefaultLayout().openTabs).toEqual([...DEFAULT_OPEN_TABS]);
    for (const id of DEFAULT_OPEN_TABS) expect(TAB_IDS).toContain(id);
  });

  it('keeps an unusable record aside', async () => {
    const storage = memory();
    const file = createStorageLayoutFile(storage);
    await file.write('not json');
    expect(await file.setAside()).toBe(true);
    expect(readStored(LAYOUT_KEY, storage)).toBeUndefined();
    expect(readStored(LAYOUT_ASIDE_KEY, storage)).toBe('not json');
    expect(await file.setAside()).toBe(false);
  });
});

describe('the language', () => {
  it('maps the tags of the browser to the two catalogs', () => {
    expect(localeFromTag('pt')).toBe('pt-BR');
    expect(localeFromTag('pt-PT')).toBe('pt-BR');
    expect(localeFromTag('en-GB')).toBe('en');
    expect(localeFromTag('fr')).toBe('en');
    expect(localeFromTag(undefined)).toBe('en');
    expect(detectBrowserLocale(['fr', 'pt-BR', 'en'])).toBe('pt-BR');
    expect(detectBrowserLocale([])).toBe('en');
  });
});
