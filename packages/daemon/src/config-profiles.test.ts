// SPDX-License-Identifier: MPL-2.0
import { InvalidInput } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROVIDER_TERMS_URLS,
  DRAIN_DIRECTOR_MODES,
  DRAIN_ON_TIMEOUT_MODES,
  PROFILE_ADD_LOGIN_MODES,
  PROFILE_EXEC_ENV_INHERIT_MODES,
  REMOVED_DIR_MODES,
  SAME_PROVIDER_NOTICE_MODES,
  parseConfig,
} from './config.js';

describe('profiles.* of the config (Phase 5, P2; N127 open)', () => {
  it('[proposta] has the provisional defaults', () => {
    expect(parseConfig('').profiles).toEqual({
      same_provider_notice: 'once',
      terms_url: DEFAULT_PROVIDER_TERMS_URLS,
      drain: {
        timeout: 600_000,
        on_timeout: 'handoff',
        removed_dir: 'delete',
        director: 'failover',
      },
      api_key_env: {},
      rotate_on_exhaustion: { openai: 'off' },
      commands: {},
      options: {},
      add: { login: 'ask' },
      exec: { env_inherit: 'terminal' },
      shims: { prefix: '', mode: 'auto' },
      entries: {},
    });
  });

  it('reads the commands by profile: the prefix and every mode, and refuses a prefix with a slash (P28b)', () => {
    for (const mode of ['auto', 'manual', 'off'] as const) {
      expect(
        parseConfig(['profiles:', '  shims:', "    prefix: 'ot-'", `    mode: ${mode}`].join('\n'))
          .profiles.shims,
      ).toEqual({ prefix: 'ot-', mode });
    }
    expect(() => parseConfig(['profiles:', '  shims:', "    prefix: 'a/b'"].join('\n'))).toThrow();
    expect(() => parseConfig(['profiles:', '  shims:', '    mode: always'].join('\n'))).toThrow();
  });

  it('[proposta] reads profiles.add.login: every mode, and refuses another', () => {
    for (const mode of PROFILE_ADD_LOGIN_MODES) {
      expect(
        parseConfig(['profiles:', '  add:', `    login: ${mode}`].join('\n')).profiles.add,
      ).toEqual({ login: mode });
    }
    expect(() => parseConfig(['profiles:', '  add:', '    login: always'].join('\n'))).toThrow();
  });

  it('reads the common words of profile exec by name and client, and every env_inherit mode (P28a)', () => {
    const profiles = parseConfig(
      [
        'profiles:',
        '  commands:',
        '    review:',
        '      codex: [review]',
        '    run:',
        '      my-client: []',
        '  options:',
        '    effort:',
        '      codex: [-c, model_reasoning_effort]',
      ].join('\n'),
    ).profiles;
    expect(profiles.commands).toEqual({ review: { codex: ['review'] }, run: { 'my-client': [] } });
    expect(profiles.options).toEqual({ effort: { codex: ['-c', 'model_reasoning_effort'] } });
    for (const mode of PROFILE_EXEC_ENV_INHERIT_MODES) {
      expect(parseConfig(`profiles:\n  exec:\n    env_inherit: ${mode}\n`).profiles.exec).toEqual({
        env_inherit: mode,
      });
    }
    expect(() => parseConfig('profiles:\n  exec:\n    env_inherit: all\n')).toThrow(/env_inherit/);
    // A name out of the pattern, an option with no token, an empty token.
    expect(() => parseConfig('profiles:\n  commands:\n    Review:\n      codex: [r]\n')).toThrow();
    expect(() => parseConfig('profiles:\n  options:\n    effort:\n      codex: []\n')).toThrow();
    expect(() => parseConfig("profiles:\n  commands:\n    x:\n      codex: ['']\n")).toThrow();
  });

  it('takes every mode of every key', () => {
    for (const mode of SAME_PROVIDER_NOTICE_MODES) {
      expect(
        parseConfig(`profiles:\n  same_provider_notice: ${mode}\n`).profiles.same_provider_notice,
      ).toBe(mode);
    }
    for (const mode of DRAIN_ON_TIMEOUT_MODES) {
      expect(
        parseConfig(`profiles:\n  drain:\n    on_timeout: ${mode}\n`).profiles.drain.on_timeout,
      ).toBe(mode);
    }
    for (const mode of DRAIN_DIRECTOR_MODES) {
      expect(
        parseConfig(`profiles:\n  drain:\n    director: ${mode}\n`).profiles.drain.director,
      ).toBe(mode);
    }
    expect(() => parseConfig('profiles:\n  drain:\n    director: sometimes\n')).toThrow(/director/);
    for (const mode of REMOVED_DIR_MODES) {
      expect(
        parseConfig(`profiles:\n  drain:\n    removed_dir: ${mode}\n`).profiles.drain.removed_dir,
      ).toBe(mode);
    }
  });

  it('reads the drain timeout as a duration, and 0 as no wait', () => {
    expect(parseConfig('profiles:\n  drain:\n    timeout: 90s\n').profiles.drain.timeout).toBe(
      90_000,
    );
    expect(parseConfig('profiles:\n  drain:\n    timeout: 0\n').profiles.drain.timeout).toBe(0);
  });

  it('[proposta] has the four modes of the notice, and `once` stays the default (N377)', () => {
    expect([...SAME_PROVIDER_NOTICE_MODES]).toEqual(['once', 'always', 'require', 'off']);
    expect(parseConfig('').profiles.same_provider_notice).toBe('once');
  });

  it('[proposta] profiles.terms_url adds to the built-in links and replaces one by provider (N377)', () => {
    const { profiles } = parseConfig(
      'profiles:\n  terms_url:\n    OpenAI: https://example.test/terms\n    minimax: https://example.test/minimax\n',
    );
    expect(profiles.terms_url).toEqual({
      ...DEFAULT_PROVIDER_TERMS_URLS,
      openai: 'https://example.test/terms',
      minimax: 'https://example.test/minimax',
    });
    expect(() => parseConfig('profiles:\n  terms_url:\n    openai: not-a-url\n')).toThrow(
      InvalidInput,
    );
  });

  it('maps a provider to the variable that carries its key', () => {
    const { profiles } = parseConfig('profiles:\n  api_key_env:\n    minimax: MY_MINIMAX_KEY\n');
    expect(profiles.api_key_env).toEqual({ minimax: 'MY_MINIMAX_KEY' });
  });

  it('refuses a mode it does not know, a bad variable name and an unknown key', () => {
    expect(() => parseConfig('profiles:\n  same_provider_notice: sometimes\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('profiles:\n  drain:\n    on_timeout: drop\n')).toThrow(InvalidInput);
    expect(() => parseConfig('profiles:\n  drain:\n    removed_dir: archive\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('profiles:\n  api_key_env:\n    minimax: "not a name"\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('profiles:\n  extra: 1\n')).toThrow(InvalidInput);
  });
});

describe('profiles.<client>/<profile> of the config (Phase 5, P14)', () => {
  it('reads the local block of a profile, with the defaults of the local model server', () => {
    const { profiles } = parseConfig(
      'profiles:\n  opencode/local:\n    local:\n      server: llama-cpp\n      url: http://127.0.0.1:8080/v1\n',
    );
    expect(profiles.entries['opencode/local']?.local).toMatchObject({
      server: 'llama-cpp',
      url: 'http://127.0.0.1:8080/v1',
    });
    // The keys of profiles.* keep working beside the profile blocks.
    expect(profiles.same_provider_notice).toBe('once');
  });

  it('takes a profile with no local block', () => {
    expect(parseConfig('profiles:\n  codex/main: {}\n').profiles.entries['codex/main']).toEqual({});
  });

  it('refuses a key that is neither a key of profiles nor a profile, naming it', () => {
    expect(() => parseConfig('profiles:\n  banana:\n    local: {}\n')).toThrow(/banana/u);
  });

  it('takes codex_link on an OpenCode profile (P25, N156)', () => {
    const { profiles } = parseConfig('profiles:\n  opencode/oai:\n    codex_link: chatgpt\n');
    expect(profiles.entries['opencode/oai']).toEqual({ codex_link: 'chatgpt' });
  });

  it('refuses codex_link outside an OpenCode profile, and a name that is not a profile name', () => {
    expect(() => parseConfig('profiles:\n  codex/main:\n    codex_link: other\n')).toThrow(
      /only for an opencode/u,
    );
    expect(() => parseConfig('profiles:\n  opencode/oai:\n    codex_link: codex/main\n')).toThrow(
      /name of a Codex profile/u,
    );
    expect(() => parseConfig('profiles:\n  opencode/oai:\n    codex_link: ""\n')).toThrow(
      InvalidInput,
    );
  });

  it('refuses an unknown key inside a profile and a bad local block', () => {
    expect(() => parseConfig('profiles:\n  opencode/local:\n    dir: /x\n')).toThrow(InvalidInput);
    expect(() =>
      parseConfig('profiles:\n  opencode/local:\n    local:\n      server: vllm\n'),
    ).toThrow(InvalidInput);
  });
});
