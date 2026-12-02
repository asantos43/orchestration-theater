// SPDX-License-Identifier: MPL-2.0

/*
 * The example data of the "1. Terminal" screen of the mockup (`MOCK.terminal`), for the `sample`
 * data mode. Commands and program output are literals; every sentence is in the `web` catalog under
 * `sample.terminal.*` (a line with `key` instead of `text`).
 */

/** `cmd` a command after the prompt; `o` ok, `e` error, `w` warning, `m` muted output. */
export type SampleLineKind = 'cmd' | 'o' | 'e' | 'w' | 'm';

export type SampleLine =
  | { readonly k: SampleLineKind; readonly text: string }
  | { readonly k: SampleLineKind; readonly key: string };

export interface SampleSession {
  readonly id: string;
  /** `undefined`: `shell N` by its number; otherwise the name of the tab. */
  readonly name?: string | undefined;
  readonly nameKey?: string | undefined;
  readonly pid: number | null;
  readonly lines: readonly SampleLine[];
}

export const SAMPLE_TERMINAL_PROMPT = 'ator@loja-api';
export const SAMPLE_TERMINAL_WORKTREE = 'peca/14/D2/1';
export const SAMPLE_TERMINAL_CWD = '.worktrees/peca-14-D2';
export const SAMPLE_TERMINAL_MODE = 'sandbox';

export const SAMPLE_TERMINAL_SESSIONS: readonly SampleSession[] = [
  {
    id: 's1',
    name: 'shell 1',
    pid: null,
    lines: [
      { k: 'cmd', text: 'git status -sb' },
      { k: 'm', text: '## peca/14/D2/1...origin/peca/14' },
      { k: 'w', text: ' M src/auth/session.ts' },
      { k: 'o', text: 'A  src/auth/oauth.ts' },
      { k: 'o', text: '?? tests/oauth.spec.ts' },
      { k: 'cmd', text: 'pnpm test auth' },
      { k: 'm', text: '> loja-api@1.4.0 test /loja-api' },
      { k: 'o', text: '✓ oauth.authorize › google (12 ms)' },
      { k: 'o', text: '✓ oauth.authorize › github (9 ms)' },
      { k: 'o', key: 'sample.terminal.refresh' },
      { k: 'e', text: '✗ oauth.callback › google › troca código por token' },
      { k: 'e', key: 'sample.terminal.missingEnv' },
      { k: 'w', key: 'sample.terminal.summary' },
    ],
  },
  {
    id: 's2',
    nameKey: 'sample.terminal.server',
    pid: 4812,
    lines: [
      { k: 'cmd', text: 'pnpm dev' },
      { k: 'm', text: '> loja-api@1.4.0 dev /loja-api' },
      { k: 'o', key: 'sample.terminal.listening' },
      { k: 'm', text: 'GET /login 200 4 ms' },
      { k: 'm', text: 'GET /auth/google 302 6 ms' },
    ],
  },
];

/** The answers of the example shell, by command. */
export const SAMPLE_TERMINAL_ANSWERS: Readonly<Record<string, readonly SampleLine[]>> = {
  ls: [{ k: 'm', text: 'package.json  src  tests  docs  README.md' }],
  pwd: [{ k: 'm', text: '/loja-api/.worktrees/peca-14-D2' }],
  'git status': [
    { k: 'w', text: ' M src/auth/session.ts' },
    { k: 'o', text: 'A  src/auth/oauth.ts' },
  ],
  'pnpm test': [
    { k: 'o', key: 'sample.terminal.testsOk' },
    { k: 'e', key: 'sample.terminal.testsFail' },
  ],
};
