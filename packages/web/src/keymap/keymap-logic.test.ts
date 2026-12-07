// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { fakeScenario } from '../test-support.js';
import { HANDLED_ACTIONS, SKIPPED_IN_TEXT, TAB_OF_ACTION } from './handled-actions.js';
import { keyParts } from './key-parts.js';
import {
  DEFAULT_KEYMAP_SETTINGS,
  detectWebEnvironment,
  keymapSettingsFromConfig,
  resolveWebKeymap,
} from './keymap-config.js';
import { goNumber, lastArchived, neighbourOf, scenarioAt, stepScenario } from './scenario-nav.js';
import {
  scenarioHash,
  scenarioIdFromHash,
  scenarioLink,
  scenarioShareLink,
} from './scenario-route.js';

/** The pure parts of the web keymap (P10 of docs/32): no DOM and no daemon. */

describe('the address of a scenario', () => {
  it('writes the id after #/s/ and reads it back', () => {
    expect(scenarioHash('loja-api')).toBe('#/s/loja-api');
    expect(scenarioIdFromHash('#/s/loja-api')).toBe('loja-api');
  });

  it('escapes what an address cannot hold and restores it', () => {
    const id = 'a b/c#d?e';
    expect(scenarioHash(id).slice('#/s/'.length)).not.toMatch(/[ /#?]/);
    expect(scenarioIdFromHash(scenarioHash(id))).toBe(id);
  });

  it('does not take other hashes for a scenario', () => {
    for (const hash of ['', '#', '#/s/', '#/x/loja', '#loja', '#/s/%E0%A4%A']) {
      expect(scenarioIdFromHash(hash)).toBeUndefined();
    }
  });

  it('builds the link from the address of the page', () => {
    const location = { origin: 'http://127.0.0.1:7777', pathname: '/', search: '?data=sample' };
    expect(scenarioLink(location, 'loja-api')).toBe(
      'http://127.0.0.1:7777/?data=sample#/s/loja-api',
    );
  });
});

describe('the link copied for a scenario (Phase 13, P6b)', () => {
  const location = { origin: 'http://127.0.0.1:7777', pathname: '/', search: '?surface=desktop' };
  const page = 'http://127.0.0.1:7777/?surface=desktop#/s/loja-api';

  it('is the otheater:// link inside the app, with app.deep_link on', () => {
    expect(scenarioShareLink(location, 'loja-api', { surface: 'desktop', deepLink: 'on' })).toBe(
      'otheater://scenario/loja-api',
    );
  });

  it('is the address of the page in the browser, whatever app.deep_link says', () => {
    for (const deepLink of ['on', 'off'] as const) {
      expect(scenarioShareLink(location, 'loja-api', { surface: 'web', deepLink })).toBe(page);
    }
  });

  it('is the address of the page inside the app with app.deep_link off', () => {
    expect(scenarioShareLink(location, 'loja-api', { surface: 'desktop', deepLink: 'off' })).toBe(
      page,
    );
  });

  it('falls back to the address of the page for an id the app would not take', () => {
    expect(scenarioShareLink(location, 'a b/c', { surface: 'desktop', deepLink: 'on' })).toBe(
      scenarioLink(location, 'a b/c'),
    );
  });
});

describe('which scenario a key reaches', () => {
  const ids = ['a', 'b', 'c'];

  it('steps forward and backward, going round', () => {
    expect(stepScenario(ids, 'a', 1)).toBe('b');
    expect(stepScenario(ids, 'c', 1)).toBe('a');
    expect(stepScenario(ids, 'a', -1)).toBe('c');
    expect(stepScenario(ids, 'b', -1)).toBe('a');
  });

  it('starts at an end when none is selected, and does nothing with no scenario', () => {
    expect(stepScenario(ids, undefined, 1)).toBe('a');
    expect(stepScenario(ids, undefined, -1)).toBe('c');
    expect(stepScenario(ids, 'gone', 1)).toBe('a');
    expect(stepScenario([], undefined, 1)).toBeUndefined();
  });

  it('goes to the place a number names, and to none past the end', () => {
    expect(scenarioAt(ids, 1)).toBe('a');
    expect(scenarioAt(ids, 3)).toBe('c');
    expect(scenarioAt(ids, 4)).toBeUndefined();
    expect(scenarioAt(ids, 0)).toBeUndefined();
  });

  it('puts the next one, else the previous one, in the place of a scenario that leaves', () => {
    expect(neighbourOf(ids, 'a')).toBe('b');
    expect(neighbourOf(ids, 'c')).toBe('b');
    expect(neighbourOf(['a'], 'a')).toBeUndefined();
    expect(neighbourOf(ids, 'gone')).toBeUndefined();
  });

  it('reopens the scenario archived last', () => {
    const scenarios = {
      a: fakeScenario('a', { state: 'archived', updatedAt: 10 }),
      b: fakeScenario('b', { state: 'archived', updatedAt: 30 }),
      c: fakeScenario('c', { state: 'active', updatedAt: 99 }),
    };
    expect(lastArchived(scenarios)?.id).toBe('b');
    expect(lastArchived({ c: scenarios.c })).toBeUndefined();
  });

  it('reads the number of a go action', () => {
    expect(goNumber('scenarios.go1')).toBe(1);
    expect(goNumber('scenarios.go9')).toBe(9);
    for (const id of ['scenarios.go0', 'scenarios.go10', 'scenarios.next']) {
      expect(goNumber(id)).toBeUndefined();
    }
  });
});

describe('the settings of the keymap', () => {
  it('uses the claude preset and no override when the daemon has nothing', () => {
    expect(keymapSettingsFromConfig({})).toEqual(DEFAULT_KEYMAP_SETTINGS);
    expect(DEFAULT_KEYMAP_SETTINGS).toEqual({
      preset: 'claude',
      digits: 'on',
      overrides: {},
      deepLink: 'on',
    });
  });

  it('reads app.deep_link, with or without app.keymap, and defaults to on (Phase 13, P6b)', () => {
    expect(keymapSettingsFromConfig({ app: { deep_link: 'off' } }).deepLink).toBe('off');
    expect(
      keymapSettingsFromConfig({ app: { deep_link: 'off', keymap: { preset: 'agents' } } }),
    ).toMatchObject({ preset: 'agents', deepLink: 'off' });
    expect(keymapSettingsFromConfig({ app: { deep_link: 'on' } }).deepLink).toBe('on');
    expect(keymapSettingsFromConfig({ app: { deep_link: 'maybe' } }).deepLink).toBe('on');
    expect(keymapSettingsFromConfig({}).deepLink).toBe('on');
  });

  it('reads the preset and the overrides of app.keymap', () => {
    const settings = keymapSettingsFromConfig({
      app: {
        keymap: { preset: 'agents', overrides: { 'palette.open': 'Ctrl+P', 'help.show': ['F1'] } },
      },
    });
    expect(settings.preset).toBe('agents');
    expect(settings.overrides).toEqual({ 'palette.open': 'Ctrl+P', 'help.show': ['F1'] });
  });

  it('drops what the daemon would not have written', () => {
    const settings = keymapSettingsFromConfig({
      app: { keymap: { preset: 'nope', overrides: { a: 1, b: [1], c: 'Ctrl+P' } } },
    });
    expect(settings).toEqual({
      preset: 'claude',
      digits: 'on',
      overrides: { c: 'Ctrl+P' },
      deepLink: 'on',
    });
  });

  it('takes macOS for a Mac and the rest for another system', () => {
    expect(detectWebEnvironment('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)').platform).toBe(
      'mac',
    );
    expect(detectWebEnvironment('Mozilla/5.0 (X11; Linux x86_64)').platform).toBe('other');
  });
});

describe('the keymap of the web surface', () => {
  const linux = detectWebEnvironment('Mozilla/5.0 (X11; Linux x86_64)');

  it('answers every key of the claude preset that the page handles', () => {
    const { keymap, errors } = resolveWebKeymap(DEFAULT_KEYMAP_SETTINGS, linux);
    expect(errors).toEqual([]);
    const bound = (id: string) => keymap.bindings.get(id) ?? [];
    expect(bound('layout.toggleSidebar')).toEqual(['Ctrl+B']);
    expect(bound('palette.open')).toEqual(['Ctrl+K']);
    expect(bound('help.show')).toEqual(['Ctrl+/', 'F1']);
    expect(bound('navigation.search')).toEqual(['Ctrl+Shift+K']);
    expect(bound('scenarios.rename')).toEqual(['Ctrl+Alt+R']);
    for (const id of [
      'tabs.openFiles',
      'tabs.open.overview',
      'tabs.open.settings',
      'scenarios.go5',
    ]) {
      expect(bound(id).length, id).toBeGreaterThan(0);
      expect(HANDLED_ACTIONS.has(id), id).toBe(true);
    }
  });

  it('refuses an override that takes a key of another action, and keeps the plain preset', () => {
    const { keymap, errors } = resolveWebKeymap(
      { preset: 'claude', digits: 'on', overrides: { 'palette.open': 'Ctrl+B' }, deepLink: 'on' },
      linux,
    );
    expect(errors.length).toBeGreaterThan(0);
    expect(keymap.bindings.get('palette.open')).toEqual(['Ctrl+K']);
  });

  it('`digits: off` takes the keys of the nine positions away, and an override still wins (P10b)', () => {
    for (const preset of ['claude', 'agents', 'classic'] as const) {
      const { keymap, errors } = resolveWebKeymap(
        { preset, digits: 'off', overrides: { 'scenarios.go2': 'F8' }, deepLink: 'on' },
        linux,
      );
      expect(errors).toEqual([]);
      expect(keymap.bindings.get('scenarios.go1'), preset).toEqual([]);
      expect(keymap.bindings.get('scenarios.go9'), preset).toEqual([]);
      expect(keymap.bindings.get('scenarios.go2'), preset).toEqual(['F8']);
    }
    expect(
      keymapSettingsFromConfig({ app: { keymap: { preset: 'agents', digits: 'off' } } }).digits,
    ).toBe('off');
    const on = resolveWebKeymap(
      { preset: 'agents', digits: 'on', overrides: {}, deepLink: 'on' },
      linux,
    );
    expect(on.keymap.bindings.get('scenarios.go1')).toEqual(['Alt+1']);
  });

  it('gives the page the keymap of the desktop when the surface says so (P3 of Phase 13)', () => {
    const web = resolveWebKeymap(DEFAULT_KEYMAP_SETTINGS, linux);
    const desktop = resolveWebKeymap(DEFAULT_KEYMAP_SETTINGS, linux, 'desktop');
    expect(web.keymap.surface).toBe('web');
    expect(desktop.keymap.surface).toBe('desktop');
    expect(desktop.errors).toEqual([]);
    // Without the third argument nothing changes.
    expect(resolveWebKeymap(DEFAULT_KEYMAP_SETTINGS, linux, 'web').keymap.bindings).toEqual(
      web.keymap.bindings,
    );
    expect(web.keymap.bindings.get('scenarios.new')).toEqual(['Ctrl+Shift+O']);
    expect(desktop.keymap.bindings.get('scenarios.new')).toEqual(['Ctrl+N', 'Ctrl+Shift+O']);
    expect(desktop.keymap.bindings.get('tabs.close')).toEqual(['Ctrl+W']);
    expect(desktop.keymap.bindings.get('scenarios.next')).toEqual(['Ctrl+Tab', 'Ctrl+Shift+]']);
    // The keys of the actions the web handles are the same on both surfaces.
    expect(desktop.keymap.bindings.get('palette.open')).toEqual(
      web.keymap.bindings.get('palette.open'),
    );
    // `digits: off` works on the desktop too.
    const off = resolveWebKeymap({ ...DEFAULT_KEYMAP_SETTINGS, digits: 'off' }, linux, 'desktop');
    expect(off.keymap.bindings.get('scenarios.go1')).toEqual([]);
  });

  it('opens a different tab for each tab action, and the keys kept from the text boxes are handled ones', () => {
    expect(new Set(Object.values(TAB_OF_ACTION)).size).toBe(Object.keys(TAB_OF_ACTION).length);
    for (const id of SKIPPED_IN_TEXT) expect(HANDLED_ACTIONS.has(id)).toBe(true);
  });
});

describe('the boxes of a key label', () => {
  it('splits a label into one box for each key', () => {
    expect(keyParts('Ctrl+Shift+K')).toEqual(['Ctrl', 'Shift', 'K']);
    expect(keyParts('F6')).toEqual(['F6']);
    expect(keyParts('')).toEqual([]);
  });

  it('keeps the plus key as a box', () => {
    expect(keyParts('+')).toEqual(['+']);
    expect(keyParts('Ctrl++')).toEqual(['Ctrl', '+']);
  });
});
