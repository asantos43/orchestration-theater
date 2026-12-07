// SPDX-License-Identifier: MPL-2.0
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RELEASE_CONFIG,
  loadReleaseConfig,
  parseReleaseConfig,
  ReleaseConfigError,
} from './config.js';
import { repoRoot } from './resolve.js';

describe('release.config.json', () => {
  it('the file of the repository says the three platforms and no version override', () => {
    const config = loadReleaseConfig(
      path.join(repoRoot(), 'tools', 'release', 'release.config.json'),
    );
    expect(config.targets).toEqual(['linux-x64', 'win32-x64', 'darwin-arm64']);
    expect(config.versionOverride).toBeNull();
    expect(config.notices).toBe('per_platform');
    expect(config.manifestValidityDays).toBe(365);
    // Code signing is off in the repository: no account and no certificate exist (N247).
    expect(config.signing).toEqual({ windows: 'off', macos: 'off' });
    // The desktop app (Phase 13, P7) is built with Electron on the three platforms.
    expect(config.desktop.shell).toEqual({
      'linux-x64': 'electron',
      'win32-x64': 'electron',
      'darwin-arm64': 'electron',
    });
  });

  it('an empty object takes the defaults', () => {
    expect(parseReleaseConfig({})).toEqual(DEFAULT_RELEASE_CONFIG);
  });

  it('takes a list of platforms (duplicates dropped) and a version', () => {
    const config = parseReleaseConfig({
      targets: ['linux-x64', 'linux-x64'],
      versionOverride: '1.2.3-rc.1',
    });
    expect(config).toEqual({
      targets: ['linux-x64'],
      versionOverride: '1.2.3-rc.1',
      notices: 'per_platform',
      manifestValidityDays: 365,
      signing: { windows: 'off', macos: 'off' },
      desktop: DEFAULT_RELEASE_CONFIG.desktop,
    });
  });

  it('takes the desktop shell as one word for every target or as one word by target', () => {
    expect(parseReleaseConfig({ desktop: { shell: 'off' } }).desktop.shell).toEqual({
      'linux-x64': 'off',
      'win32-x64': 'off',
      'darwin-arm64': 'off',
    });
    expect(
      parseReleaseConfig({ desktop: { shell: { 'win32-x64': 'off', 'darwin-arm64': 'tauri' } } })
        .desktop.shell,
    ).toEqual({ 'linux-x64': 'electron', 'win32-x64': 'off', 'darwin-arm64': 'tauri' });
    expect(parseReleaseConfig({ desktop: {} }).desktop).toEqual(DEFAULT_RELEASE_CONFIG.desktop);
  });

  it('keeps the desktop shell when the config is parsed again (the CLI spreads it)', () => {
    const config = parseReleaseConfig({ desktop: { shell: { 'linux-x64': 'off' } } });
    expect(parseReleaseConfig({ ...config, versionOverride: '1.2.3' }).desktop).toEqual(
      config.desktop,
    );
  });

  it.each([
    ['a shell that does not exist', { desktop: { shell: 'wails' } }],
    ['a shell that is not text', { desktop: { shell: true } }],
    ['a shell that does not exist for one target', { desktop: { shell: { 'linux-x64': 'x' } } }],
    ['a platform that is not one', { desktop: { shell: { 'linux-arm64': 'electron' } } }],
    ['an unknown desktop key', { desktop: { shells: 'electron' } }],
    ['a desktop block that is not an object', { desktop: 'electron' }],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseReleaseConfig(raw)).toThrow(ReleaseConfigError);
  });

  it('takes the signing modes, each on its own, and a missing key is off', () => {
    expect(parseReleaseConfig({ signing: {} }).signing).toEqual({ windows: 'off', macos: 'off' });
    expect(parseReleaseConfig({ signing: { windows: 'signtool' } }).signing).toEqual({
      windows: 'signtool',
      macos: 'off',
    });
    expect(parseReleaseConfig({ signing: { macos: 'codesign' } }).signing).toEqual({
      windows: 'off',
      macos: 'codesign',
    });
  });

  it('keeps the signing modes when the config is parsed again (the CLI spreads it)', () => {
    const config = parseReleaseConfig({ signing: { windows: 'signtool', macos: 'codesign' } });
    expect(parseReleaseConfig({ ...config, versionOverride: '1.2.3' }).signing).toEqual(
      config.signing,
    );
  });

  it.each([
    ['a mode that does not exist for windows', { signing: { windows: 'codesign' } }],
    ['a mode that does not exist for macos', { signing: { macos: 'signtool' } }],
    ['a mode that is not text', { signing: { windows: true } }],
    ['a signing key that is not a platform', { signing: { linux: 'off' } }],
    ['a signing block that is not an object', { signing: 'off' }],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseReleaseConfig(raw)).toThrow(ReleaseConfigError);
  });

  it('takes the manifest validity: days, or null for a manifest that never expires', () => {
    expect(parseReleaseConfig({}).manifestValidityDays).toBe(365);
    expect(parseReleaseConfig({ manifestValidityDays: 30 }).manifestValidityDays).toBe(30);
    expect(parseReleaseConfig({ manifestValidityDays: null }).manifestValidityDays).toBeNull();
  });

  it.each([0, -1, 1.5, 3651, '30', true])('rejects the manifest validity %s', (days) => {
    expect(() => parseReleaseConfig({ manifestValidityDays: days })).toThrow(ReleaseConfigError);
  });

  it('takes the notices mode', () => {
    expect(parseReleaseConfig({ notices: 'root_only' }).notices).toBe('root_only');
    expect(parseReleaseConfig({ notices: 'per_platform' }).notices).toBe('per_platform');
  });

  it.each([
    ['a list that is not one', { targets: 'linux-x64' }],
    ['an empty list', { targets: [] }],
    ['an unknown platform', { targets: ['linux-arm64'] }],
    ['a version that is not a version', { versionOverride: 'latest' }],
    ['a version that carries a shell word', { versionOverride: '1.0.0; rm -rf /' }],
    ['an unknown key', { target: ['linux-x64'] }],
    ['a notices mode that does not exist', { notices: 'none' }],
    ['a notices mode that is not text', { notices: true }],
    ['something that is not an object', []],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseReleaseConfig(raw)).toThrow(ReleaseConfigError);
  });

  it('says what is wrong with a file that is missing or not JSON', () => {
    expect(() => loadReleaseConfig(path.join(repoRoot(), 'no-such-file.json'))).toThrow(
      /Cannot read/,
    );
    expect(() => loadReleaseConfig(path.join(repoRoot(), 'package.json.nope'))).toThrow(
      ReleaseConfigError,
    );
  });
});
