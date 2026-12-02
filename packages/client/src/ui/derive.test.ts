// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UI_REGISTRY,
  derivePalette,
  deriveHelp,
  deriveShortcutBar,
  detectKeymapEnvironment,
  filterPalette,
  formatKeyLabel,
  jumpSection,
  paletteBlocks,
  paletteItemsOf,
  paletteLines,
  resolveKeymap,
  type UiPaletteItem,
  type UiTranslate,
} from './index.js';

function keymapOf(platform: string, overrides = {}, preset = 'agents') {
  const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
    preset,
    overrides,
    environment: detectKeymapEnvironment({}, platform),
  });
  if (!result.ok) throw new Error('keymap refused');
  return result.keymap;
}

/** A translator that shows the key and the parameters, enough to compare. */
const echo: UiTranslate = (key, params) =>
  params === undefined || Object.keys(params).length === 0
    ? key
    : `${key}(${Object.values(params).join(',')})`;

describe('labels', () => {
  it('writes the arrows as arrows and the Alt as Option on macOS', () => {
    expect(formatKeyLabel('Ctrl+Shift+Left', 'other')).toBe('Ctrl+Shift+←');
    expect(formatKeyLabel('Alt+S', 'other')).toBe('Alt+S');
    expect(formatKeyLabel('Alt+S', 'mac')).toBe('Option+S');
    expect(formatKeyLabel('F1', 'mac')).toBe('F1');
    expect(formatKeyLabel('not a key', 'other')).toBe('not a key');
  });

  it('ui.keymap.labels: caret writes a plain Ctrl key as the mockup does (^B, ^←) and leaves the others', () => {
    expect(formatKeyLabel('Ctrl+B', 'other', 'caret')).toBe('^B');
    expect(formatKeyLabel('Ctrl+Left', 'other', 'caret')).toBe('^←');
    expect(formatKeyLabel('Ctrl+Right', 'other', 'caret')).toBe('^→');
    expect(formatKeyLabel('Alt+S', 'other', 'caret')).toBe('Alt+S');
    expect(formatKeyLabel('Ctrl+Shift+Left', 'other', 'caret')).toBe('Ctrl+Shift+←');
    expect(formatKeyLabel('Ctrl+B', 'other', 'plain')).toBe('Ctrl+B');
    expect(formatKeyLabel('Ctrl+B', 'other')).toBe('Ctrl+B');
  });

  it('the palette and the bar take the style from the keymap', () => {
    const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
      preset: 'classic',
      environment: detectKeymapEnvironment({}, 'linux'),
      labels: 'caret',
    });
    if (!result.ok) throw new Error('keymap refused');
    const rows = derivePalette(DEFAULT_UI_REGISTRY, result.keymap);
    expect(rows.find((row) => row.id === 'layout.toggleSidebar')?.labels).toEqual(['^B']);
    expect(rows.find((row) => row.id === 'tabs.add')?.labels).toEqual(['^T']);
  });
});

describe('the keys of the mockup as the default (N409)', () => {
  function mockupKeymap() {
    const result = resolveKeymap(DEFAULT_UI_REGISTRY, {
      preset: 'classic',
      environment: detectKeymapEnvironment({}, 'linux'),
      labels: 'caret',
    });
    if (!result.ok) throw new Error('keymap refused');
    return result.keymap;
  }

  it('the bar shows ^B, ^T, ^W and ^K', () => {
    const labels = deriveShortcutBar(DEFAULT_UI_REGISTRY, mockupKeymap()).map((item) => item.label);
    expect(labels).toEqual(expect.arrayContaining(['^B', '^T', '^W', '^K']));
    expect(labels.join(' ')).not.toContain('Alt+');
  });

  it('the help writes the keys of the mockup, and the arrows of the chat as ^← and ^→', () => {
    const help = deriveHelp(DEFAULT_UI_REGISTRY, mockupKeymap());
    const layout = help.find((group) => group.id === 'layout');
    const labelsOf = (id: string) => layout?.rows.find((row) => row.id === id)?.labels;
    expect(labelsOf('layout.toggleSidebar')).toEqual(['^B']);
    expect(labelsOf('layout.narrowChat')).toEqual(['^←']);
    expect(labelsOf('layout.widenChat')).toEqual(['^→']);
  });
});

describe('the keys of the mockup (N35, N403)', () => {
  it('both presets resolve with no conflict, and Ctrl+T opens a tab in agents and in classic', () => {
    for (const preset of ['agents', 'classic']) {
      const keymap = keymapOf('linux', {}, preset);
      expect(keymap.bindings.get('tabs.add'), preset).toContain('Ctrl+T');
    }
    expect(keymapOf('linux').bindings.get('tabs.add')?.[0]).toBe('Alt+A');
  });

  it('the theme picker is a command of the palette with no key of its own', () => {
    const rows = derivePalette(DEFAULT_UI_REGISTRY, keymapOf('linux'));
    const theme = rows.find((row) => row.id === 'theme.open');
    expect(theme?.section).toBe('commands');
    expect(theme?.keys).toEqual([]);
  });

  it('the tabs are the screens of the palette, and the commands are the rest', () => {
    const rows = derivePalette(DEFAULT_UI_REGISTRY, keymapOf('linux'));
    expect(rows.find((row) => row.id === 'tabs.open.settings')?.section).toBe('screens');
    expect(rows.find((row) => row.id === 'layout.toggleSidebar')?.section).toBe('commands');
  });
});

describe('the palette by sections (N403, drawPaleta)', () => {
  const item = (id: string, section: UiPaletteItem['section'], title: string): UiPaletteItem => ({
    id,
    section,
    title,
    right: '',
  });
  const items: UiPaletteItem[] = [
    item('agent:1', 'agents', 'gpt-5@codex/conta-1'),
    item('cmd.b', 'commands', 'Ordenar'),
    item('scenario:1', 'scenarios', 'Billing API'),
    item('tab.a', 'screens', 'Visão geral'),
    item('cmd.a', 'commands', 'Abrir'),
  ];

  it('orders the sections as the mockup does: screens, commands, scenarios, agents', () => {
    const blocks = paletteBlocks(items, '');
    expect(blocks.map((block) => block.section)).toEqual([
      'screens',
      'commands',
      'scenarios',
      'agents',
    ]);
    expect(paletteLines(blocks).map((line) => line.id)).toEqual([
      'tab.a',
      'cmd.b',
      'cmd.a',
      'scenario:1',
      'agent:1',
    ]);
  });

  it('leaves out the sections with no line and filters by title or id, without accents', () => {
    expect(paletteBlocks(items, 'visao').map((block) => block.section)).toEqual(['screens']);
    expect(paletteBlocks(items, 'scenario:').map((block) => block.section)).toEqual(['scenarios']);
    expect(paletteBlocks(items, 'zzz')).toEqual([]);
  });

  it('flat is one list with no section', () => {
    const blocks = paletteBlocks(items, '', 'flat');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.section).toBeUndefined();
    expect(blocks[0]?.items).toHaveLength(items.length);
    expect(paletteBlocks(items, 'zzz', 'flat')).toEqual([]);
  });

  it('Tab goes to the first line of the next section and goes round; Shift+Tab goes back', () => {
    const blocks = paletteBlocks(items, '');
    expect(jumpSection(blocks, 'tab.a', 1)).toBe('cmd.b');
    expect(jumpSection(blocks, 'cmd.a', 1)).toBe('scenario:1');
    expect(jumpSection(blocks, 'agent:1', 1)).toBe('tab.a');
    expect(jumpSection(blocks, 'tab.a', -1)).toBe('agent:1');
    expect(jumpSection(blocks, undefined, 1)).toBe('tab.a');
    expect(jumpSection([], 'x', 1)).toBeUndefined();
    const one = paletteBlocks(items, 'visao');
    expect(jumpSection(one, 'tab.a', 1)).toBe('tab.a');
  });

  it('the lines of the registry carry the title and the first key at the right', () => {
    const rows = derivePalette(DEFAULT_UI_REGISTRY, keymapOf('linux'));
    const lines = paletteItemsOf(rows, echo);
    const sidebar = lines.find((line) => line.id === 'layout.toggleSidebar');
    expect(sidebar?.title).toBe('actions.layout.toggleSidebar');
    expect(sidebar?.right).toBe('Alt+S');
  });
});

describe('palette, help and bar are derived from the registry and the keymap', () => {
  it('lists every entry of the palette with the keys that are active', () => {
    const rows = derivePalette(DEFAULT_UI_REGISTRY, keymapOf('linux', { 'tabs.add': 'Alt+T' }));
    const add = rows.find((row) => row.id === 'tabs.add');
    expect(add?.keys).toEqual(['Alt+T']);
    expect(add?.labels).toEqual(['Alt+T']);
    expect(rows.find((row) => row.id === 'tabs.open.settings')?.labels).toEqual(['F5']);
    expect(rows.map((row) => row.id)).toContain('help.show');
    // "Sobre o OTheater" (N404) is in the palette and has no key of its own.
    expect(rows.find((row) => row.id === 'help.about')?.labels).toEqual([]);
  });

  it('shows the keys of macOS with Option', () => {
    const rows = derivePalette(DEFAULT_UI_REGISTRY, keymapOf('darwin'));
    expect(rows.find((row) => row.id === 'layout.toggleSidebar')?.labels).toEqual(['Option+S']);
  });

  it('groups the help by the order of the groups and keeps the entries with no key', () => {
    const help = deriveHelp(DEFAULT_UI_REGISTRY, keymapOf('linux', { 'layout.togglePanel': [] }));
    expect(help.map((group) => group.id)).toEqual([
      'layout',
      'tabs',
      'navigation',
      'decision',
      'input',
      'settings',
      'setup',
      'plugins',
      'workflows',
      'bundles',
      'agenda',
      'general',
    ]);
    const layout = help.find((group) => group.id === 'layout');
    expect(layout?.rows.find((row) => row.id === 'layout.togglePanel')?.keys).toEqual([]);
    expect(help.find((group) => group.id === 'tabs')?.rows.map((row) => row.id)).toContain(
      'tabs.open.overview',
    );
  });

  it('builds the bar from the first key, by the order the entries ask for, and by context', () => {
    const keymap = keymapOf('linux');
    const global = deriveShortcutBar(DEFAULT_UI_REGISTRY, keymap);
    expect(global.map((item) => item.id)).toEqual([
      'layout.toggleSidebar',
      'layout.togglePanel',
      'tabs.add',
      'tabs.close',
      'layout.focusNext',
      'palette.open',
      'app.quit',
    ]);
    expect(global[5]?.label).toBe('Alt+K');
    const decision = deriveShortcutBar(DEFAULT_UI_REGISTRY, keymap, ['global', 'decision']);
    expect(decision.map((item) => item.id)).toContain('decision.answer');
    // the keys of the area that has the focus join the bar, and only while it has it
    const sidebar = deriveShortcutBar(DEFAULT_UI_REGISTRY, keymap, ['global', 'sidebar']);
    expect(sidebar.map((item) => item.id)).toContain('sidebar.activate');
    expect(global.map((item) => item.id)).not.toContain('sidebar.activate');
    // an action with its shortcut taken away leaves the bar
    const without = deriveShortcutBar(DEFAULT_UI_REGISTRY, keymapOf('linux', { 'app.quit': [] }));
    expect(without.map((item) => item.id)).not.toContain('app.quit');
  });

  it('filters the palette by title and id, without case or accents', () => {
    const rows = derivePalette(DEFAULT_UI_REGISTRY, keymapOf('linux'));
    const t: UiTranslate = (key, params) =>
      key === 'actions.tabs.add'
        ? 'Abrir uma aba'
        : key === 'actions.app.quit'
          ? 'Sair'
          : echo(key, params);
    expect(filterPalette(rows, '', t)).toHaveLength(rows.length);
    expect(filterPalette(rows, 'ABRIR aba', t).map((row) => row.id)).toEqual(['tabs.add']);
    expect(filterPalette(rows, 'sáir', t).map((row) => row.id)).toEqual(['app.quit']);
    expect(filterPalette(rows, 'layout.toggle', t).map((row) => row.id)).toEqual([
      'layout.toggleSidebar',
      'layout.togglePanel',
    ]);
    expect(filterPalette(rows, 'zzzz', t)).toEqual([]);
  });
});
