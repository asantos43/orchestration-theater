// SPDX-License-Identifier: MPL-2.0
import { APP_KEYMAP_PRESETS } from '@otheater/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadUiCatalogs } from '../node/index.js';
import { DEFAULT_UI_REGISTRY } from './default-registry.js';
import {
  desktopKeymap,
  desktopMenu,
  menuLanguage,
  resolveDesktopKeymap,
  toDesktopAccelerator,
  toElectronAccelerator,
  toTauriAccelerator,
  type DesktopAccelerator,
} from './desktop.js';
import { derivePalette, deriveHelp } from './derive.js';
import { matchKey, resolveKeymap } from './keymap.js';
import { UI_MENU_GROUPS, createUiRegistry } from './registry.js';
import { UI_NAMESPACE, catalogTranslator, type UiCatalogResources } from './text.js';

/** The keymap of the desktop window (P3 of Phase 13): the web's plus what a browser keeps, N39 and N398. */

let catalogs: UiCatalogResources;
beforeAll(async () => {
  catalogs = await loadUiCatalogs();
});

function accelerator(combo: string): DesktopAccelerator {
  const parsed = toDesktopAccelerator(combo);
  if (parsed === undefined) throw new Error(`not a combination: ${combo}`);
  return parsed;
}

describe('the keymap of the desktop', () => {
  it('resolves in the three presets and on both platforms, with no repeated shortcut or warning', () => {
    for (const preset of APP_KEYMAP_PRESETS)
      for (const platform of ['other', 'mac'] as const) {
        const result = resolveDesktopKeymap(preset, platform);
        expect(result.errors, `${preset}/${platform}`).toEqual([]);
        expect(result.warnings, `${preset}/${platform}`).toEqual([]);
        expect(result.keymap.surface).toBe('desktop');
        expect(result.keymap.bindings.size).toBeGreaterThan(0);
      }
  });

  it('gives the `claude` preset the keys of the web plus the ones a browser keeps', () => {
    const keymap = desktopKeymap('claude', 'other');
    const keyOf = (id: string) => keymap.bindings.get(id)?.[0];
    // What the web has.
    expect(keyOf('palette.open')).toBe('Ctrl+K');
    expect(keyOf('layout.toggleSidebar')).toBe('Ctrl+B');
    expect(keyOf('scenarios.go1')).toBe('Ctrl+1');
    expect(keyOf('navigation.back')).toBe('Alt+Left');
    expect(keyOf('tabs.open.settings')).toBe('Ctrl+,');
    // What a browser keeps for itself (N39).
    expect(keymap.bindings.get('scenarios.new')).toEqual(['Ctrl+N', 'Ctrl+Shift+O']);
    expect(keyOf('tabs.close')).toBe('Ctrl+W');
    expect(keyOf('tabs.add')).toBe('Ctrl+T');
    expect(keymap.bindings.get('scenarios.next')).toEqual(['Ctrl+Tab', 'Ctrl+Shift+]']);
    expect(keymap.bindings.get('scenarios.prev')).toEqual(['Ctrl+Shift+Tab', 'Ctrl+Shift+[']);
    // The window is the web's, so Ctrl+Shift+T still reopens the archived scenario.
    expect(keyOf('scenarios.reopen')).toBe('Ctrl+Shift+T');
  });

  it('turns Ctrl into Cmd on macOS, except in Ctrl+Tab and Ctrl+Shift+Tab', () => {
    const keymap = desktopKeymap('claude', 'mac');
    expect(keymap.bindings.get('scenarios.new')).toEqual(['Cmd+N', 'Shift+Cmd+O']);
    expect(keymap.bindings.get('tabs.close')).toEqual(['Cmd+W']);
    expect(keymap.bindings.get('tabs.add')).toEqual(['Cmd+T']);
    expect(keymap.bindings.get('scenarios.next')).toEqual(['Ctrl+Tab', 'Shift+Cmd+]']);
    expect(keymap.bindings.get('scenarios.prev')).toEqual(['Ctrl+Shift+Tab', 'Shift+Cmd+[']);
    expect(keymap.bindings.get('app.quit')).toEqual(['Cmd+Q']);
    expect(keymap.bindings.get('window.fullscreen')).toEqual(['Ctrl+Cmd+F']);
  });

  it('lets `agents` and `classic` work on the desktop (N398)', () => {
    const agents = desktopKeymap('agents', 'other').bindings;
    expect(agents.get('layout.toggleSidebar')).toEqual(['Alt+S']);
    expect(agents.get('scenarios.new')).toEqual(['Alt+N']);
    // [proposta] Alt+A and Alt+W for the tabs, in the Alt family of the preset.
    expect(agents.get('tabs.add')).toEqual(['Alt+A']);
    expect(agents.get('tabs.close')).toEqual(['Alt+W']);
    const classic = desktopKeymap('classic', 'other').bindings;
    const claude = desktopKeymap('claude', 'other').bindings;
    for (const id of [
      'scenarios.new',
      'tabs.add',
      'tabs.close',
      'scenarios.next',
      'scenarios.prev',
    ])
      expect(classic.get(id), id).toEqual(claude.get(id));
    expect(classic.get('layout.toggleSidebar')).toEqual(['Ctrl+B']);
  });

  it('has the actions of the system in the three presets, the same keys', () => {
    for (const preset of APP_KEYMAP_PRESETS) {
      const { bindings } = desktopKeymap(preset, 'other');
      expect(bindings.get('app.quit'), preset).toEqual(['Ctrl+Q']);
      expect(bindings.get('window.zoomReset'), preset).toEqual(['Ctrl+0']);
      expect(bindings.get('window.zoomIn'), preset).toEqual(['Ctrl+=']);
      expect(bindings.get('window.zoomOut'), preset).toEqual(['Ctrl+-']);
      expect(bindings.get('window.reload'), preset).toEqual(['F5']);
      expect(bindings.get('window.fullscreen'), preset).toEqual(['F11']);
      expect(bindings.get('edit.copy'), preset).toEqual(['Ctrl+C']);
      expect(bindings.get('edit.paste'), preset).toEqual(['Ctrl+V']);
      expect(bindings.get('edit.selectAll'), preset).toEqual(['Ctrl+A']);
    }
  });

  it('does not touch the keymap of the web or of the terminal', () => {
    for (const preset of APP_KEYMAP_PRESETS) {
      const web = resolveKeymap(DEFAULT_UI_REGISTRY, {
        surface: 'web',
        preset,
        environment: { platform: 'other', tmux: false, vscode: false },
      });
      if (!web.ok) throw new Error('the web keymap must resolve');
      // The actions of the system are not the web's, and the tabs have no key there.
      for (const id of ['window.reload', 'edit.copy', 'app.quit'])
        expect(web.keymap.bindings.has(id), `${preset}: ${id}`).toBe(false);
      for (const id of ['tabs.add', 'tabs.close'])
        expect(web.keymap.bindings.get(id) ?? [], `${preset}: ${id}`).toEqual([]);
      expect(web.keymap.bindings.get('scenarios.new')).not.toContain('Ctrl+N');
    }
    const claude = resolveKeymap(DEFAULT_UI_REGISTRY, {
      surface: 'web',
      preset: 'claude',
      environment: { platform: 'other', tmux: false, vscode: false },
    });
    if (!claude.ok) throw new Error('the web keymap must resolve');
    expect(claude.keymap.bindings.get('scenarios.new')).toEqual(['Ctrl+Shift+O']);
    expect(claude.keymap.bindings.get('scenarios.next')).toEqual(['Ctrl+Shift+]']);
  });

  it('refuses an override that repeats a shortcut, and falls back to the plain preset', () => {
    const result = resolveDesktopKeymap('claude', 'other', {
      overrides: { 'tabs.close': 'Ctrl+T' },
    });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.keymap.bindings.get('tabs.close')).toEqual(['Ctrl+W']);
    const fine = resolveDesktopKeymap('claude', 'other', { overrides: { 'tabs.close': 'Alt+X' } });
    expect(fine.errors).toEqual([]);
    expect(fine.keymap.bindings.get('tabs.close')).toEqual(['Alt+X']);
  });

  it('checks the conflicts of the `desktop` surface when the registry is built', () => {
    const base = {
      groups: [
        { id: 'g', textKey: 'groups.g', order: 1 },
        { id: 'tabs', textKey: 'groups.tabs', order: 2 },
      ],
      tabs: [],
    };
    expect(() =>
      createUiRegistry({
        ...base,
        actions: [
          {
            id: 'a.one',
            textKey: 'a.one',
            group: 'g',
            surfaces: ['desktop'],
            keys: { desktop: { claude: { default: ['Ctrl+N'] } } },
          },
          {
            id: 'a.two',
            textKey: 'a.two',
            group: 'g',
            surfaces: ['desktop'],
            keys: { desktop: { claude: { default: ['Ctrl+N'] } } },
          },
        ],
      }),
    ).toThrow(/Ctrl\+N/);
  });

  it('refuses an entry in the native menu that is not in the desktop', () => {
    expect(() =>
      createUiRegistry({
        groups: [
          { id: 'g', textKey: 'groups.g', order: 1 },
          { id: 'tabs', textKey: 'groups.tabs', order: 2 },
        ],
        tabs: [],
        actions: [
          {
            id: 'a.one',
            textKey: 'a.one',
            group: 'g',
            surfaces: ['web'],
            keys: {},
            menu: { group: 'file', order: 1 },
          },
        ],
      }),
    ).toThrow(/native menu/);
  });

  it('matches a key press to its action, with the keys a browser keeps', () => {
    const keymap = desktopKeymap('claude', 'other');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+N')).toBe('scenarios.new');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+W')).toBe('tabs.close');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+T')).toBe('tabs.add');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+Tab')).toBe('scenarios.next');
    expect(matchKey(keymap, DEFAULT_UI_REGISTRY, 'Ctrl+Shift+Tab')).toBe('scenarios.prev');
  });

  it('lists the actions of the system in the help, not the editing ones in the palette', () => {
    const keymap = desktopKeymap('claude', 'other');
    const palette = derivePalette(DEFAULT_UI_REGISTRY, keymap).map((row) => row.id);
    expect(palette).toContain('window.reload');
    expect(palette).toContain('tabs.add');
    expect(palette).not.toContain('edit.copy');
    expect(palette).not.toContain('chat.scrollUp');
    const help = deriveHelp(DEFAULT_UI_REGISTRY, keymap)
      .flatMap((group) => group.rows)
      .map((row) => row.id);
    expect(help).toContain('app.quit');
    expect(help).toContain('window.zoomIn');
  });
});

describe('the accelerators', () => {
  it('has a neutral shape, with Cmd as `meta`', () => {
    expect(accelerator('Ctrl+Shift+O')).toEqual({
      key: 'O',
      ctrl: true,
      shift: true,
      alt: false,
      meta: false,
    });
    expect(accelerator('Cmd+W')).toMatchObject({ key: 'W', meta: true, ctrl: false });
    expect(accelerator('F5')).toMatchObject({ key: 'F5', ctrl: false, meta: false });
    expect(toDesktopAccelerator('Ctrl+')).toBeUndefined();
  });

  it('writes the text of Electron', () => {
    expect(toElectronAccelerator(accelerator('Ctrl+Shift+O'))).toBe('Ctrl+Shift+O');
    expect(toElectronAccelerator(accelerator('Ctrl+Alt+Shift+Left'))).toBe('Ctrl+Alt+Shift+Left');
    expect(toElectronAccelerator(accelerator('Cmd+W'), 'mac')).toBe('Command+W');
    expect(toElectronAccelerator(accelerator('Cmd+W'), 'other')).toBe('Super+W');
    expect(toElectronAccelerator(accelerator('Ctrl+Tab'), 'mac')).toBe('Ctrl+Tab');
    expect(toElectronAccelerator(accelerator('Ctrl+Plus'))).toBe('Ctrl+Plus');
    expect(toElectronAccelerator(accelerator('F11'))).toBe('F11');
  });

  it('writes the text of Tauri', () => {
    expect(toTauriAccelerator(accelerator('Ctrl+Shift+O'))).toBe('Ctrl+Shift+O');
    expect(toTauriAccelerator(accelerator('Cmd+W'), 'mac')).toBe('Cmd+W');
    expect(toTauriAccelerator(accelerator('Cmd+W'), 'other')).toBe('Super+W');
    expect(toTauriAccelerator(accelerator('Ctrl+='))).toBe('Ctrl+Equal');
    expect(toTauriAccelerator(accelerator('Ctrl+-'))).toBe('Ctrl+Minus');
    expect(toTauriAccelerator(accelerator('Ctrl+Shift+]'))).toBe('Ctrl+Shift+BracketRight');
    expect(toTauriAccelerator(accelerator('Ctrl+Plus'))).toBe('Ctrl+Plus');
  });
});

describe('the native menu of the desktop', () => {
  it('picks the language of the locale', () => {
    expect(menuLanguage('pt-BR')).toBe('pt-BR');
    expect(menuLanguage('pt')).toBe('pt-BR');
    expect(menuLanguage('en-US')).toBe('en');
    expect(menuLanguage('de')).toBe('en');
  });

  it('has the groups in order, each with its items', () => {
    const menu = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'en', catalogs);
    expect(menu.map((group) => group.id)).toEqual([...UI_MENU_GROUPS]);
    expect(menu.map((group) => group.label)).toEqual([
      'File',
      'Edit',
      'View',
      'Scenarios',
      'Panels',
      'Help',
    ]);
    for (const group of menu) expect(group.items.length, group.id).toBeGreaterThan(0);
  });

  it('writes the labels in Portuguese and in English from the catalog', () => {
    const pt = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'pt-BR', catalogs);
    const en = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'en', catalogs);
    expect(pt.map((group) => group.label)).toEqual([
      'Arquivo',
      'Editar',
      'Ver',
      'Cenários',
      'Painéis',
      'Ajuda',
    ]);
    const label = (menu: typeof pt, id: string) =>
      menu.flatMap((group) => group.items).find((item) => item.id === id)?.label;
    expect(label(pt, 'app.quit')).toBe('Sair');
    expect(label(en, 'app.quit')).toBe('Quit');
    expect(label(pt, 'window.reload')).toBe('Recarregar');
    expect(label(en, 'window.reload')).toBe('Reload');
    expect(label(pt, 'tabs.open.settings')).toBe('Ir para a aba Configurações');
    expect(label(en, 'tabs.open.settings')).toBe('Go to the tab Settings');
    // No label is a catalog key that was not found.
    for (const item of [...pt, ...en].flatMap((group) => group.items))
      expect(item.label, item.id).not.toMatch(/^(actions|groups|menu|tabs)\./);
  });

  it('gives each item the key of the preset on the platform, and the others as alternates', () => {
    const other = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'en', catalogs);
    const mac = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'mac', 'en', catalogs);
    const item = (menu: typeof other, id: string) =>
      menu.flatMap((group) => group.items).find((candidate) => candidate.id === id);
    expect(item(other, 'scenarios.new')?.accelerator).toEqual(accelerator('Ctrl+N'));
    expect(item(other, 'scenarios.new')?.alternates).toEqual([accelerator('Ctrl+Shift+O')]);
    expect(item(mac, 'scenarios.new')?.accelerator).toEqual(accelerator('Cmd+N'));
    expect(item(mac, 'scenarios.next')?.accelerator).toEqual(accelerator('Ctrl+Tab'));
    expect(item(other, 'tabs.open.usage')?.accelerator).toBeUndefined();
    const agents = desktopMenu(DEFAULT_UI_REGISTRY, 'agents', 'other', 'en', catalogs);
    expect(item(agents, 'scenarios.new')?.accelerator).toEqual(accelerator('Alt+N'));
  });

  it('puts the actions of the system in the menu with the role of the shell', () => {
    const menu = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'en', catalogs);
    const items = menu.flatMap((group) => group.items);
    const roles = Object.fromEntries(
      items.filter((item) => item.role !== undefined).map((item) => [item.id, item.role]),
    );
    expect(roles).toEqual({
      'app.quit': 'quit',
      'window.reload': 'reload',
      'window.zoomReset': 'resetZoom',
      'window.zoomIn': 'zoomIn',
      'window.zoomOut': 'zoomOut',
      'window.fullscreen': 'togglefullscreen',
      'edit.undo': 'undo',
      'edit.redo': 'redo',
      'edit.cut': 'cut',
      'edit.copy': 'copy',
      'edit.paste': 'paste',
      'edit.selectAll': 'selectAll',
      'help.about': 'about',
    });
    expect(menu.find((group) => group.id === 'edit')?.items.map((item) => item.id)).toEqual([
      'edit.undo',
      'edit.redo',
      'edit.cut',
      'edit.copy',
      'edit.paste',
      'edit.selectAll',
    ]);
  });

  it('has only actions of the desktop, ordered, with a line where the block changes', () => {
    const menu = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'en', catalogs);
    for (const group of menu) {
      expect(group.items[0]?.separatorBefore, group.id).toBe(false);
      const orders = group.items.map(
        (item) => DEFAULT_UI_REGISTRY.entry(item.id)?.menu?.order ?? -1,
      );
      expect(orders, group.id).toEqual([...orders].sort((a, b) => a - b));
      for (const item of group.items)
        expect(DEFAULT_UI_REGISTRY.entry(item.id)?.surfaces, item.id).toContain('desktop');
    }
    const file = menu.find((group) => group.id === 'file');
    expect(file?.items.map((item) => [item.id, item.separatorBefore])).toEqual([
      ['scenarios.new', false],
      ['scenarios.reopen', false],
      ['tabs.add', true],
      ['tabs.close', false],
      ['app.quit', true],
    ]);
    // The nine positions and the dictation are not in the menu.
    const ids = menu.flatMap((group) => group.items.map((item) => item.id));
    expect(ids).not.toContain('scenarios.go1');
    expect(ids).not.toContain('chat.dictate');
  });

  it('uses the keymap it is given, with an override and with a key taken away', () => {
    const keymap = desktopKeymap('claude', 'other', {
      overrides: { 'tabs.close': 'Alt+X', 'window.reload': [] },
    });
    const menu = desktopMenu(DEFAULT_UI_REGISTRY, 'claude', 'other', 'en', catalogs, { keymap });
    const items = menu.flatMap((group) => group.items);
    expect(items.find((item) => item.id === 'tabs.close')?.accelerator).toEqual(
      accelerator('Alt+X'),
    );
    const reload = items.find((item) => item.id === 'window.reload');
    expect(reload).toBeDefined();
    expect(reload?.accelerator).toBeUndefined();
  });

  it('is a pure function: the same arguments give the same menu', () => {
    const first = desktopMenu(DEFAULT_UI_REGISTRY, 'classic', 'mac', 'pt-BR', catalogs);
    const second = desktopMenu(DEFAULT_UI_REGISTRY, 'classic', 'mac', 'pt-BR', catalogs);
    expect(second).toEqual(first);
  });
});

describe('the catalog translator', () => {
  it('fills the marks and gives the key back when the text is missing', () => {
    const t = catalogTranslator({ a: { b: 'Go to {{tab}}' } });
    expect(t('a.b', { tab: 'X' })).toBe('Go to X');
    expect(t('a.b')).toBe('Go to {{tab}}');
    expect(t('a.missing')).toBe('a.missing');
  });

  it('has the menu texts in both languages', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const t = catalogTranslator(catalogs[language][UI_NAMESPACE]);
      for (const group of UI_MENU_GROUPS)
        expect(t(`menu.groups.${group}`), `${language}/${group}`).not.toBe(`menu.groups.${group}`);
    }
  });
});
