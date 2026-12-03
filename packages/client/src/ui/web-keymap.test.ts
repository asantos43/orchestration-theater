// SPDX-License-Identifier: MPL-2.0
import { APP_KEYMAP_PRESETS } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { claudeMacCombo, DEFAULT_UI_REGISTRY } from './default-registry.js';
import { derivePalette, deriveHelp } from './derive.js';
import { isBrowserReserved, matchKey, resolveKeymap, type ResolvedKeymap } from './keymap.js';

/** The keymap of the web (P10 of docs/32): the three presets of `app.keymap.preset`, N39. */

function webKeymap(
  preset: string,
  platform: 'mac' | 'other' = 'other',
  overrides: Record<string, string | readonly string[]> = {},
): ResolvedKeymap {
  const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
    surface: 'web',
    preset,
    overrides,
    environment: { platform, tmux: false, vscode: false },
  });
  if (!result.ok) throw new Error(result.errors.map((error) => error.message).join('; '));
  return result.keymap;
}

describe('the keymap of the web', () => {
  it('resolves in the three presets, with no repeated shortcut', () => {
    for (const preset of APP_KEYMAP_PRESETS)
      for (const platform of ['other', 'mac'] as const)
        expect(webKeymap(preset, platform).bindings.size).toBeGreaterThan(0);
  });

  it('follows the table of N39 in the `claude` preset', () => {
    const keymap = webKeymap('claude');
    const keyOf = (id: string) => keymap.bindings.get(id)?.[0];
    expect(keyOf('palette.open')).toBe('Ctrl+K');
    expect(keyOf('navigation.search')).toBe('Ctrl+Shift+K');
    expect(keymap.bindings.get('help.show')).toEqual(['Ctrl+/', 'F1']);
    expect(keyOf('tabs.open.settings')).toBe('Ctrl+,');
    expect(keyOf('layout.toggleSidebar')).toBe('Ctrl+B');
    expect(keyOf('layout.togglePanel')).toBe('Ctrl+.');
    expect(keyOf('layout.closePanel')).toBe('Ctrl+\\');
    expect(keyOf('layout.focusNext')).toBe('F6');
    expect(keyOf('layout.focusPrev')).toBe('Shift+F6');
    expect(keyOf('scenarios.new')).toBe('Ctrl+Shift+O');
    expect(keyOf('scenarios.next')).toBe('Ctrl+Shift+]');
    expect(keyOf('scenarios.prev')).toBe('Ctrl+Shift+[');
    expect(keyOf('scenarios.go1')).toBe('Ctrl+1');
    expect(keyOf('scenarios.go9')).toBe('Ctrl+9');
    expect(keyOf('scenarios.reopen')).toBe('Ctrl+Shift+T');
    expect(keyOf('navigation.back')).toBe('Alt+Left');
    expect(keyOf('navigation.forward')).toBe('Alt+Right');
    expect(keyOf('scenarios.rename')).toBe('Ctrl+Alt+R');
    expect(keymap.bindings.get('scenarios.archive')).toEqual([
      'Ctrl+Shift+Backspace',
      'Ctrl+Alt+A',
    ]);
    expect(keyOf('scenarios.copyLink')).toBe('Ctrl+Alt+L');
    expect(keyOf('tabs.open.overview')).toBe('Ctrl+Alt+N');
    expect(keyOf('tabs.openFiles')).toBe('Ctrl+Shift+F');
  });

  it('turns Ctrl into Cmd on macOS, except in Ctrl+Tab and Ctrl+`', () => {
    const keymap = webKeymap('claude', 'mac');
    expect(keymap.bindings.get('palette.open')).toEqual(['Cmd+K']);
    expect(keymap.bindings.get('scenarios.archive')).toEqual(['Shift+Cmd+Backspace', 'Alt+Cmd+A']);
    expect(claudeMacCombo('Ctrl+Tab')).toBe('Ctrl+Tab');
    expect(claudeMacCombo('Ctrl+`')).toBe('Ctrl+`');
    expect(claudeMacCombo('Ctrl+Shift+K')).toBe('Cmd+Shift+K');
  });

  it('keeps what a browser reserves out of every preset', () => {
    for (const preset of APP_KEYMAP_PRESETS)
      for (const platform of ['other', 'mac'] as const)
        for (const [id, combos] of webKeymap(preset, platform).bindings)
          for (const combo of combos)
            expect(isBrowserReserved(combo), `${preset}/${platform}: ${id} ${combo}`).toBe(false);
  });

  it('gives the web the terminal keys that make sense in `agents` and in `classic`', () => {
    expect(webKeymap('agents').bindings.get('layout.toggleSidebar')).toEqual(['Alt+S']);
    expect(webKeymap('classic').bindings.get('layout.toggleSidebar')).toEqual(['Ctrl+B']);
    expect(webKeymap('classic').bindings.get('palette.open')).toEqual(['Ctrl+K', 'F1']);
  });

  it('gives the actions only the web has keys in `agents` and `classic` (P10b, N416)', () => {
    const agents = webKeymap('agents').bindings;
    const classic = webKeymap('classic').bindings;
    const claude = webKeymap('claude').bindings;
    // The owner's table of 2026-12-03: `agents` takes the Alt family.
    const table: Record<string, readonly string[]> = {
      'layout.closePanel': ['Alt+Shift+J'],
      'tabs.openFiles': ['Alt+Shift+F'],
      'scenarios.new': ['Alt+N'],
      'scenarios.next': ['Alt+]'],
      'scenarios.prev': ['Alt+['],
      'scenarios.go1': ['Alt+1'],
      'scenarios.go9': ['Alt+9'],
      'scenarios.reopen': ['Alt+Shift+T'],
      'scenarios.rename': ['Alt+R'],
      'scenarios.archive': ['Alt+Shift+A'],
      'scenarios.copyLink': ['Alt+L'],
      'navigation.search': ['Alt+Shift+K'],
      'navigation.back': ['Alt+Left'],
      'navigation.forward': ['Alt+Right'],
      'tabs.open.overview': ['Alt+O'],
    };
    for (const [id, combos] of Object.entries(table)) {
      expect(agents.get(id), id).toEqual(combos);
      // `classic` takes the keys of `claude` for them.
      expect(classic.get(id), id).toEqual(claude.get(id));
      expect(classic.get(id)?.length, id).toBeGreaterThan(0);
    }
    // Away from what a browser may keep for its menus [N].
    for (const combos of agents.values())
      for (const combo of combos) expect(['Alt+D', 'Alt+E', 'Alt+F']).not.toContain(combo);
  });

  it('matches a key press to its action', () => {
    const keymap = webKeymap('claude');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+Shift+O')).toBe('scenarios.new');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'F1')).toBe('help.show');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+Q')).toBeUndefined();
  });

  it('lists in the palette and the help only what the web has', () => {
    const keymap = webKeymap('claude');
    const ids = derivePalette(DEFAULT_UI_REGISTRY, keymap).map((row) => row.id);
    expect(ids).toContain('palette.open');
    expect(ids).toContain('scenarios.rename');
    expect(ids).toContain('tabs.open.overview');
    expect(ids).not.toContain('app.quit');
    expect(ids).not.toContain('chat.scrollUp');
    expect(ids).not.toContain('input.submit');
    // The nine "go to scenario" shortcuts are not lines of the palette: the scenarios already are.
    expect(ids).not.toContain('scenarios.go1');
    const help = deriveHelp(DEFAULT_UI_REGISTRY, keymap)
      .flatMap((group) => group.rows)
      .map((row) => row.id);
    expect(help).toContain('scenarios.go1');
    expect(help).not.toContain('layout.narrowChat');
  });

  it('refuses an override that repeats a shortcut, with the check of the terminal', () => {
    const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
      surface: 'web',
      preset: 'claude',
      overrides: { 'scenarios.rename': 'Ctrl+K' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((error) => error.code)).toContain('duplicate');
  });

  it('accepts Cmd in an override (the terminal check is not the browser)', () => {
    const keymap = webKeymap('claude', 'other', { 'scenarios.rename': 'Cmd+Alt+R' });
    expect(keymap.bindings.get('scenarios.rename')).toEqual(['Alt+Cmd+R']);
  });

  it('warns about an override a browser keeps for itself, and not about the terminal', () => {
    const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
      surface: 'web',
      preset: 'claude',
      overrides: { 'scenarios.new': 'Ctrl+N', 'scenarios.rename': 'Ctrl+A' },
      environment: { platform: 'mac', tmux: true, vscode: true },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.map((warning) => warning.code)).toEqual(['browser_reserved']);
    expect(result.warnings[0]?.combo).toBe('Ctrl+N');
  });

  it('does not change the terminal: the same notices as before', () => {
    const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
      preset: 'classic',
      environment: { platform: 'mac', tmux: true, vscode: true },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const codes = result.warnings.map((warning) => warning.code);
    expect(codes).toContain('tmux_prefix');
    expect(codes).toContain('mac_fn');
  });
});
