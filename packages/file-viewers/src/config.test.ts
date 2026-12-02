// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FILE_VIEWER_KEYS,
  initialZoom,
  limitsOf,
  resolveSettings,
  settingsFromConfig,
} from './config.js';
import { DEFAULT_LIMITS, LIMIT_PRESETS } from './kind.js';

describe('FILE_VIEWER_KEYS', () => {
  it('has the default of each setting as the first mode', () => {
    for (const def of FILE_VIEWER_KEYS) {
      expect(def.modes[0], def.key).toBe(DEFAULT_SETTINGS[def.setting]);
      expect(def.key.startsWith('app.files.')).toBe(true);
    }
  });

  it('has a key for each setting, with more than one mode', () => {
    expect(FILE_VIEWER_KEYS.map((def) => def.setting).sort()).toEqual(
      Object.keys(DEFAULT_SETTINGS).sort(),
    );
    for (const def of FILE_VIEWER_KEYS) expect(def.modes.length).toBeGreaterThan(1);
  });

  it('has the modes of the size limits equal to the presets', () => {
    const def = FILE_VIEWER_KEYS.find((d) => d.setting === 'limits');
    expect([...(def?.modes ?? [])].sort()).toEqual(Object.keys(LIMIT_PRESETS).sort());
  });
});

describe('settingsFromConfig', () => {
  it('is the defaults with no value', () => {
    expect(settingsFromConfig({})).toEqual({ settings: DEFAULT_SETTINGS, invalid: [] });
  });

  it('takes a valid mode', () => {
    const { settings, invalid } = settingsFromConfig({
      'app.files.external': 'block',
      'app.files.limits': 'strict',
      'app.files.pdf_passwords': 'never',
      'app.files.markdown': 'source',
      'app.files.wrap': 'on',
      'app.files.zoom': 'fit-width',
    });
    expect(invalid).toEqual([]);
    expect(settings).toEqual({
      external: 'block',
      limits: 'strict',
      pdfPasswords: 'never',
      markdown: 'source',
      wrap: 'on',
      zoom: 'fit-width',
    });
  });

  it('uses the default for an unknown mode and lists it, so the host can report it', () => {
    const { settings, invalid } = settingsFromConfig({
      'app.files.external': 'everything',
      'app.files.wrap': 1,
      'app.files.zoom': 'actual',
    });
    expect(settings.external).toBe(DEFAULT_SETTINGS.external);
    expect(settings.wrap).toBe(DEFAULT_SETTINGS.wrap);
    expect(settings.zoom).toBe('actual');
    expect(invalid).toEqual([
      { key: 'app.files.external', value: 'everything' },
      { key: 'app.files.wrap', value: 1 },
    ]);
  });

  it('ignores a key that is not one of ours', () => {
    expect(settingsFromConfig({ 'app.other': 'x' })).toEqual({
      settings: DEFAULT_SETTINGS,
      invalid: [],
    });
  });
});

describe('resolveSettings, limitsOf and initialZoom', () => {
  it('puts the given settings over the defaults', () => {
    expect(resolveSettings()).toEqual(DEFAULT_SETTINGS);
    expect(resolveSettings({ wrap: 'on' })).toEqual({ ...DEFAULT_SETTINGS, wrap: 'on' });
  });

  it('turns a limit mode into its numbers', () => {
    expect(limitsOf({ limits: 'standard' })).toEqual(DEFAULT_LIMITS);
    expect(limitsOf({ limits: 'strict' })).toEqual(LIMIT_PRESETS.strict);
    expect(limitsOf({ limits: 'nope' as never })).toEqual(DEFAULT_LIMITS);
  });

  it('turns a zoom preset into a zoom', () => {
    expect(initialZoom('actual')).toBe(1);
    expect(initialZoom('auto')).toBe('auto');
    expect(initialZoom('fit-width')).toBe('fit-width');
  });
});
