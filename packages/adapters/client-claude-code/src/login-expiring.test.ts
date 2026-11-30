// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClientAdapterWarning, Profile, RolePolicy } from '@otheater/core';
import { FakeProcessLauncher, FakeSessionTransport } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeCodeAdapter } from './claude-code-adapter.js';
import { recognizeLoginExpiring } from './login-expiring.js';

// [N] The text the real client writes was not recorded (spikes/no-session/README.md, item 4). Every
// line below is INVENTED, with an invented date, to cover the shapes the recognizer tolerates.
const RECOGNIZED: readonly (readonly [string, string | undefined])[] = [
  [
    'Warning: your login may expire on 2031-03-09. Renewing it does not extend the term.',
    '2031-03-09',
  ],
  [
    'Your OAuth token expires at 2031-03-09T10:00:00Z; refreshing will not extend it',
    '2031-03-09T10:00:00Z',
  ],
  ['login session expiring soon (Mar 9, 2031), renewal does not prolong it', 'Mar 9, 2031'],
  ['Sign-in expires 9 March 2031', '9 March 2031'],
  ['LOGIN EXPIRES 09/03/2031', '09/03/2031'],
  // No date: still a notice, with nothing to say about when.
  ['Your login is about to expire. Renewing does not extend it.', undefined],
];

// [N] Invented as well.
const IGNORED: readonly string[] = [
  'starting up',
  'Loaded 3 plugins in 120ms (cache expires: never)',
  // An auth error stays on the path of normalize-error.ts.
  'Authentication error: your login expired. Please run /login',
  'Error: OAuth token has expired',
  'Login failed: the token expires 2031-03-09',
  '',
];

describe('recognizeLoginExpiring', () => {
  it.each(RECOGNIZED)('recognizes %j and takes the date %j', (line, expiresAt) => {
    const found = recognizeLoginExpiring(line);
    expect(found).toBeDefined();
    expect(found?.expiresAt).toBe(expiresAt);
  });

  it.each(IGNORED)('does not recognize %j', (line) => {
    expect(recognizeLoginExpiring(line)).toBeUndefined();
  });
});

const policy: RolePolicy = {
  nativeTools: ['read', 'search'],
  nativeShell: 'none',
  mcpServers: [],
  mcpTools: {},
  onAsk: 'reject',
  bypass: 'forbidden',
  writeScope: 'worktree',
  network: { allow: [] },
};

describe('ClaudeCodeAdapter stderr watching (P2d)', () => {
  let root: string;
  let profile: Profile;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ot-claude-login-'));
    profile = { client: 'claude-code', profile: 'p', id: 'claude-code/p', dir: join(root, 'p') };
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('warns login_expiring once per process, with the date and never with the line', async () => {
    const launcher = new FakeProcessLauncher();
    const warnings: ClientAdapterWarning[] = [];
    const adapter = new ClaudeCodeAdapter({
      launcher,
      baseEnv: {},
      sandbox: { fields: ['writeScope', 'network'] },
      onWarning: (warning) => warnings.push(warning),
    });
    const via = new FakeSessionTransport({ id: 'acp' });
    await adapter.openSession(profile, policy, '/work', via);
    const process = launcher.launched[0];
    const stderr = via.opened[0]?.process.stderr;
    if (process === undefined || stderr === undefined) throw new Error('not opened');
    const reader = stderr.getReader();
    for (const text of [
      'Warning: your login may expire on 2031-03-09 for user someone-invented\n',
      'Your login will expire on 2031-04-01\n',
    ]) {
      process.writeStderr(text);
      await reader.read();
    }
    expect(warnings).toEqual([
      { kind: 'login_expiring', clientId: 'claude-code', expiresAt: '2031-03-09' },
    ]);
    expect(JSON.stringify(warnings)).not.toContain('someone-invented');
    await process.killTree();
  });
});
