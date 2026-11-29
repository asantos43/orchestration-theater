// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { BundleRejection } from './errors.js';
import {
  buildBundleManifest,
  isBundleRelativePath,
  parseBundleManifest,
  sha256Hex,
  sha256Of,
} from './manifest.js';

const FILE = Buffer.from('id: a\n');
const HASH = '0'.repeat(64);

describe('isBundleRelativePath', () => {
  it('accepts relative paths made of plain segments', () => {
    for (const path of ['a.yaml', 'workflows/review.yml', 'a/b/c-d_e.1.yaml', 'docs/guide.md']) {
      expect(isBundleRelativePath(path)).toBe(true);
    }
  });

  it('refuses what leaves the folder, is hidden or absolute', () => {
    for (const path of [
      '../a.yaml',
      'a/../b.yaml',
      '/etc/a.yaml',
      '.hidden.yaml',
      'a//b.yaml',
      'a\\b.yaml',
      'a.yaml/',
      '',
      `${'x'.repeat(200)}.yaml`,
    ]) {
      expect(isBundleRelativePath(path)).toBe(false);
    }
  });
});

describe('the manifest', () => {
  it('is written and read back with the header, the sections and the hash of every file', () => {
    const text = buildBundleManifest({
      id: 'review-kit',
      version: '1.2.0',
      description: 'Reviews: "quoted"\nand a second line',
      requires: { otheater: '0.5.0' },
      sections: [{ name: 'workflows', files: [{ path: 'workflows/review.yaml', bytes: FILE }] }],
    });
    const parsed = parseBundleManifest(text);
    expect(parsed.header).toEqual({
      manifest_version: 1,
      id: 'review-kit',
      version: '1.2.0',
      description: 'Reviews: "quoted"\nand a second line',
      requires: { otheater: '0.5.0' },
    });
    expect([...parsed.sections]).toEqual([
      ['workflows', [{ path: 'workflows/review.yaml', sha256: sha256Hex(FILE) }]],
    ]);
  });

  it('keeps the sections it does not know as raw values, in the order of the file', () => {
    const text = buildBundleManifest({
      id: 'a',
      version: '1.0.0',
      sections: [
        { name: 'workflows', files: [{ path: 'a.yaml', bytes: FILE }] },
        { name: 'prompts', files: [{ path: 'p.md', bytes: FILE }] },
      ],
    });
    expect([...parseBundleManifest(text).sections.keys()]).toEqual(['workflows', 'prompts']);
  });

  it('hashes with a prefix for the record and without it for the manifest', () => {
    expect(sha256Of(FILE)).toBe(`sha256:${sha256Hex(FILE)}`);
    expect(sha256Hex(FILE)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses what is not a manifest, saying where', () => {
    const bad = (text: string, pattern: RegExp): void => {
      expect(() => parseBundleManifest(text)).toThrow(BundleRejection);
      expect(() => parseBundleManifest(text)).toThrow(pattern);
    };
    const section = `workflows:\n  - path: a.yaml\n    sha256: "${HASH}"\n`;
    bad('id: [\n', /not valid YAML/);
    bad('- a\n- b\n', /map of keys/);
    bad(`manifest_version: 1\nid: Review\nversion: 1.0.0\n${section}`, /id/);
    bad(`manifest_version: 1\nid: a\nversion: "1"\n${section}`, /version/);
    bad(`id: a\nversion: 1.0.0\n${section}`, /manifest_version/);
    bad(
      `manifest_version: 2\nid: a\nversion: 1.0.0\n${section}`,
      /manifest_version 2 is not supported/,
    );
    bad(
      `manifest_version: 1\nid: a\nversion: 1.0.0\nrequires:\n  otheater: x\n${section}`,
      /requires/,
    );
    bad(`manifest_version: 1\nid: a\nversion: 1.0.0\n`, /no section/);
    bad(`manifest_version: 1\nid: a\nversion: 1.0.0\nBadSection: []\n`, /BadSection/);
  });

  it('puts the path of the problem in the rejection', () => {
    try {
      parseBundleManifest(`manifest_version: 1\nid: A\nversion: 1.0.0\nworkflows: []\n`);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BundleRejection);
      expect((error as BundleRejection).reason).toBe('manifest');
      expect((error as BundleRejection).path).toBe('bundle.yaml: id');
    }
  });
});
