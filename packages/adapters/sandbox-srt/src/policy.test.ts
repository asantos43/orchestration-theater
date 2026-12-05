// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { SandboxRequest } from '@otheater/core';
import { InvalidInput } from '@otheater/core';
import {
  allowedDomains,
  bridgePorts,
  bridgeScript,
  commandIdFor,
  filesystemRules,
  readDenies,
  shellLine,
  shellQuote,
} from './policy.js';

function request(overrides: Partial<SandboxRequest> = {}): SandboxRequest {
  return {
    launch: { cmd: 'client', args: ['--acp'], cwd: '/work/wt', env: { PATH: '/bin' } },
    policy: { writeScope: 'worktree', network: { allow: ['api.example.com'] } },
    worktree: '/work/wt',
    profileDirs: ['/data/profiles/claude/a'],
    extraWritePaths: ['/work/cache'],
    secretPaths: ['/home/u/.ssh', '/data', '.env', '.env.*'],
    domains: ['api.provider.com', 'api.example.com'],
    ...overrides,
  };
}

describe('filesystemRules', () => {
  it('writes only in the worktree, the profile folders, the extra folders and the own temp folder', () => {
    const rules = filesystemRules(request(), '/tmp/ot');
    expect(rules.allowWrite).toEqual([
      '/work/wt',
      '/data/profiles/claude/a',
      '/work/cache',
      '/tmp/ot',
    ]);
    expect(rules.denyWrite).toEqual([]);
  });

  it('denies the secret paths and anchors the bare names under the worktree and the extra folders', () => {
    const rules = filesystemRules(request(), '/tmp/ot');
    expect(rules.denyRead).toEqual([
      '/home/u/.ssh',
      '/data',
      '/work/wt/**/.env',
      '/work/cache/**/.env',
      '/work/wt/**/.env.*',
      '/work/cache/**/.env.*',
    ]);
  });

  it('reads again the profile folder that lies inside a secret path, and the worktree only if it does', () => {
    expect(filesystemRules(request(), '/tmp/ot').allowRead).toEqual(['/data/profiles/claude/a']);
    expect(
      filesystemRules(request({ worktree: '/data/worktrees/w1' }), '/tmp/ot').allowRead,
    ).toEqual(['/data/worktrees/w1', '/data/profiles/claude/a']);
  });

  it('reads again, never writes, a readPaths folder inside a secret path (the managed adapters)', () => {
    const rules = filesystemRules(
      request({ readPaths: ['/data/adapters', '/opt/elsewhere'] }),
      '/tmp/ot',
    );
    expect(rules.allowRead).toEqual(['/data/profiles/claude/a', '/data/adapters']);
    expect(rules.allowWrite).not.toContain('/data/adapters');
  });

  it('does not repeat a path that is listed twice', () => {
    const rules = filesystemRules(request({ extraWritePaths: ['/work/wt', '/tmp/ot'] }), '/tmp/ot');
    expect(rules.allowWrite).toEqual(['/work/wt', '/data/profiles/claude/a', '/tmp/ot']);
  });

  it('keeps the worktree readable but not writable with readOnlyWorktree (P15)', () => {
    const rules = filesystemRules(request({ readOnlyWorktree: true }), '/tmp/ot');
    expect(rules.allowWrite).toEqual(['/data/profiles/claude/a', '/work/cache', '/tmp/ot']);
    expect(rules.denyWrite).toEqual(['/work/wt']);
    // What it reads is the same as for a writable worktree.
    expect(rules.denyRead).toEqual(filesystemRules(request(), '/tmp/ot').denyRead);
    expect(filesystemRules(request({ readOnlyWorktree: false }), '/tmp/ot').denyWrite).toEqual([]);
  });
});

describe('readDenies', () => {
  it('tolerates a trailing slash and no roots', () => {
    expect(readDenies(['/a/b/', '.env'], [])).toEqual(['/a/b']);
    expect(readDenies(['.env'], ['/w/'])).toEqual(['/w/**/.env']);
  });
});

describe('allowedDomains', () => {
  it('joins the role policy and the daemon, once each', () => {
    expect(allowedDomains(request())).toEqual(['api.example.com', 'api.provider.com']);
    expect(
      allowedDomains(
        request({ policy: { writeScope: 'worktree', network: { allow: [] } }, domains: [] }),
      ),
    ).toEqual([]);
  });
});

describe('shell quoting', () => {
  it('quotes every word so nothing is read by the shell', () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellLine('node', ['-e', 'a b; rm -rf /', '$(x)'])).toBe(
      `'node' '-e' 'a b; rm -rf /' '$(x)'`,
    );
  });
});

describe('commandIdFor', () => {
  const secret = Buffer.alloc(32, 7);

  it('is the same for the same request and long enough for the library (22 characters)', () => {
    const one = commandIdFor(secret, request(), '/tmp/ot');
    expect(commandIdFor(secret, request(), '/tmp/ot')).toBe(one);
    expect(one.length).toBeGreaterThanOrEqual(22);
    expect(one).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('does not depend on the order of the lists, but on the content', () => {
    const base = commandIdFor(secret, request(), '/tmp/ot');
    expect(
      commandIdFor(
        secret,
        request({ domains: ['api.example.com', 'api.provider.com'] }),
        '/tmp/ot',
      ),
    ).toBe(base);
    expect(commandIdFor(secret, request({ domains: [] }), '/tmp/ot')).not.toBe(base);
    expect(commandIdFor(secret, request({ worktree: '/work/other' }), '/tmp/ot')).not.toBe(base);
    expect(commandIdFor(secret, request({ secretPaths: [] }), '/tmp/ot')).not.toBe(base);
    expect(commandIdFor(Buffer.alloc(32, 8), request(), '/tmp/ot')).not.toBe(base);
  });

  it('tells a read-only worktree from a writable one (P15)', () => {
    const base = commandIdFor(secret, request(), '/tmp/ot');
    const readOnly = commandIdFor(secret, request({ readOnlyWorktree: true }), '/tmp/ot');
    expect(readOnly).not.toBe(base);
    expect(commandIdFor(secret, request({ readOnlyWorktree: false }), '/tmp/ot')).toBe(base);
  });

  it('ignores the command itself: the id is per worktree and policy, not per process', () => {
    const base = commandIdFor(secret, request(), '/tmp/ot');
    expect(
      commandIdFor(
        secret,
        request({ launch: { cmd: 'other', args: [], cwd: '/work/wt', env: {} } }),
        '/tmp/ot',
      ),
    ).toBe(base);
  });
});

describe('the bridge to the loopback servers of the daemon (N115)', () => {
  it('allows the bridged ports as domains by itself, without repeats', () => {
    expect(
      allowedDomains(request({ domains: ['localhost:4321'], loopbackPorts: [4321, 9] })),
    ).toEqual(['api.example.com', 'localhost:4321', 'localhost:9']);
  });

  it('reads the ports without repeats and refuses what is no port or what a relay holds', () => {
    expect(bridgePorts(request())).toEqual([]);
    expect(bridgePorts(request({ loopbackPorts: [4321, 4321, 80] }))).toEqual([4321, 80]);
    for (const bad of [0, -1, 65_536, 1.5, Number.NaN, 3128, 1080]) {
      expect(() => bridgePorts(request({ loopbackPorts: [bad] }))).toThrow(InvalidInput);
    }
  });

  it('starts one listener per port, waits for it, and then replaces the shell by the command', () => {
    const script = bridgeScript([4321, 80], 'cl ient', ["it's", 'a b']);
    expect(script).toContain('_ot_listen 4321');
    expect(script).toContain('_ot_ready 10E1 ||');
    expect(script).toContain('_ot_listen 80');
    expect(script).toContain('_ot_ready 0050 ||');
    expect(script).toContain('proxyport=3128');
    expect(script.endsWith(`exec 'cl ient' 'it'\\''s' 'a b'`)).toBe(true);
    // TCP only: nothing here may need `socket(AF_UNIX)`, which the library's filter blocks.
    expect(script).not.toMatch(/UNIX/);
  });

  it('puts the ports in the id, so the same request gives the same id and another list another', () => {
    const secret = Buffer.alloc(32, 7);
    const base = commandIdFor(secret, request({ loopbackPorts: [4321] }), '/tmp/ot');
    expect(commandIdFor(secret, request({ loopbackPorts: [4321] }), '/tmp/ot')).toBe(base);
    expect(commandIdFor(secret, request({ loopbackPorts: [4322] }), '/tmp/ot')).not.toBe(base);
  });
});
