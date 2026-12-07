// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { AppScan } from './app.js';
import type { Comparison } from './compare.js';
import { buildReport, formatJson, formatText } from './format.js';

const scan: AppScan = {
  bindings: [],
  warnings: ['a.js: menu: accelerator not understood: X'],
  version: { app: '1.0.0', runtime: undefined },
  archives: ['/x/app.asar'],
  scripts: 3,
};

const comparison: Comparison = {
  differences: [
    {
      kind: 'otheater',
      claude: 'Demo palette',
      entry: 'palette.open',
      surface: 'web',
      platform: 'non-mac',
      expected: ['Ctrl+K'],
      found: [
        { combo: 'Ctrl+Shift+K', origin: 'registry:demo_palette', surfaces: ['web', 'desktop'] },
      ],
      missingInApp: ['Ctrl+K'],
      extraInApp: ['Ctrl+Shift+K'],
    },
    {
      kind: 'app',
      claude: 'Demo model',
      entry: null,
      surface: null,
      platform: 'mac',
      expected: [],
      found: [
        { combo: 'Shift+Cmd+.', origin: 'registry:demo_model', surfaces: ['web'] },
        { combo: 'Shift+Cmd+I', origin: 'commands:demoModel', surfaces: ['desktop'] },
      ],
      missingInApp: [],
      extraInApp: [],
    },
  ],
  withoutEquivalent: [
    { origin: 'menu:zoom in', bindings: [{ platform: 'mac', combo: 'Cmd+Plus' }] },
  ],
  notCompared: ['scenarios.go1'],
  surfacesWithoutKeys: ['desktop'],
  warnings: ['The registry has no entry x (action: Y).'],
};

const report = buildReport('/app', scan, comparison);

describe('report', () => {
  it('carries the version and joins the warnings', () => {
    expect(report.app).toEqual({
      dir: '/app',
      version: '1.0.0',
      runtime: null,
      archives: 1,
      scripts: 3,
    });
    expect(report.warnings).toEqual([
      'a.js: menu: accelerator not understood: X',
      'The registry has no entry x (action: Y).',
    ]);
  });

  it('prints as JSON that reads back the same', () => {
    const text = formatJson(report);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(report)));
    expect(
      (JSON.parse(text) as { comparison: { differences: unknown[] } }).comparison.differences,
    ).toHaveLength(2);
  });

  it('prints as text: the action, what OTheater expects, what the app has, the platform', () => {
    const text = formatText(report);
    expect(text).toContain(
      'App read: /app (version 1.0.0, runtime unknown; 1 archives, 3 scripts)',
    );
    expect(text).toContain('Differences: 2');
    expect(text).toContain('Demo palette [palette.open] web non-mac');
    expect(text).toContain('expected by OTheater: Ctrl+K');
    expect(text).toContain('Ctrl+Shift+K (registry:demo_palette wd)');
    expect(text).toContain('Demo model [the app disagrees with itself] mac');
    expect(text).toContain('menu:zoom in: mac Cmd+Plus');
    expect(text).toContain(
      'Surfaces with no "claude" keys in the registry (not compared): desktop',
    );
    expect(text).toContain('scenarios.go1');
    expect(text).toContain('Warnings:');
  });
});
