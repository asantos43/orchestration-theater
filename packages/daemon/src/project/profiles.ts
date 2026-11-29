// SPDX-License-Identifier: MPL-2.0
import { renderProfileFiles, type ProfileFile, type ProjectProfile } from '@otheater/core';

/**
 * The project profiles as registry entries (Phase 11c, P8). A profile is data: an id, a version
 * and the files a new project is born with (`ProjectProfileSchema`, in `@otheater/core`). The
 * `software` profile of architecture 5.20 is the official one, in this same form, and writes the
 * same five files as before the registry (the test of `profiles.test.ts` holds their hashes). A
 * profile of a bundle comes in the `scenarios` section (`bundles/sections/scenarios.ts`) with the
 * name `<bundle>/<id>`.
 */

/** The id of the official profile, and what `projects.init.profile` is by default. */
export const SOFTWARE_PROFILE_ID = 'software';

/** Where the profile keeps the command of the tests: CI and `run_tests` run the same file. */
export const SOFTWARE_TEST_SCRIPT = 'scripts/test.sh';

/**
 * `actions/checkout` is at v7 (latest release v7.0.1). [V: `gh api repos/actions/checkout/releases/latest`,
 * 2026-11-17]
 */
const SOFTWARE_FILES: readonly ProfileFile[] = [
  {
    path: 'README.md',
    content: [
      '# {{ot:name}}',
      '',
      'Project created by the OTheater with the `software` profile.',
      '',
      '## Tests',
      '',
      `Run \`./${SOFTWARE_TEST_SCRIPT}\`. It is the one command the CI and the OTheater run, so the project has`,
      'one place that says what "the tests pass" means.',
      '',
      'The script that comes with the project is a placeholder: it prints "no tests configured; edit',
      'scripts/test.sh" and exits 0, so the CI passes without testing anything until you replace the',
      'body of the script with the real test command of the project.',
      '',
      '## Changes',
      '',
      'Commits follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) and the',
      'changes are listed in [CHANGELOG.md](CHANGELOG.md), in the',
      '[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format. Every delivery of the',
      'OTheater adds its entry under `[Unreleased]`.',
      '',
    ].join('\n'),
  },
  {
    path: '.gitignore',
    content: [
      '# Dependencies and build output',
      'node_modules/',
      'dist/',
      'build/',
      'target/',
      '__pycache__/',
      '*.pyc',
      '',
      '# Local files',
      '.env',
      '.env.*',
      '!.env.example',
      '*.log',
      '.DS_Store',
      '',
    ].join('\n'),
  },
  {
    // Empty `[Unreleased]`: the first delivery adds the subsection of its type under it.
    path: 'CHANGELOG.md',
    content: [
      '# Changelog',
      '',
      'All notable changes to this project will be documented in this file.',
      '',
      'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).',
      '',
      '## [Unreleased]',
      '',
    ].join('\n'),
  },
  {
    path: SOFTWARE_TEST_SCRIPT,
    executable: true,
    content: [
      '#!/usr/bin/env sh',
      '# The command that says whether the project is fine: the CI and the OTheater run this file.',
      '# Replace the body with the real test command (`npm test`, `cargo test`, `pytest`, ...).',
      'set -eu',
      '',
      'echo "No tests configured; edit scripts/test.sh."',
      'exit 0',
      '',
    ].join('\n'),
  },
  {
    path: '.github/workflows/ci.yml',
    content: [
      'name: CI',
      '',
      'on:',
      '  push:',
      '    branches: [{{ot:mainBranchJson}}]',
      '  pull_request:',
      '',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v7',
      '      - name: Test',
      `        run: ./${SOFTWARE_TEST_SCRIPT}`,
      '',
    ].join('\n'),
  },
];

/** What changes to what `software` writes raise: the number in the first commit of a project. */
export const SOFTWARE_PROFILE_VERSION = 1;

/** The `software` profile of architecture 5.20, as data. */
export const SOFTWARE_PROFILE: ProjectProfile = {
  kind: 'project_profile',
  id: SOFTWARE_PROFILE_ID,
  version: SOFTWARE_PROFILE_VERSION,
  title: 'Software project',
  description:
    'README, .gitignore, a Keep a Changelog file, the test script and a GitHub Actions CI.',
  files: [...SOFTWARE_FILES],
};

/** What a profile entry of the registry is: the profile and the bundle it came with (`null`: official). */
export interface ProfileEntry {
  /** The name in the registry: `software`, or `<bundle>/<id>` for a bundle's. */
  readonly name: string;
  readonly bundleId: string | null;
  readonly profile: ProjectProfile;
}

/** The official entry: `software`, always in the registry. */
export const SOFTWARE_PROFILE_ENTRY: ProfileEntry = {
  name: SOFTWARE_PROFILE_ID,
  bundleId: null,
  profile: SOFTWARE_PROFILE,
};

/** Where the daemon finds a profile by its name (`ScenarioCatalog.profile`). */
export type ProfileLookup = (name: string) => Promise<ProfileEntry | undefined>;

/** The files of a new project of this profile: placeholders filled. */
export function renderProfile(
  profile: ProjectProfile,
  values: { readonly name: string; readonly mainBranch: string },
): readonly ProfileFile[] {
  return renderProfileFiles(profile, values);
}
