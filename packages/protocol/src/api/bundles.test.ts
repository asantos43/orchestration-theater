// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  BundlePluginHashSettingSchema,
  DEFAULT_BUNDLE_PLUGIN_HASH,
  PLUGIN_HASH_LENGTH,
  PLUGIN_HASH_MIN_LENGTH,
  PLUGIN_HASH_SHORT_LENGTH,
  shortManifestHash,
} from './bundles.js';

const HASH = 'ab12cd34ef56'.repeat(5) + 'abcd';

describe('shortManifestHash (P16d, ui.bundle_plugin_hash)', () => {
  it('is 64 characters long, as the hash of a manifest is', () => {
    expect(HASH).toHaveLength(PLUGIN_HASH_LENGTH);
  });

  it('short shows the first 12 characters, the number the mode owns', () => {
    expect(PLUGIN_HASH_SHORT_LENGTH).toBe(12);
    expect(shortManifestHash(HASH, 'short')).toBe(HASH.slice(0, 12));
  });

  it('full shows the whole hash', () => {
    expect(shortManifestHash(HASH, 'full')).toBe(HASH);
  });

  it('off shows nothing', () => {
    expect(shortManifestHash(HASH, 'off')).toBeUndefined();
  });

  it('a number shows that many characters, and all of them when it is longer than the hash', () => {
    expect(shortManifestHash(HASH, 8)).toBe(HASH.slice(0, 8));
    expect(shortManifestHash(HASH, 20)).toBe(HASH.slice(0, 20));
    expect(shortManifestHash(HASH, PLUGIN_HASH_LENGTH)).toBe(HASH);
    expect(shortManifestHash('abcd1234', 20)).toBe('abcd1234');
  });
});

describe('BundlePluginHashSettingSchema', () => {
  it('the default is short', () => {
    expect(DEFAULT_BUNDLE_PLUGIN_HASH).toBe('short');
  });

  it('accepts the three modes and a number from 8 to 64', () => {
    for (const mode of ['short', 'full', 'off'])
      expect(BundlePluginHashSettingSchema.safeParse(mode).success).toBe(true);
    for (const n of [PLUGIN_HASH_MIN_LENGTH, 16, PLUGIN_HASH_LENGTH])
      expect(BundlePluginHashSettingSchema.safeParse(n).success).toBe(true);
  });

  it('refuses a number below 8 or above 64, a fraction and any other word', () => {
    for (const bad of [7, 0, -1, 65, 8.5, 'long', '12', null])
      expect(BundlePluginHashSettingSchema.safeParse(bad).success).toBe(false);
  });
});
