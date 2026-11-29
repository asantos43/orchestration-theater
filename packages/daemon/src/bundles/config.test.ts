// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { generateTestKey } from './bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS, type BundlesSettings } from './config.js';

describe('bundles', () => {
  it('the defaults of the configuration are the defaults of the installer', () => {
    const settings: BundlesSettings = parseConfig('').bundles;
    expect(settings).toEqual(DEFAULT_BUNDLES_SETTINGS);
  });

  it('reads the keys of the plan, the durations and the sizes', () => {
    const key = generateTestKey().publicLine;
    const config = parseConfig(
      [
        'bundles:',
        '  packages:',
        '    sources: git',
        '    signature: require',
        `    trusted_keys: ["${key} author@example.invalid"]`,
        '    unsigned: reject',
        '    activate: always',
        '    fetch_timeout: 30s',
        '    verify_timeout: 5s',
        '    max_files: 20',
        '    max_bytes: 2MB',
        '    ssh_keygen: /usr/bin/ssh-keygen',
        '  sections:',
        '    workflows:',
        '      max_workflows: 3',
        '    scenarios:',
        '      max_templates: 4',
        '      max_profiles: 2',
        '  plugins:',
        '    references: off',
        '    enable: on_install',
        '',
      ].join('\n'),
    );
    expect(config.bundles).toEqual({
      packages: {
        sources: ['git'],
        signature: 'require',
        trusted_keys: [`${key} author@example.invalid`],
        unsigned: 'reject',
        activate: 'always',
        fetch_timeout: 30_000,
        verify_timeout: 5_000,
        max_files: 20,
        max_bytes: 2 * 1024 * 1024,
        ssh_keygen: '/usr/bin/ssh-keygen',
      },
      presets: DEFAULT_BUNDLES_SETTINGS.presets,
      docs: DEFAULT_BUNDLES_SETTINGS.docs,
      sections: {
        presets: { max_presets: 20 },
        workflows: { max_workflows: 3 },
        roles: { max_roles: 20 },
        scenarios: { max_templates: 4, max_profiles: 2 },
        prompts: { max_prompts: 50, max_prompt_bytes: 64 * 1024 },
        docs: { max_docs: 200 },
      },
      plugins: { references: 'off', enable: 'on_install' },
    });
  });

  it('reads bundles.docs (P10): the modes, the limits and the size', () => {
    const config = parseConfig(
      [
        'bundles:',
        '  docs:',
        '    access: all_roles',
        '    search: off',
        '    max_read_chars: 500',
        '    max_results: 3',
        '    max_file_bytes: 64KB',
        '    untrusted_text: mark',
        '  sections:',
        '    docs:',
        '      max_docs: 7',
        '',
      ].join('\n'),
    );
    expect(config.bundles.docs).toEqual({
      access: 'all_roles',
      search: 'off',
      max_read_chars: 500,
      max_results: 3,
      max_file_bytes: 64 * 1024,
      untrusted_text: 'mark',
    });
    expect(config.bundles.sections.docs).toEqual({ max_docs: 7 });
    expect(parseConfig('').bundles.docs).toEqual({
      access: 'declared_roles',
      search: 'lexical',
      max_read_chars: 20_000,
      max_results: 10,
      max_file_bytes: 1024 * 1024,
      untrusted_text: 'mark_and_truncate',
    });
    expect(() => parseConfig('bundles:\n  docs:\n    access: some\n')).toThrow(/access/);
    expect(() => parseConfig('bundles:\n  docs:\n    search: semantic\n')).toThrow(/search/);
    expect(() => parseConfig('bundles:\n  docs:\n    untrusted_text: trust\n')).toThrow(
      /untrusted_text/,
    );
    expect(() => parseConfig('bundles:\n  docs:\n    max_results: 0\n')).toThrow(/max_results/);
  });

  it('accepts a list of sources and removes the repeated one', () => {
    const config = parseConfig('bundles:\n  packages:\n    sources: [file, git, file]\n');
    expect(config.bundles.packages.sources).toEqual(['file', 'git']);
  });

  it('rejects an unknown mode, a key that is not a public key and an unknown key', () => {
    expect(() => parseConfig('bundles:\n  packages:\n    signature: maybe\n')).toThrow(/signature/);
    expect(() => parseConfig('bundles:\n  packages:\n    unsigned: accept\n')).toThrow(/unsigned/);
    expect(() => parseConfig('bundles:\n  packages:\n    sources: npm\n')).toThrow(/sources/);
    expect(() => parseConfig('bundles:\n  packages:\n    trusted_keys: ["not a key"]\n')).toThrow(
      /trusted_keys/,
    );
    expect(() => parseConfig('bundles:\n  packages:\n    nothing: 1\n')).toThrow(/nothing/);
    expect(() => parseConfig('bundles:\n  sections:\n    nothing:\n      max: 1\n')).toThrow(
      /nothing/,
    );
    expect(() => parseConfig('bundles:\n  sections:\n    roles:\n      max: 1\n')).toThrow(/max/);
  });

  it('does not read the old workflows.packages block', () => {
    expect(() => parseConfig('workflows:\n  packages:\n    signature: require\n')).toThrow(
      /packages/,
    );
  });
});
