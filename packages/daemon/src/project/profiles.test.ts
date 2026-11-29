// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { ProjectProfileSchema } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import {
  SOFTWARE_PROFILE,
  SOFTWARE_PROFILE_ENTRY,
  SOFTWARE_PROFILE_ID,
  renderProfile,
} from './profiles.js';
import { softwareTemplate } from './template.js';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

function hashes(mainBranch: string): Record<string, string> {
  const files = renderProfile(SOFTWARE_PROFILE, { name: 'Demo App', mainBranch });
  return Object.fromEntries(files.map((file) => [file.path, sha(file.content)]));
}

describe('the software profile as a registry entry (P8 of Phase 11c)', () => {
  it('is the official entry, in the form a bundle profile has', () => {
    expect(SOFTWARE_PROFILE_ENTRY).toEqual({
      name: SOFTWARE_PROFILE_ID,
      bundleId: null,
      profile: SOFTWARE_PROFILE,
    });
    expect(ProjectProfileSchema.safeParse(SOFTWARE_PROFILE).success).toBe(true);
  });

  // The hashes were taken from the output of the template before the registry existed, so this
  // test says the behaviour of `software` did not change.
  it('writes the same five files as before the registry', () => {
    expect(hashes('main')).toEqual({
      'README.md': '24d8d8116a094a1ac68818d606c1549cbad5e3397d48780d54a22a6daf45e1af',
      '.gitignore': '5fc9f9db9f5a78de7e878572ec8f6b2c330251ca56b9c60f6172276cfe1cb5ac',
      'CHANGELOG.md': 'ed87491f9450ef2c8114d424ce3e93dbdef57686c1292e86ba820f8603e47be7',
      'scripts/test.sh': '53cae51f1ff5a083199c200d9bfec37d1e0a9ca775516adb0504b089d14f1fea',
      '.github/workflows/ci.yml':
        'b310e8345856ac8dfdcbb261523ab14b1b245aa0f21aa16aa347eddc40f67fe2',
    });
  });

  it('quotes the main branch in the CI file', () => {
    const odd = hashes('trunk"q');
    expect(odd['.github/workflows/ci.yml']).toBe(
      'e4d52c8c03b0efaa890b3b43e5008dd7f5796a6d8dbfa12921105b053f3aae09',
    );
  });

  it('keeps the test script executable', () => {
    const files = softwareTemplate({ name: 'x', mainBranch: 'main' });
    expect(files.find((file) => file.path === 'scripts/test.sh')?.executable).toBe(true);
    expect(files.filter((file) => file.executable === true)).toHaveLength(1);
  });

  it('is what softwareTemplate renders', () => {
    expect(softwareTemplate({ name: 'Demo App', mainBranch: 'main' })).toEqual(
      renderProfile(SOFTWARE_PROFILE, { name: 'Demo App', mainBranch: 'main' }),
    );
  });
});
