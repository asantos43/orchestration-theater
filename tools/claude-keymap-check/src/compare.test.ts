// SPDX-License-Identifier: MPL-2.0
import { bindingsFor, DEFAULT_UI_REGISTRY } from '@otheater/client';
import { describe, expect, it } from 'vitest';
import { compare, PRESET } from './compare.js';
import type { ClaudeBinding } from './extract.js';
import type { Platform } from './keys.js';
import type { ActionRow } from './mapping.js';

function binding(
  source: ClaudeBinding['source'],
  id: string,
  platform: Platform,
  combo: string,
  surfaces: ClaudeBinding['surfaces'] = ['web', 'desktop'],
): ClaudeBinding {
  return { source, id, platform, combo, surfaces, notes: [] };
}

const PALETTE_ROW: ActionRow = {
  claude: 'Demo palette',
  ids: ['registry:demo_palette', 'defaults:demo_palette'],
  entry: 'palette.open',
};
const MODEL_ROW: ActionRow = {
  claude: 'Demo model',
  ids: ['registry:demo_model', 'commands:demoModel'],
  entry: null,
};
const ROWS: readonly ActionRow[] = [PALETTE_ROW, MODEL_ROW];

const keys = DEFAULT_UI_REGISTRY.entry('palette.open')?.keys.web?.[PRESET];
const expectedOther = bindingsFor(keys, 'other');
const expectedMac = bindingsFor(keys, 'mac');

function paletteBindings(): ClaudeBinding[] {
  return [
    ...expectedOther.map((combo) => binding('registry', 'demo_palette', 'non-mac', combo)),
    ...expectedMac.map((combo) => binding('registry', 'demo_palette', 'mac', combo)),
  ];
}

describe('comparison with the claude preset', () => {
  it('has the keys it compares against', () => {
    expect(expectedOther.length).toBeGreaterThan(0);
    expect(expectedMac.length).toBeGreaterThan(0);
  });

  it('reports no difference when the app has what the preset has', () => {
    const result = compare(paletteBindings(), DEFAULT_UI_REGISTRY, ROWS);
    expect(result.differences).toEqual([]);
    expect(result.withoutEquivalent).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('reports what the app has and the preset does not, and the reverse, per platform', () => {
    const changed = paletteBindings().map((b) =>
      b.platform === 'non-mac' ? { ...b, combo: 'Ctrl+Alt+Shift+Q' } : b,
    );
    const result = compare(changed, DEFAULT_UI_REGISTRY, ROWS);
    const web = result.differences.filter((d) => d.surface === 'web');
    expect(web).toHaveLength(1);
    const [difference] = web;
    expect(difference).toMatchObject({
      kind: 'otheater',
      claude: 'Demo palette',
      entry: 'palette.open',
      surface: 'web',
      platform: 'non-mac',
      expected: expectedOther,
      missingInApp: expectedOther,
      extraInApp: ['Ctrl+Alt+Shift+Q'],
    });
    expect(difference?.found.map((f) => f.origin)).toEqual(['registry:demo_palette']);
  });

  it('reports an action the app lacks as found nothing', () => {
    const result = compare([], DEFAULT_UI_REGISTRY, ROWS);
    expect(result.differences.every((d) => d.found.length === 0)).toBe(true);
    const web = result.differences.filter((d) => d.surface === 'web');
    expect(web.map((d) => d.platform).sort()).toEqual(['mac', 'non-mac']);
  });

  it('lists the actions no row claims, and the entries it had nothing to compare', () => {
    const result = compare(
      [...paletteBindings(), binding('menu', 'zoom in', 'mac', 'Cmd+Plus')],
      DEFAULT_UI_REGISTRY,
      ROWS,
    );
    expect(result.withoutEquivalent).toEqual([
      { origin: 'menu:zoom in', bindings: [{ platform: 'mac', combo: 'Cmd+Plus' }] },
    ]);
    expect(result.notCompared).toContain('layout.toggleSidebar');
    expect(result.notCompared).not.toContain('palette.open');
  });

  it('says which surface has no claude keys at all', () => {
    const result = compare([], DEFAULT_UI_REGISTRY, []);
    expect(result.surfacesWithoutKeys).not.toContain('web');
  });

  it('compares the desktop surface only with what is alive in the desktop app', () => {
    // The default registry may have no desktop keys yet: then nothing is compared there.
    const hasDesktop =
      DEFAULT_UI_REGISTRY.entry('palette.open')?.keys.desktop?.[PRESET] !== undefined;
    const result = compare(
      [binding('registry', 'demo_palette', 'non-mac', 'Ctrl+Alt+Shift+Q', ['web'])],
      DEFAULT_UI_REGISTRY,
      ROWS,
    );
    const desktop = result.differences.filter(
      (d) => d.surface === 'desktop' && d.entry === 'palette.open',
    );
    expect(desktop.every((d) => d.found.length === 0)).toBe(true);
    expect(desktop.length > 0).toBe(hasDesktop);
  });

  it('flags a divergence inside the app for an action OTheater has no entry for', () => {
    const result = compare(
      [
        binding('registry', 'demo_model', 'non-mac', 'Ctrl+Shift+.'),
        binding('commands', 'demoModel', 'non-mac', 'Ctrl+Shift+I'),
        binding('registry', 'demo_model', 'mac', 'Shift+Cmd+.'),
        binding('commands', 'demoModel', 'mac', 'Shift+Cmd+.'),
      ],
      DEFAULT_UI_REGISTRY,
      [MODEL_ROW],
    );
    expect(result.differences).toHaveLength(1);
    expect(result.differences[0]).toMatchObject({
      kind: 'app',
      claude: 'Demo model',
      entry: null,
      platform: 'non-mac',
    });
  });

  it('does not flag two places that share a combination', () => {
    const result = compare(
      [
        binding('registry', 'demo_model', 'non-mac', 'Ctrl+J'),
        binding('commands', 'demoModel', 'non-mac', 'Ctrl+J'),
        binding('commands', 'demoModel', 'non-mac', 'Ctrl+Shift+J'),
      ],
      DEFAULT_UI_REGISTRY,
      [MODEL_ROW],
    );
    expect(result.differences).toEqual([]);
  });

  it('warns about a row whose entry is not in the registry', () => {
    const result = compare([], DEFAULT_UI_REGISTRY, [
      { claude: 'Ghost', ids: ['registry:ghost'], entry: 'no.such.entry' },
    ]);
    expect(result.warnings).toEqual(['The registry has no entry no.such.entry (action: Ghost).']);
  });
});
