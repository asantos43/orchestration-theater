// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_RUNTIME_SETTINGS,
  desktopSettingsFromRows,
  effectiveLocale,
  parseConfigRows,
  parseDesktopSettings,
  parseQuickChatSettings,
  runtimeSettingsFromConfig,
} from './settings.js';

describe('parseDesktopSettings', () => {
  it('gives the defaults of docs/33 for nothing', () => {
    expect(parseDesktopSettings(undefined)).toEqual(DEFAULT_DESKTOP_SETTINGS);
    expect(DEFAULT_DESKTOP_SETTINGS).toEqual({
      close: 'tray',
      start: 'manual',
      instance: 'single',
      noService: 'assistant',
      zoom: 'remember',
      gpu: 'auto',
      updateRestart: 'idle',
      aboutSplash: 'first_run',
      aboutSplashMinMs: 2_500,
    });
  });

  it('reads every key by its name in the config file', () => {
    expect(
      parseDesktopSettings({
        close: 'quit',
        start: 'login',
        instance: 'multi',
        no_service: 'message',
        zoom: 'reset',
        gpu: 'off',
        update_restart: 'next_start',
        about: { splash: 'always', splash_min: 4_000 },
      }),
    ).toEqual({
      close: 'quit',
      start: 'login',
      instance: 'multi',
      noService: 'message',
      zoom: 'reset',
      gpu: 'off',
      updateRestart: 'next_start',
      aboutSplash: 'always',
      aboutSplashMinMs: 4_000,
    });
  });

  it('takes app.desktop.about.splash_min from 0 to 10s, and the default for the rest (N463)', () => {
    const min = (value: unknown) =>
      parseDesktopSettings({ about: { splash_min: value } }).aboutSplashMinMs;
    expect(min(0)).toBe(0);
    expect(min(1)).toBe(1);
    expect(min(10_000)).toBe(10_000);
    for (const bad of [10_001, -1, 1.5, '3s', null, undefined, Number.NaN]) {
      expect(min(bad), String(bad)).toBe(2_500);
    }
  });

  it('falls back to the default for a value the daemon would refuse', () => {
    expect(
      parseDesktopSettings({
        close: 'minimize',
        zoom: 3,
        gpu: null,
        instance: ['single'],
        about: { splash: 'sometimes' },
      }),
    ).toEqual(DEFAULT_DESKTOP_SETTINGS);
    expect(parseDesktopSettings('tray')).toEqual(DEFAULT_DESKTOP_SETTINGS);
    expect(parseDesktopSettings([])).toEqual(DEFAULT_DESKTOP_SETTINGS);
    expect(parseDesktopSettings({ about: 'always' })).toEqual(DEFAULT_DESKTOP_SETTINGS);
  });
});

describe('desktopSettingsFromRows', () => {
  it('puts the leaves of `ot config get --json` back as the object', () => {
    const rows = [
      { path: 'app.desktop.close', value: 'quit' },
      { path: 'app.desktop.no_service', value: 'message' },
      { path: 'app.desktop.about.splash', value: 'off' },
      { path: 'app.desktop.about.splash_min', value: 0 },
      { path: 'app.keymap.preset', value: 'agents' },
    ];
    expect(desktopSettingsFromRows(rows)).toEqual({
      ...DEFAULT_DESKTOP_SETTINGS,
      close: 'quit',
      noService: 'message',
      aboutSplash: 'off',
      aboutSplashMinMs: 0,
    });
  });
});

describe('parseConfigRows', () => {
  it('reads an array of rows and drops what is not a row', () => {
    expect(
      parseConfigRows('[{"path":"a.b","value":1},{"value":2},"x",{"path":"c","value":"d"}]'),
    ).toEqual([
      { path: 'a.b', value: 1 },
      { path: 'c', value: 'd' },
    ]);
  });

  it('is undefined for anything that is not an array', () => {
    expect(parseConfigRows('')).toBeUndefined();
    expect(parseConfigRows('not json')).toBeUndefined();
    expect(parseConfigRows('{"path":"a"}')).toBeUndefined();
  });
});

describe('runtimeSettingsFromConfig', () => {
  it('has defaults for an empty config', () => {
    expect(runtimeSettingsFromConfig({})).toEqual(DEFAULT_RUNTIME_SETTINGS);
  });

  it('reads the desktop keys, the language and the keymap', () => {
    const settings = runtimeSettingsFromConfig({
      app: {
        desktop: { close: 'quit' },
        keymap: {
          preset: 'classic',
          overrides: {
            'chat.send': 'Ctrl+Enter',
            'layout.toggleSidebar': ['Ctrl+B', 'F9'],
            bad: 3,
            worse: ['a', 1],
          },
        },
      },
      ui: { locale: 'pt-BR' },
    });
    expect(settings.desktop.close).toBe('quit');
    expect(settings.locale).toBe('pt-BR');
    expect(settings.keymapPreset).toBe('classic');
    expect(settings.keymapOverrides).toEqual({
      'chat.send': 'Ctrl+Enter',
      'layout.toggleSidebar': ['Ctrl+B', 'F9'],
    });
  });

  it('keeps the default preset for one that does not exist', () => {
    expect(runtimeSettingsFromConfig({ app: { keymap: { preset: 'emacs' } } }).keymapPreset).toBe(
      'claude',
    );
  });
});

describe('app.deep_link (Phase 13, P6b)', () => {
  it('is on by default and by a value that does not exist, and off when the config says so', () => {
    expect(DEFAULT_RUNTIME_SETTINGS.deepLink).toBe('on');
    expect(runtimeSettingsFromConfig({}).deepLink).toBe('on');
    expect(runtimeSettingsFromConfig({ app: { deep_link: 'off' } }).deepLink).toBe('off');
    expect(runtimeSettingsFromConfig({ app: { deep_link: 'on' } }).deepLink).toBe('on');
    expect(runtimeSettingsFromConfig({ app: { deep_link: 'maybe' } }).deepLink).toBe('on');
    expect(runtimeSettingsFromConfig({ app: { deep_link: false } }).deepLink).toBe('on');
  });
});

describe('app.quick_chat (Phase 13, P6c)', () => {
  it('is Ctrl+Alt+K and a new chat by default and for what is not an object', () => {
    expect(DEFAULT_RUNTIME_SETTINGS.quickChat).toEqual({
      shortcut: 'Ctrl+Alt+K',
      target: 'new_chat',
    });
    expect(runtimeSettingsFromConfig({}).quickChat).toEqual(DEFAULT_RUNTIME_SETTINGS.quickChat);
    expect(parseQuickChatSettings('x')).toEqual(DEFAULT_RUNTIME_SETTINGS.quickChat);
  });

  it('reads the shortcut as off or in its canonical spelling, and the target by its three modes', () => {
    const read = (quick_chat: unknown) =>
      runtimeSettingsFromConfig({ app: { quick_chat } }).quickChat;
    expect(read({ shortcut: 'off', target: 'ask' })).toEqual({ shortcut: 'off', target: 'ask' });
    expect(read({ shortcut: ' OFF ' }).shortcut).toBe('off');
    expect(read({ shortcut: 'cmd+shift+space' }).shortcut).toBe('Shift+Cmd+Space');
    expect(read({ target: 'last_scenario' }).target).toBe('last_scenario');
  });

  it('falls back to the default for a value the daemon would refuse', () => {
    const read = (quick_chat: unknown) =>
      runtimeSettingsFromConfig({ app: { quick_chat } }).quickChat;
    for (const shortcut of ['nonsense', 'Ctrl+', '', 42, null, ['Ctrl+K']]) {
      expect(read({ shortcut }).shortcut, String(shortcut)).toBe('Ctrl+Alt+K');
    }
    for (const target of ['elsewhere', 1, null, undefined]) {
      expect(read({ target }).target, String(target)).toBe('new_chat');
    }
  });
});

describe('effectiveLocale', () => {
  it('follows the setting, or the system for auto', () => {
    expect(effectiveLocale('en', 'pt-BR')).toBe('en');
    expect(effectiveLocale('pt-BR', 'en-US')).toBe('pt-BR');
    expect(effectiveLocale('auto', 'pt-PT')).toBe('pt-BR');
    expect(effectiveLocale('auto', 'de-DE')).toBe('en');
    expect(effectiveLocale('fr', 'pt-BR')).toBe('pt-BR');
  });
});
