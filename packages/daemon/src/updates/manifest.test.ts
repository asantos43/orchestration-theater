// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { phaseOf, UpdateStop } from './errors.js';
import { buildDesktopArchive, sha256Of } from './desktop-fixture.js';
import { assetFor, desktopAssetName, parseManifest } from './manifest.js';
import { buildRelease, makeKeys } from './release-fixture.js';

const keys = makeKeys();
const parse = (over: Record<string, unknown> = {}): ReturnType<typeof parseManifest> =>
  parseManifest(buildRelease(keys, { version: '1.2.3', manifest: over }).manifestBytes);

function reason(over: Record<string, unknown>): string | undefined {
  try {
    parse(over);
    return undefined;
  } catch (error) {
    return error instanceof UpdateStop ? error.reason : 'other';
  }
}

describe('the manifest', () => {
  it('reads a good one, and ignores a field it does not know', () => {
    const manifest = parse({ future: true, schemas: { store: 3, telemetry: 1 } });
    expect(manifest).toMatchObject({
      version: '1.2.3',
      channel: 'stable',
      schemas: { store: 3, telemetry: 1 },
    });
    expect(assetFor(manifest, 'linux-x64')?.name).toBe('otheater-1.2.3-linux-x64');
    expect(assetFor(manifest, 'darwin-arm64')).toBeUndefined();
  });

  it('refuses what is not a manifest', () => {
    expect(reason({ schema: 2 })).toBe('bad_manifest');
    expect(reason({ version: 'latest' })).toBe('bad_manifest');
    expect(reason({ version: 'v1.2.3' })).toBe('bad_manifest');
    expect(reason({ channel: 'nightly' })).toBe('bad_manifest');
    expect(reason({ publishedAt: 'yesterday' })).toBe('bad_manifest');
    expect(reason({ assets: [] })).toBe('bad_manifest');
    expect(reason({ minVersion: 'x' })).toBe('bad_manifest');
    expect(() => parseManifest(Buffer.from('not json'))).toThrow(UpdateStop);
    expect(() => parseManifest(Buffer.from([0xff, 0xfe]))).toThrow(UpdateStop);
  });

  it('refuses an executable that has a bad name, size or hash', () => {
    const asset = { platform: 'linux-x64', kind: 'exe', size: 10, sha256: 'a'.repeat(64) };
    expect(reason({ assets: [{ ...asset, name: '../evil' }] })).toBe('bad_manifest');
    expect(reason({ assets: [{ ...asset, name: 'a/b' }] })).toBe('bad_manifest');
    expect(reason({ assets: [{ ...asset, name: 'ok', size: 0 }] })).toBe('bad_manifest');
    expect(reason({ assets: [{ ...asset, name: 'ok', size: 2 ** 40 }] })).toBe('bad_manifest');
    expect(reason({ assets: [{ ...asset, name: 'ok', sha256: 'A'.repeat(64) }] })).toBe(
      'bad_manifest',
    );
    expect(reason({ assets: [{ ...asset, name: 'ok' }] })).toBeUndefined();
  });

  it('accepts the notices of a platform as an asset, and they are not an update either', () => {
    const manifest = parse({
      assets: [
        {
          platform: 'linux-x64',
          kind: 'exe',
          name: 'otheater-linux-x64',
          size: 9,
          sha256: 'a'.repeat(64),
        },
        {
          platform: 'linux-x64',
          kind: 'notices',
          name: 'THIRD_PARTY_NOTICES-linux-x64.md',
          size: 5,
          sha256: 'c'.repeat(64),
        },
      ],
    });
    expect(assetFor(manifest, 'linux-x64')?.name).toBe('otheater-linux-x64');
  });

  it('the installer is not an update', () => {
    const manifest = parse({
      assets: [
        {
          platform: 'win32-x64',
          kind: 'setup',
          name: 'ot-setup.exe',
          size: 5,
          sha256: 'b'.repeat(64),
        },
      ],
    });
    expect(assetFor(manifest, 'win32-x64')).toBeUndefined();
  });

  it('gives the setup of the platform when it is asked for (an install for all users, P23b)', () => {
    const manifest = parse({
      assets: [
        {
          platform: 'win32-x64',
          kind: 'exe',
          name: 'otheater-win32-x64.exe',
          size: 7,
          sha256: 'a'.repeat(64),
        },
        {
          platform: 'win32-x64',
          kind: 'setup',
          name: 'ot-setup.exe',
          size: 5,
          sha256: 'b'.repeat(64),
        },
      ],
    });
    expect(assetFor(manifest, 'win32-x64')?.name).toBe('otheater-win32-x64.exe');
    expect(assetFor(manifest, 'win32-x64', 'exe')?.name).toBe('otheater-win32-x64.exe');
    expect(assetFor(manifest, 'win32-x64', 'setup')?.name).toBe('ot-setup.exe');
    expect(assetFor(manifest, 'linux-x64', 'setup')).toBeUndefined();
  });
});

describe('what each reason of an update ends as', () => {
  it('the reasons of the elevation and of the setup are failures', () => {
    for (const reason of ['elevation_denied', 'elevation_failed', 'setup_failed'] as const) {
      expect(phaseOf(reason)).toBe('failed');
    }
  });
});

describe('the manifest with the desktop app (Phase 13, P8)', () => {
  const archive = buildDesktopArchive('1');

  it('lists the app as a component of its own, with its own name, size and SHA-256', () => {
    const release = buildRelease(keys, { version: '1.2.3', desktop: { archive } });
    const manifest = parseManifest(release.manifestBytes);
    const app = assetFor(manifest, 'linux-x64', 'desktop');
    expect(app).toMatchObject({
      kind: 'desktop',
      name: 'otheater-desktop-1.2.3-linux-x64.tar.gz',
      size: archive.length,
      sha256: sha256Of(archive),
    });
    // The executable is the same asset it always was, found by the default kind.
    expect(assetFor(manifest, 'linux-x64')?.name).toBe('otheater-1.2.3-linux-x64');
    expect(assetFor(manifest, 'linux-x64')?.sha256).not.toBe(app?.sha256);
  });

  it('an old manifest, with no app, is still valid and has no desktop asset', () => {
    const manifest = parseManifest(buildRelease(keys, { version: '1.2.3' }).manifestBytes);
    expect(assetFor(manifest, 'linux-x64', 'desktop')).toBeUndefined();
    expect(assetFor(manifest, 'linux-x64')).toBeDefined();
  });

  it('refuses an app asset with a name that leaves the folder or a hash that is not one', () => {
    const asset = { platform: 'linux-x64', kind: 'desktop', size: 10, sha256: 'a'.repeat(64) };
    expect(reason({ assets: [{ ...asset, name: '../evil.tar.gz' }] })).toBe('bad_manifest');
    expect(reason({ assets: [{ ...asset, name: 'x.tar.gz', sha256: 'zz' }] })).toBe('bad_manifest');
    expect(reason({ assets: [{ ...asset, name: 'x.tar.gz' }] })).toBeUndefined();
  });

  it('names the archive of the app as the release and the installer look for it', () => {
    expect(desktopAssetName('win32-x64', '1.2.3')).toBe('otheater-desktop-1.2.3-win32-x64.tar.gz');
    expect(desktopAssetName('linux-x64', '1.2.3-rc.1+build.5')).toBe(
      'otheater-desktop-1.2.3-rc.1-linux-x64.tar.gz',
    );
  });
});
