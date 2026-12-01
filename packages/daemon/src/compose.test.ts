// SPDX-License-Identifier: MPL-2.0
import { access, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AdapterUnavailable,
  InvalidInput,
  isLockableSecretVault,
  Secret,
  type Adapter,
  type Sandbox,
  type SandboxAvailability,
  type Vcs,
} from '@otheater/core';
import {
  FakeClock,
  FakeProcessLauncher,
  InMemorySecretVault,
  InMemoryServiceCredentialSource,
  InMemoryStore,
} from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { LocalCodeHost } from './code-host.js';
import {
  assertRealKeyringAllowed,
  checkAdapterRange,
  chooseLauncher,
  compose,
  composeClock,
  composeCredentialSource,
  sealKeyOf,
  serviceCredentialUnitOf,
  composeVault,
  type ComposeOverrides,
  type LauncherChoiceDeps,
} from './compose.js';
import { parseConfig } from './config.js';
import { buildDaemonRegistries } from './registries.js';
import { makeTempDataDir } from './test-helpers.js';

const adapter = (port: string, range: string): Adapter => ({
  id: 'x',
  implements: { port, range },
});

describe('checkAdapterRange', () => {
  it('accepts a range that covers the port version and reports what it saw', () => {
    expect(checkAdapterRange(adapter('Store', '^0.1.0'), 'Store', '0.1.0')).toEqual({
      port: 'Store',
      id: 'x',
      range: '^0.1.0',
      portVersion: '0.1.0',
    });
  });

  it('rejects an adapter for another port as InvalidInput', () => {
    expect(() => checkAdapterRange(adapter('Clock', '^0.1.0'), 'Store', '0.1.0')).toThrow(
      InvalidInput,
    );
  });

  it('rejects a range that is not semver as InvalidInput', () => {
    expect(() => checkAdapterRange(adapter('Store', 'banana'), 'Store', '0.1.0')).toThrow(
      InvalidInput,
    );
  });

  it('rejects a range that does not cover the version as AdapterUnavailable, naming both', () => {
    const run = (): unknown => checkAdapterRange(adapter('Store', '^0.2.0'), 'Store', '0.1.0');
    expect(run).toThrow(AdapterUnavailable);
    expect(run).toThrow(/Store version 0\.1\.0.*\^0\.2\.0/);
  });
});

describe('the guard against the real keyring under the test runner (item 64)', () => {
  it('refuses the real keyring when VITEST is set and OT_TEST_KEYRING is not 1', () => {
    for (const env of [{ VITEST: 'true' }, { VITEST: '1', OT_TEST_KEYRING: '0' }]) {
      expect(() => {
        assertRealKeyringAllowed(env);
      }).toThrow(InvalidInput);
      expect(() => {
        assertRealKeyringAllowed(env);
      }).toThrow(/real keyring.*test runner/);
      expect(() => {
        assertRealKeyringAllowed(env);
      }).toThrow(/OT_TEST_KEYRING=1/);
    }
  });

  it('lets it through outside the test runner, and in the run that tests the keyring', () => {
    expect(() => {
      assertRealKeyringAllowed({});
    }).not.toThrow();
    expect(() => {
      assertRealKeyringAllowed({ VITEST: '' });
    }).not.toThrow();
    expect(() => {
      assertRealKeyringAllowed({ VITEST: 'true', OT_TEST_KEYRING: '1' });
    }).not.toThrow();
  });

  it('composeVault refuses the default (keyring) here, before any keyring is built', async () => {
    // This suite runs under vitest, without OT_TEST_KEYRING: the default config reaches the guard.
    const config = parseConfig('');
    expect(config.adapters.vault).toBe('keyring');
    await expect(composeVault(config, '/nonexistent-data-dir')).rejects.toThrow(/real keyring/);
    // `auto` asks the keyring too, so it reaches the guard as well.
    await expect(
      composeVault(parseConfig('adapters:\n  vault: auto\n'), '/nonexistent-data-dir'),
    ).rejects.toThrow(/real keyring/);
    // A vault handed in, as the tests do, never reaches it.
    const vault = new InMemorySecretVault();
    expect((await composeVault(config, '/nonexistent-data-dir', { vault })).vault).toBe(vault);
  });
});

/** A keyring backend in memory; `fail` makes every call throw that message, as the native one does. */
/** The backend of the keyring, named through compose.ts: only it may import the adapter (5.18). */
type KeyringBackend = NonNullable<ComposeOverrides['keyringBackend']>;

class FakeKeyring implements KeyringBackend {
  readonly entries = new Map<string, string>();
  calls = 0;
  constructor(private readonly fail?: string) {}
  #call(): void {
    this.calls += 1;
    if (this.fail !== undefined) throw new Error(this.fail);
  }
  get(service: string, account: string): Promise<string | undefined> {
    this.#call();
    return Promise.resolve(this.entries.get(`${service}/${account}`));
  }
  set(service: string, account: string, value: string): Promise<void> {
    this.#call();
    this.entries.set(`${service}/${account}`, value);
    return Promise.resolve();
  }
  delete(service: string, account: string): Promise<boolean> {
    this.#call();
    return Promise.resolve(this.entries.delete(`${service}/${account}`));
  }
  accounts(service: string): Promise<readonly string[]> {
    this.#call();
    return Promise.resolve(
      [...this.entries.keys()]
        .filter((key) => key.startsWith(`${service}/`))
        .map((key) => key.slice(service.length + 1)),
    );
  }
}

describe('the daemon keys of the vault section (P3, P3a)', () => {
  it('unlock and seal_key are not passed to the adapter, which refuses unknown keys', async () => {
    const dir = await makeTempDataDir();
    const config = parseConfig(
      'adapters:\n  vault: encrypted-file\nvault:\n  unlock: prompt\n  seal_key: host\n  keychain_access: any\n',
    );
    const composed = await composeVault(config, dir.dir);
    expect(composed.record.id).toBe('encrypted-file');
    await dir.dispose();
  });
});

describe('adapters.vault: auto (N323)', () => {
  const auto = (vault = ''): ReturnType<typeof parseConfig> =>
    parseConfig(`adapters:\n  vault: auto\n${vault === '' ? '' : `vault:\n${vault}`}`);

  it('uses the keyring when the system has one', async () => {
    const keyring = new FakeKeyring();
    const composed = await composeVault(auto(), '/nonexistent-data-dir', {
      keyringBackend: keyring,
    });
    expect(composed.record.id).toBe('keyring');
    expect(composed.fallback).toBeUndefined();
    await composed.vault.set('a', new Secret('x'));
    expect(keyring.entries.size).toBe(1);
  });

  it('uses a keyring that is only locked: it is there, and the system asks to open it', async () => {
    const composed = await composeVault(auto(), '/nonexistent-data-dir', {
      keyringBackend: new FakeKeyring('Secret Service: object locked'),
    });
    expect(composed.record.id).toBe('keyring');
    expect(composed.fallback).toBeUndefined();
  });

  it('falls back to the encrypted file when there is no keyring, and says why', async () => {
    const tmp = await makeTempDataDir();
    try {
      const composed = await composeVault(auto(), tmp.dir, {
        keyringBackend: new FakeKeyring('No DBus session or Secret Service provider found'),
      });
      expect(composed.record.id).toBe('encrypted-file');
      expect(composed.fallback?.reason).toBeInstanceOf(AdapterUnavailable);
      expect(isLockableSecretVault(composed.vault)).toBe(true);
    } finally {
      await tmp.dispose();
    }
  });

  it('reads the keys of both vaults from the vault section, and refuses any other', async () => {
    const keyring = new FakeKeyring();
    const composed = await composeVault(
      auto('  service: other\n  path: my.enc\n'),
      '/nonexistent-data-dir',
      { keyringBackend: keyring },
    );
    await composed.vault.set('a', new Secret('x'));
    expect([...keyring.entries.keys()]).toEqual(['other/a']);
    await expect(
      composeVault(auto('  servce: other\n'), '/nonexistent-data-dir', {
        keyringBackend: new FakeKeyring(),
      }),
    ).rejects.toThrow(/vault\.servce/);
    // A wrong key of the file is an error even when the keyring is chosen.
    await expect(
      composeVault(auto('  scrypt:\n    N: 3\n'), '/nonexistent-data-dir', {
        keyringBackend: new FakeKeyring(),
      }),
    ).rejects.toThrow(InvalidInput);
  });

  it('vault.unlock is the daemon key, not the adapter one: the adapters never see it (P3, 10b)', async () => {
    const keyring = new FakeKeyring();
    const composed = await composeVault(
      auto('  unlock: prompt\n  service: other\n'),
      '/nonexistent-data-dir',
      { keyringBackend: keyring },
    );
    await composed.vault.set('a', new Secret('x'));
    expect([...keyring.entries.keys()]).toEqual(['other/a']);
  });

  it('the composition logs the fallback and records daemon.notice vault_fallback', async () => {
    const tmp = await makeTempDataDir();
    const clock = new FakeClock(1000);
    const warn = vi.fn();
    const logger = { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const composition = await compose(auto(), {
      dataDir: tmp.dir,
      logger: logger as never,
      overrides: {
        clock,
        store: new InMemoryStore({ clock }),
        keyringBackend: new FakeKeyring('No DBus session or Secret Service provider found'),
        sandbox: 'none',
        telemetry: 'none',
      },
      events: { registry: buildDaemonRegistries().events, unknownType: 'reject' },
    });
    try {
      expect(composition.adapters.find((r) => r.port === 'SecretVault')?.id).toBe('encrypted-file');
      expect(warn).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringMatching(/no system keyring/),
      );
      composition.situations.open();
      await composition.situations.idle();
      const notices = (await composition.store.events.readFrom(0, 1000)).filter(
        (event) => event.type === 'daemon.notice',
      );
      expect(notices.map((event) => event.payload)).toContainEqual({
        kind: 'vault_fallback',
        subject: 'keyring',
        detail: expect.stringMatching(/keyring is not available/) as string,
      });
    } finally {
      await composition.close();
      await tmp.dispose();
    }
  });
});

describe('compose', () => {
  it('builds the real adapters from the defaults, records them and closes once', async () => {
    const tmp = await makeTempDataDir();
    try {
      const config = parseConfig(
        'adapters:\n  vault: encrypted-file\nvault:\n  scrypt: { N: 16384, r: 8, p: 1 }\nlog:\n  destination: file\n',
      );
      const composition = await compose(config, { dataDir: tmp.dir });
      expect(composition.adapters.map(({ port, id }) => `${port}:${id}`)).toEqual([
        'Clock:system',
        'SecretVault:encrypted-file',
        'Store:sqlite',
        'CodeHost:auto',
        'IssueTracker:same_as_code_host',
        'TelemetryStore:sqlite',
      ]);
      await access(join(tmp.dir, 'store.sqlite'));
      await access(join(tmp.dir, 'telemetry.sqlite'));
      await composition.close();
      await composition.close(); // memoized: no second close of the store
    } finally {
      await tmp.dispose();
    }
  });

  it('announces every append of the daemon through the event hub, validated or not (Phase 6, P2)', async () => {
    const tmp = await makeTempDataDir();
    try {
      const clock = new FakeClock(1000);
      const store = new InMemoryStore({ clock });
      const composition = await compose(parseConfig('api:\n  sse:\n    buffer_events: 7\n'), {
        dataDir: tmp.dir,
        events: { registry: buildDaemonRegistries().events, unknownType: 'reject' },
        overrides: { clock, store, vault: new InMemorySecretVault() },
      });
      const controller = new AbortController();
      const live = composition.eventHub.follow({ signal: controller.signal });
      const received: string[] = [];
      const reader = (async () => {
        for await (const event of live) {
          received.push(event.type);
          if (received.length === 2) break;
        }
      })();
      await new Promise<void>((resolve) => setImmediate(resolve));
      const stopped = {
        type: 'daemon.stopped',
        schemaVersion: 1,
        payload: { reason: 'signal', uptimeMs: 1 },
      } as const;
      await composition.store.events.append(stopped);
      // The raw store (what `DaemonHandle.store` exposes) is announced too, with no validation.
      await composition.rawStore.events.append({ ...stopped, type: 'test.raw' });
      await reader;
      expect(received).toEqual(['daemon.stopped', 'test.raw']);
      expect(composition.eventHub.subscriberCount).toBe(0);
      controller.abort();
      await composition.close();
    } finally {
      await tmp.dispose();
    }
  });

  it('uses overrides instead of adapters and records them as override', async () => {
    const tmp = await makeTempDataDir();
    try {
      const clock = new FakeClock(1000);
      const store = new InMemoryStore({ clock });
      const closeSpy = vi.spyOn(store, 'close');
      const composition = await compose(parseConfig(''), {
        dataDir: tmp.dir,
        overrides: { clock, store, vault: new InMemorySecretVault(), telemetry: 'none' },
      });
      expect(composition.clock).toBe(clock);
      // The store the daemon uses is the override behind the event hub: same data, same close.
      await composition.store.events.append({ type: 'test.tick', schemaVersion: 1, payload: {} });
      await expect(store.events.lastId()).resolves.toBe(1);
      expect(composition.adapters.map((record) => record.id)).toEqual([
        'override',
        'override',
        'override',
        'auto',
        'same_as_code_host',
      ]);
      await composition.close();
      await composition.close();
      expect(closeSpy).toHaveBeenCalledTimes(1);
      // An override replaces the adapter completely: no store file was created.
      await expect(access(join(tmp.dir, 'store.sqlite'))).rejects.toThrow();
    } finally {
      await tmp.dispose();
    }
  });

  it('names the full key when an adapter section has an unknown or bad value', async () => {
    const tmp = await makeTempDataDir();
    const vault = new InMemorySecretVault(); // never the real keyring (item 64)
    try {
      await expect(
        compose(parseConfig('store:\n  bogus: 1\n'), { dataDir: tmp.dir, overrides: { vault } }),
      ).rejects.toThrow(/store\.bogus|store\..*bogus/);
      await expect(
        compose(parseConfig('store:\n  driver: nope\n'), {
          dataDir: tmp.dir,
          overrides: { vault },
        }),
      ).rejects.toThrow(/store\.driver/);
    } finally {
      await tmp.dispose();
    }
  });
});

/** A sandbox that answers `availability` and counts what the daemon asks of it. */
function fakeSandbox(availability: SandboxAvailability): Sandbox & {
  asked: number;
  closed: number;
} {
  return {
    id: 'fake-sandbox',
    implements: { port: 'Sandbox', range: '^0.1.0' },
    asked: 0,
    closed: 0,
    capabilities() {
      return availability.ok ? { fields: ['writeScope', 'network'] } : { fields: [] };
    },
    available() {
      this.asked += 1;
      return Promise.resolve(availability);
    },
    wrap: () => Promise.reject(new AdapterUnavailable('not used here')),
    close() {
      this.closed += 1;
      return Promise.resolve();
    },
  };
}

describe('compose: the telemetry base (Phase 8, P1)', () => {
  async function composed(config: string, before?: (dir: string) => Promise<void>) {
    const tmp = await makeTempDataDir();
    await before?.(tmp.dir);
    const clock = new FakeClock(1000);
    const composition = await compose(parseConfig(config), {
      dataDir: tmp.dir,
      overrides: {
        clock,
        store: new InMemoryStore({ clock }),
        vault: new InMemorySecretVault(),
        sandbox: 'none',
      },
      events: { registry: buildDaemonRegistries().events, unknownType: 'reject' },
    });
    return { composition, dir: tmp.dir, dispose: tmp.dispose };
  }

  it('opens <data>/telemetry.sqlite by default and uses telemetry.file when set', async () => {
    const first = await composed('');
    try {
      expect(first.composition.telemetry).toBeDefined();
      await access(join(first.dir, 'telemetry.sqlite'));
      expect(first.composition.adapters.map((r) => r.port)).toContain('TelemetryStore');
    } finally {
      await first.composition.close();
      await first.dispose();
    }
    const second = await composed('telemetry:\n  file: sub/t.db\n');
    try {
      await access(join(second.dir, 'sub', 't.db'));
    } finally {
      await second.composition.close();
      await second.dispose();
    }
  });

  it('does not open a base with telemetry.enabled: off', async () => {
    const { composition, dir, dispose } = await composed('telemetry:\n  enabled: off\n');
    try {
      expect(composition.telemetry).toBeUndefined();
      expect(composition.telemetryBackup).toBeUndefined();
      await expect(access(join(dir, 'telemetry.sqlite'))).rejects.toThrow();
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('builds the projector of the spans of the daemon by default, and not with off or without a base', async () => {
    for (const [yaml, expected] of [
      ['', true],
      ['telemetry:\n  daemon_spans: off\n', false],
      ['telemetry:\n  enabled: off\n', false],
    ] as const) {
      const { composition, dispose } = await composed(yaml);
      try {
        expect(composition.daemonSpans !== undefined).toBe(expected);
      } finally {
        await composition.close();
        await dispose();
      }
    }
  });

  it('builds the writer of the waits by default (it needs no telemetry base), and not with events.wait_threshold: off', async () => {
    for (const [yaml, expected] of [
      ['', true],
      ['telemetry:\n  enabled: off\n', true],
      ['events:\n  wait_threshold: always\n', true],
      ['events:\n  wait_threshold: off\n', false],
    ] as const) {
      const { composition, dispose } = await composed(yaml);
      try {
        expect(composition.waitEvents !== undefined).toBe(expected);
      } finally {
        await composition.close();
        await dispose();
      }
    }
  });

  it('recreates a corrupted file and records telemetry.store_reset without a path', async () => {
    const { composition, dir, dispose } = await composed('', async (data) => {
      await writeFile(join(data, 'telemetry.sqlite'), Buffer.alloc(8192, 0x61));
    });
    try {
      composition.situations.open();
      await composition.situations.idle();
      const events = (await composition.store.events.readFrom(0, 1000)).filter(
        (event) => event.type === 'telemetry.store_reset',
      );
      expect(events).toHaveLength(1);
      expect(events[0]?.payload).toEqual({
        reason: 'corrupt',
        outcome: 'recreated',
        brokenFile: expect.stringMatching(/^telemetry\.sqlite\.broken-\d{8}-\d{6}$/) as string,
        resets: 1,
      });
      expect((await readdir(dir)).some((name) => name.startsWith('telemetry.sqlite.broken-'))).toBe(
        true,
      );
      await expect(composition.telemetry?.health()).resolves.toMatchObject({
        state: 'ok',
        resets: 1,
      });
    } finally {
      await composition.close();
      await dispose();
    }
  });
});

describe('compose: layer 3 (the sandbox)', () => {
  async function composed(config: string, sandbox: Sandbox | 'none') {
    const tmp = await makeTempDataDir();
    const clock = new FakeClock(1000);
    const composition = await compose(parseConfig(config), {
      dataDir: tmp.dir,
      overrides: {
        clock,
        store: new InMemoryStore({ clock }),
        vault: new InMemorySecretVault(),
        sandbox,
      },
    });
    return { composition, dispose: tmp.dispose };
  }

  it('wires an available sandbox: capabilities for guarantee(), and closes it with the daemon', async () => {
    const sandbox = fakeSandbox({ ok: true });
    const { composition, dispose } = await composed('', sandbox);
    try {
      expect(composition.sandbox?.capabilities).toEqual({ fields: ['writeScope', 'network'] });
      await composition.close();
      expect(sandbox.closed).toBe(1);
    } finally {
      await dispose();
    }
  });

  it('runs without layer 3 when the sandbox says it does not work here', async () => {
    const sandbox = fakeSandbox({ ok: false, reason: 'no bubblewrap' });
    const { composition, dispose } = await composed('', sandbox);
    try {
      expect(composition.sandbox).toBeUndefined();
    } finally {
      await composition.close();
      await dispose();
    }
  });

  /**
   * What the daemon wrote as `daemon.notice` after the sink opened (P24, N146), without the
   * `windows_launcher_not_found` of a Windows host where `ot-job-launcher.exe` was not built (the
   * cross job of the CI): that notice is the launcher's, not the sandbox's.
   */
  async function noticesOf(composition: Awaited<ReturnType<typeof composed>>['composition']) {
    composition.situations.open();
    await composition.situations.idle();
    return (await composition.store.events.readFrom(0, 1000))
      .filter((event) => event.type === 'daemon.notice')
      .map((event) => event.payload)
      .filter(
        (payload) => (payload as { subject?: string }).subject !== 'windows_launcher_not_found',
      );
  }

  it('daemon.notice sandbox_unavailable: the missing layer 3 is also an event, with the reason (P24, N146)', async () => {
    const sandbox = fakeSandbox({ ok: false, reason: 'no bubblewrap' });
    const { composition, dispose } = await composed('', sandbox);
    try {
      // N334: with the default `security.unenforced: refuse`, the missing layer 3 also says the
      // sessions that need it do not open.
      expect(await noticesOf(composition)).toEqual([
        { kind: 'sandbox_unavailable', subject: 'fake-sandbox', detail: 'no bubblewrap' },
        {
          kind: 'protection_reduced',
          subject: 'refuse',
          detail: expect.stringContaining('do not open') as string,
        },
      ]);
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it.each(['warn', 'allow'] as const)(
    'daemon.notice protection_reduced: without layer 3 and unenforced: %s the protection is reduced (N334, [proposta])',
    async (mode) => {
      const sandbox = fakeSandbox({ ok: false, reason: 'no bubblewrap' });
      const { composition, dispose } = await composed(
        `security:\n  unenforced: ${mode}\n`,
        sandbox,
      );
      try {
        const notices = await noticesOf(composition);
        expect(notices.map((notice) => (notice as { kind: string }).kind)).toEqual([
          'sandbox_unavailable',
          'protection_reduced',
        ]);
        expect(notices[1]).toMatchObject({ subject: mode });
        expect((notices[1] as { detail: string }).detail).not.toContain('do not open');
      } finally {
        await composition.close();
        await dispose();
      }
    },
  );

  it('does not say the protection is reduced when layer 3 works (N334)', async () => {
    const { composition, dispose } = await composed('', fakeSandbox({ ok: true }));
    try {
      expect(await noticesOf(composition)).toEqual([]);
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('daemon.notice sandbox_nested: a Codex launch with inner_sandbox: nested is an event naming the worktree (P24, N146)', async () => {
    const sandbox = fakeSandbox({ ok: true });
    const { composition, dispose } = await composed(
      'clients:\n  codex:\n    inner_sandbox: nested\n',
      sandbox,
    );
    try {
      // The fake refuses to wrap: the warning comes before the wrap, which is what is under test.
      await composition.sandbox
        ?.launchWrapper()({
          profile: { client: 'codex', profile: 'a', id: 'codex/a', dir: '/data/profiles/codex/a' },
          policy: {
            nativeTools: ['read'],
            nativeShell: 'none',
            mcpServers: [],
            mcpTools: {},
            onAsk: 'reject',
            bypass: 'forbidden',
            writeScope: 'worktree',
            network: { allow: [] },
          },
          cwd: '/data/worktrees/w1',
          via: 'acp',
          spec: { cmd: 'codex-acp', args: [], cwd: '/data/worktrees/w1', env: {} },
        })
        .catch(() => undefined);
      expect(await noticesOf(composition)).toEqual([
        { kind: 'sandbox_nested', subject: 'codex', detail: '/data/worktrees/w1' },
      ]);
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('does not even ask the sandbox when sandbox.mode is off or the override is none', async () => {
    const sandbox = fakeSandbox({ ok: true });
    const off = await composed('sandbox:\n  mode: off\n', sandbox);
    const none = await composed('', 'none');
    try {
      expect(off.composition.sandbox).toBeUndefined();
      expect(none.composition.sandbox).toBeUndefined();
      expect(sandbox.asked).toBe(0);
    } finally {
      await off.composition.close();
      await none.composition.close();
      await off.dispose();
      await none.dispose();
    }
  });
});

describe('composeClock', () => {
  it('returns the override, or the system clock', () => {
    const fake = new FakeClock(7);
    expect(composeClock({ clock: fake })).toBe(fake);
    expect(Math.abs(composeClock().now() - Date.now())).toBeLessThan(5000);
  });
});

describe('chooseLauncher (processes.windows_launcher, Phase 10 P2)', () => {
  const FOUND = 'C:\\ot\\ot-job-launcher.exe';
  const exe = 'C:\\ot\\ot.exe';
  const win = (exists: readonly string[], extra: Partial<LauncherChoiceDeps> = {}) => {
    const built: string[] = [];
    const deps: LauncherChoiceDeps = {
      platform: 'win32',
      execPath: exe,
      checkoutRoots: [],
      exists: (path) => exists.includes(path),
      createWindows: (path) => {
        built.push(path);
        return new FakeProcessLauncher();
      },
      ...extra,
    };
    return { deps, built };
  };
  const settings = (config: string) => parseConfig(config).processes;

  it('has auto as the default and takes job_object, off and an absolute path', () => {
    expect(settings('')).toEqual({ windows_launcher: 'auto', windows_shims: 'resolve' });
    expect(
      settings(
        'processes:\n  windows_launcher: job_object\n  windows_launcher_path: D:\\x\\l.exe\n',
      ),
    ).toEqual({
      windows_launcher: 'job_object',
      windows_launcher_path: 'D:\\x\\l.exe',
      windows_shims: 'resolve',
    });
    expect(settings('processes:\n  windows_launcher: off\n').windows_launcher).toBe('off');
  });

  it('refuses an unknown mode, a relative path and an unknown key at start-up', () => {
    expect(() => parseConfig('processes:\n  windows_launcher: always\n')).toThrow(
      /windows_launcher/,
    );
    expect(() => parseConfig('processes:\n  windows_launcher_path: l.exe\n')).toThrow(
      /windows_launcher_path/,
    );
    expect(() => parseConfig('processes:\n  nope: 1\n')).toThrow(/nope/);
    expect(() => parseConfig('processes:\n  windows_shims: maybe\n')).toThrow(/windows_shims/);
  });

  it('windows_shims (resolve by default, or refuse) reaches the Windows launcher', () => {
    expect(settings('processes:\n  windows_shims: refuse\n').windows_shims).toBe('refuse');
    const modes: string[] = [];
    for (const config of ['', 'processes:\n  windows_shims: refuse\n']) {
      const { deps } = win([FOUND], {
        createWindows: (_path, shims) => {
          modes.push(shims);
          return new FakeProcessLauncher();
        },
      });
      chooseLauncher(settings(config), deps);
    }
    expect(modes).toEqual(['resolve', 'refuse']);
  });

  it('auto: uses the launcher beside the executable', () => {
    const { deps, built } = win([FOUND]);
    const choice = chooseLauncher(settings(''), deps);
    expect(choice.launcher).toBeDefined();
    expect(choice.fallback).toBeUndefined();
    expect(built).toEqual([FOUND]);
  });

  it('auto: without the file, runs without a launcher and says why (fallback)', () => {
    const { deps, built } = win([]);
    const choice = chooseLauncher(settings(''), deps);
    expect(choice.launcher).toBeUndefined();
    expect(choice.fallback).toMatch(/auto and ot-job-launcher\.exe was not found/);
    expect(choice.fallback).toContain(FOUND);
    expect(built).toEqual([]);
  });

  it('job_object: uses the file, and refuses to start without it', () => {
    const present = win([FOUND]);
    expect(
      chooseLauncher(settings('processes:\n  windows_launcher: job_object\n'), present.deps)
        .launcher,
    ).toBeDefined();
    const absent = win([]);
    expect(() =>
      chooseLauncher(settings('processes:\n  windows_launcher: job_object\n'), absent.deps),
    ).toThrow(expect.objectContaining({ code: 'ADAPTER_UNAVAILABLE' }) as Error);
  });

  it('off: no launcher, no search and no fallback notice', () => {
    const exists = vi.fn(() => true);
    const { deps, built } = win([FOUND], { exists });
    const choice = chooseLauncher(settings('processes:\n  windows_launcher: off\n'), deps);
    expect(choice).toEqual({ launcher: undefined });
    expect(exists).not.toHaveBeenCalled();
    expect(built).toEqual([]);
  });

  it('windows_launcher_path replaces the search', () => {
    const { deps, built } = win([FOUND, 'D:\\x\\l.exe']);
    chooseLauncher(settings('processes:\n  windows_launcher_path: D:\\x\\l.exe\n'), deps);
    expect(built).toEqual(['D:\\x\\l.exe']);
  });

  it('Linux and macOS: the process group, whatever the key says (it is not read there)', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      for (const mode of ['auto', 'job_object', 'off']) {
        const choice = chooseLauncher(settings(`processes:\n  windows_launcher: ${mode}\n`), {
          platform,
        });
        expect(choice.launcher?.capabilities().treeKill).toBe('process-group');
        expect(choice.fallback).toBeUndefined();
      }
    }
  });

  describe('compose', () => {
    async function composed(config: string, launcherDeps: LauncherChoiceDeps) {
      const tmp = await makeTempDataDir();
      const clock = new FakeClock(1000);
      const composition = await compose(parseConfig(config), {
        dataDir: tmp.dir,
        overrides: {
          clock,
          store: new InMemoryStore({ clock }),
          vault: new InMemorySecretVault(),
          sandbox: 'none',
          launcherDeps,
        },
      });
      return { composition, dispose: tmp.dispose };
    }
    const noticesOf = async (composition: Awaited<ReturnType<typeof composed>>['composition']) => {
      composition.situations.open();
      await composition.situations.idle();
      return (await composition.store.events.readFrom(0, 1000))
        .filter((event) => event.type === 'daemon.notice')
        .map((event) => event.payload);
    };

    it('auto without the launcher: the fall to none is a log line and a daemon.notice execution_off', async () => {
      const { composition, dispose } = await composed('', win([]).deps);
      try {
        expect(composition.launcher).toBeUndefined();
        expect(await noticesOf(composition)).toEqual([
          expect.objectContaining({
            kind: 'execution_off',
            subject: 'windows_launcher_not_found',
            detail: expect.stringContaining('ot-job-launcher.exe was not found') as string,
          }),
        ]);
      } finally {
        await composition.close();
        await dispose();
      }
    });

    it('auto with the launcher, and off: no notice', async () => {
      for (const [config, deps] of [
        ['', win([FOUND]).deps],
        ['processes:\n  windows_launcher: off\n', win([]).deps],
      ] as const) {
        const { composition, dispose } = await composed(config, deps);
        try {
          expect(await noticesOf(composition)).toEqual([]);
        } finally {
          await composition.close();
          await dispose();
        }
      }
    });

    it('job_object without the launcher: the composition fails', async () => {
      await expect(
        composed('processes:\n  windows_launcher: job_object\n', win([]).deps),
      ).rejects.toMatchObject({ code: 'ADAPTER_UNAVAILABLE' });
    });
  });
});

describe('compose: the code host (Phase 11, P13, N289)', () => {
  const HEAD = 'c'.repeat(40);
  const vcs = {
    resolveRef: () => Promise.resolve(HEAD),
    findCommitByTrailer: () => Promise.resolve(undefined),
  } as unknown as Vcs;
  const TOKEN_KEY = 'code-host/github/token';
  const PR = {
    repo: '/work/repo',
    head: 'play/p1/integration',
    base: 'main',
    title: 'Deliver play p1',
    body: 'body',
  };

  async function composed(
    config: string,
    extra: { launcher?: FakeProcessLauncher; vault?: InMemorySecretVault } = {},
  ) {
    const tmp = await makeTempDataDir();
    const clock = new FakeClock(1000);
    const composition = await compose(parseConfig(config), {
      dataDir: tmp.dir,
      overrides: {
        clock,
        store: new InMemoryStore({ clock }),
        vault: extra.vault ?? new InMemorySecretVault(),
        sandbox: 'none',
        vcs,
        ...(extra.launcher === undefined
          ? { launcherDeps: { platform: 'win32' as const } }
          : { launcher: extra.launcher }),
      },
    });
    return { composition, dispose: tmp.dispose };
  }
  const NO_LAUNCHER = 'processes:\n  windows_launcher: off\n';
  const noticesOf = async (composition: Awaited<ReturnType<typeof composed>>['composition']) => {
    composition.situations.open();
    await composition.situations.idle();
    return (await composition.store.events.readFrom(0, 1000))
      .filter((event) => event.type === 'daemon.notice')
      .map((event) => event.payload);
  };

  it('defaults to auto, and an override replaces it', async () => {
    const { composition, dispose } = await composed(NO_LAUNCHER);
    try {
      expect(composition.codeHost?.id).toBe('auto');
      expect(composition.adapters).toContainEqual(
        expect.objectContaining({ port: 'CodeHost', id: 'auto' }),
      );
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('none: the delivery gets a local record, a warning and an event', async () => {
    const { composition, dispose } = await composed(`adapters:\n  code_host: none\n${NO_LAUNCHER}`);
    try {
      const host = composition.codeHost;
      expect(host).toBeInstanceOf(LocalCodeHost);
      expect(await host?.pushRef({ repo: PR.repo, branch: PR.head })).toBe(HEAD);
      const pull = await host?.openPullRequest(PR);
      expect(pull?.number).toBe(1);
      expect(await noticesOf(composition)).toContainEqual({
        kind: 'delivery_without_pr',
        subject: PR.head,
        detail: expect.stringContaining('adapters.code_host is none') as string,
      });
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('fake: a host in memory, with no event', async () => {
    const { composition, dispose } = await composed(`adapters:\n  code_host: fake\n${NO_LAUNCHER}`);
    try {
      const host = composition.codeHost as LocalCodeHost;
      expect(host.id).toBe('fake');
      await host.pushRef({ repo: PR.repo, branch: PR.head });
      await host.openPullRequest(PR);
      expect(host.pullRequests().map((pull) => pull.headBranch)).toEqual([PR.head]);
      expect(await noticesOf(composition)).toEqual([]);
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('github: mounts the real adapter, which runs gh through the launcher with the token of the vault', async () => {
    const launcher = new FakeProcessLauncher();
    const vault = new InMemorySecretVault();
    await vault.set(TOKEN_KEY, new Secret('test-token-not-real'));
    const { composition, dispose } = await composed(
      'adapters:\n  code_host: github\ncode_host:\n  ghBinary: /opt/fake/gh\n',
      { launcher, vault },
    );
    try {
      expect(composition.codeHost?.id).toBe('github');
      expect(composition.adapters).toContainEqual(
        expect.objectContaining({ port: 'CodeHost', id: 'github' }),
      );
      const found = composition.codeHost?.findPullRequest({ repo: PR.repo, head: PR.head });
      const failed = found?.catch((error: unknown) => error);
      await vi.waitFor(() => {
        expect(launcher.launched).toHaveLength(1);
      });
      const process = launcher.launched[0];
      expect(process?.options.cmd).toBe('/opt/fake/gh');
      expect(process?.options.args.slice(0, 2)).toEqual(['pr', 'list']);
      expect(process?.options.cwd).toBe(PR.repo);
      expect(process?.options.env.GH_TOKEN).toBe('test-token-not-real');
      process?.exit(1);
      expect(await failed).toBeInstanceOf(Error);
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('github without a launcher: a warning and an event, and the deliveries end as with none', async () => {
    const { composition, dispose } = await composed(
      `adapters:\n  code_host: github\n${NO_LAUNCHER}`,
    );
    try {
      expect(composition.codeHost).toBeInstanceOf(LocalCodeHost);
      expect(await noticesOf(composition)).toContainEqual(
        expect.objectContaining({ kind: 'code_host_unavailable', subject: 'github' }),
      );
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('auto: a repository whose remote is not on GitHub is delivered without a pull request, with the reason', async () => {
    const launcher = new FakeProcessLauncher();
    const { composition, dispose } = await composed('', { launcher });
    try {
      const opened = composition.codeHost?.openPullRequest(PR).catch((error: unknown) => error);
      // The probe asks git for the remote of the repository.
      await vi.waitFor(() => {
        expect(launcher.launched).toHaveLength(1);
      });
      expect(launcher.launched[0]?.options.args).toEqual(['remote', 'get-url', 'origin']);
      launcher.launched[0]?.exit(2);
      expect(await opened).toMatchObject({ number: 1 });
      expect(await noticesOf(composition)).toContainEqual(
        expect.objectContaining({
          kind: 'delivery_without_pr',
          detail: expect.stringContaining('no remote "origin"') as string,
        }),
      );
    } finally {
      await composition.close();
      await dispose();
    }
  });

  it('rejects a code_host section the adapter does not know, naming the key', async () => {
    await expect(
      composed('adapters:\n  code_host: github\ncode_host:\n  bogus: 1\n', {
        launcher: new FakeProcessLauncher(),
      }),
    ).rejects.toThrow(/code_host/);
  });

  describe('the reads of the triggers (Phase 11b, P10a)', () => {
    it('none, fake and an overridden code host: no reader, and the overrides replace each port', async () => {
      for (const mode of ['none', 'fake']) {
        const { composition, dispose } = await composed(
          `adapters:\n  code_host: ${mode}\n${NO_LAUNCHER}`,
        );
        try {
          expect(composition.triggerPorts).toEqual({
            pullRequests: undefined,
            collaborators: undefined,
          });
        } finally {
          await composition.close();
          await dispose();
        }
      }
      const pullRequests = { listOpen: () => Promise.resolve([]) };
      const collaborators = { isCollaborator: () => Promise.resolve(true) };
      const tmp = await makeTempDataDir();
      const clock = new FakeClock(1000);
      const composition = await compose(
        parseConfig(`adapters:\n  code_host: none\n${NO_LAUNCHER}`),
        {
          dataDir: tmp.dir,
          overrides: {
            clock,
            store: new InMemoryStore({ clock }),
            vault: new InMemorySecretVault(),
            sandbox: 'none',
            vcs,
            pullRequests,
            collaborators,
          },
        },
      );
      try {
        expect(composition.triggerPorts.pullRequests).toBe(pullRequests);
        expect(composition.triggerPorts.collaborators).toBe(collaborators);
      } finally {
        await composition.close();
        await tmp.dispose();
      }
    });

    it('github: the reader reads the pull requests and the collaborators through gh, with the token', async () => {
      const launcher = new FakeProcessLauncher();
      const vault = new InMemorySecretVault();
      await vault.set(TOKEN_KEY, new Secret('test-token-not-real'));
      const { composition, dispose } = await composed(
        'adapters:\n  code_host: github\ncode_host:\n  ghBinary: /opt/fake/gh\n',
        { launcher, vault },
      );
      try {
        const { pullRequests, collaborators } = composition.triggerPorts;
        expect(pullRequests).toBeDefined();
        expect(collaborators).toBeDefined();
        const listed = pullRequests
          ?.listOpen({ repo: PR.repo, since: 0, limit: 5 })
          .catch((error: unknown) => error);
        await vi.waitFor(() => {
          expect(launcher.launched).toHaveLength(1);
        });
        const first = launcher.launched[0];
        expect(first?.options.cmd).toBe('/opt/fake/gh');
        expect(first?.options.args[0]).toBe('api');
        expect(first?.options.args).toContain('repos/{owner}/{repo}/pulls');
        expect(first?.options.env.GH_TOKEN).toBe('test-token-not-real');
        first?.exit(1);
        expect(await listed).toBeInstanceOf(Error);
        const checked = collaborators
          ?.isCollaborator({ repo: PR.repo, login: 'dev-2' })
          .catch((error: unknown) => error);
        await vi.waitFor(() => {
          expect(launcher.launched).toHaveLength(2);
        });
        expect(launcher.launched[1]?.options.args).toContain(
          'repos/{owner}/{repo}/collaborators/dev-2/permission',
        );
        launcher.launched[1]?.exit(1);
        expect(await checked).toBeInstanceOf(Error);
      } finally {
        await composition.close();
        await dispose();
      }
    });

    it('auto: a repository whose remote is not on GitHub is AdapterUnavailable, with the reason', async () => {
      const launcher = new FakeProcessLauncher();
      const { composition, dispose } = await composed('', { launcher });
      try {
        const { pullRequests, collaborators } = composition.triggerPorts;
        expect(pullRequests).toBeDefined();
        const listed = pullRequests
          ?.listOpen({ repo: PR.repo, since: 0, limit: 5 })
          .catch((error: unknown) => error);
        await vi.waitFor(() => {
          expect(launcher.launched).toHaveLength(1);
        });
        expect(launcher.launched[0]?.options.args).toEqual(['remote', 'get-url', 'origin']);
        launcher.launched[0]?.exit(2);
        const error = await listed;
        expect(error).toBeInstanceOf(AdapterUnavailable);
        expect(String(error)).toContain('is not GitHub');
        // The answer for the repository is kept: the collaborator check does not ask git again.
        await expect(
          collaborators?.isCollaborator({ repo: PR.repo, login: 'dev-2' }),
        ).rejects.toBeInstanceOf(AdapterUnavailable);
        expect(launcher.launched).toHaveLength(1);
      } finally {
        await composition.close();
        await dispose();
      }
    });
  });

  describe('the issue tracker (Phase 11b, P7)', () => {
    const ISSUE = { repo: PR.repo, number: 7 };
    const codeOf = async (promise: Promise<unknown> | undefined): Promise<unknown> =>
      ((await promise?.catch((error: unknown) => error)) as { code?: string } | undefined)?.code;

    it('same_as_code_host follows auto by default, and the GitHub adapters are built once', async () => {
      const launcher = new FakeProcessLauncher();
      const { composition, dispose } = await composed('', { launcher });
      try {
        expect(composition.issueTracker?.id).toBe('same_as_code_host');
        expect(composition.adapters).toContainEqual(
          expect.objectContaining({ port: 'IssueTracker', id: 'same_as_code_host' }),
        );
        // The remote is not on GitHub: there is no tracker for the repository, with the reason.
        const fetched = composition.issueTracker
          ?.fetchIssue(ISSUE)
          .catch((error: unknown) => error);
        await vi.waitFor(() => {
          expect(launcher.launched).toHaveLength(1);
        });
        expect(launcher.launched[0]?.options.args).toEqual(['remote', 'get-url', 'origin']);
        launcher.launched[0]?.exit(2);
        const error = await fetched;
        expect(error).toBeInstanceOf(AdapterUnavailable);
        expect(String(error)).toContain('the code host of the repository is not GitHub');
      } finally {
        await composition.close();
        await dispose();
      }
    });

    it('same_as_code_host with a code host none or fake: no tracker, with the reason', async () => {
      for (const mode of ['none', 'fake']) {
        const { composition, dispose } = await composed(
          `adapters:\n  code_host: ${mode}\n${NO_LAUNCHER}`,
        );
        try {
          expect(composition.issueTracker?.id).toBe('none');
          const error = await composition.issueTracker
            ?.listIssues({ repo: PR.repo })
            .catch((caught: unknown) => caught);
          expect(error).toBeInstanceOf(AdapterUnavailable);
          expect(String(error)).toContain(`adapters.code_host is ${mode}`);
        } finally {
          await composition.close();
          await dispose();
        }
      }
    });

    it('same_as_code_host with a code host github: the GitHub tracker, with the token of the vault', async () => {
      const launcher = new FakeProcessLauncher();
      const vault = new InMemorySecretVault();
      await vault.set(TOKEN_KEY, new Secret('test-token-not-real'));
      const { composition, dispose } = await composed(
        'adapters:\n  code_host: github\ncode_host:\n  ghBinary: /opt/fake/gh\n',
        { launcher, vault },
      );
      try {
        expect(composition.issueTracker?.id).toBe('github');
        const fetched = composition.issueTracker
          ?.fetchIssue(ISSUE)
          .catch((error: unknown) => error);
        await vi.waitFor(() => {
          expect(launcher.launched).toHaveLength(1);
        });
        const process = launcher.launched[0];
        expect(process?.options.cmd).toBe('/opt/fake/gh');
        expect(process?.options.args.slice(0, 4)).toEqual([
          'api',
          '--method',
          'GET',
          'repos/{owner}/{repo}/issues/7',
        ]);
        expect(process?.options.env.GH_TOKEN).toBe('test-token-not-real');
        process?.exit(1);
        expect(await fetched).toBeInstanceOf(Error);
      } finally {
        await composition.close();
        await dispose();
      }
    });

    it('none: every call is AdapterUnavailable', async () => {
      const { composition, dispose } = await composed(
        `adapters:\n  issue_tracker: none\n${NO_LAUNCHER}`,
      );
      try {
        expect(composition.issueTracker?.id).toBe('none');
        expect(await codeOf(composition.issueTracker?.fetchIssue(ISSUE))).toBe(
          'ADAPTER_UNAVAILABLE',
        );
      } finally {
        await composition.close();
        await dispose();
      }
    });

    it('github without a launcher: no tracker, a warning and the event issue_tracker_unavailable', async () => {
      const { composition, dispose } = await composed(
        `adapters:\n  issue_tracker: github\n${NO_LAUNCHER}`,
      );
      try {
        expect(composition.issueTracker?.id).toBe('none');
        expect(await noticesOf(composition)).toContainEqual(
          expect.objectContaining({ kind: 'issue_tracker_unavailable', subject: 'github' }),
        );
        expect(await codeOf(composition.issueTracker?.fetchIssue(ISSUE))).toBe(
          'ADAPTER_UNAVAILABLE',
        );
      } finally {
        await composition.close();
        await dispose();
      }
    });
  });
});

describe('composeCredentialSource (Phase 10b, P3) [proposta]', () => {
  it('has no source without settings: the daemon goes to the prompt', () => {
    expect(composeCredentialSource()).toBeUndefined();
    expect(composeCredentialSource({})).toBeUndefined();
  });

  it('hands back the source of the overrides (the tests), before any adapter', () => {
    const source = new InMemoryServiceCredentialSource();
    expect(composeCredentialSource({ credentialSource: source })).toBe(source);
    expect(
      composeCredentialSource(
        { credentialSource: source },
        { config: parseConfig(''), dataDir: '/data', platform: 'linux', env: {} },
      ),
    ).toBe(source);
  });

  it('gives the systemd-creds adapter on Linux (P3a), the DPAPI one on Windows (P3b), and none where no adapter exists yet', () => {
    const settings = { config: parseConfig(''), dataDir: '/data', env: {} };
    expect(composeCredentialSource({}, { ...settings, platform: 'linux' })?.mechanism).toBe(
      'systemd-creds',
    );
    expect(composeCredentialSource({}, { ...settings, platform: 'win32' })?.mechanism).toBe(
      'dpapi',
    );
  });

  it('gives the System Keychain adapter on macOS (P3c), with vault.keychain_access', async () => {
    const calls: string[][] = [];
    const run = (command: string, args: readonly string[]) => {
      calls.push([command, ...args]);
      return Promise.resolve({
        code: 44,
        stdout: '',
        stderr: 'The specified item could not be found in the keychain.',
      });
    };
    const settings = {
      config: parseConfig(''),
      dataDir: '/data',
      env: {},
      run,
      platform: 'darwin',
    } as const;
    const source = composeCredentialSource({}, settings);
    expect(source?.mechanism).toBe('system-keychain');
    expect(await source?.read()).toBeNull();
    expect(calls[0]?.slice(0, 2)).toEqual(['/usr/bin/security', 'find-generic-password']);
  });

  it('refuses the real Keychain adapter under the test runner, unless the real test asks', () => {
    const settings = { config: parseConfig(''), dataDir: '/data', platform: 'darwin' } as const;
    expect(composeCredentialSource({}, { ...settings, env: { VITEST: 'true' } })).toBeUndefined();
    expect(
      composeCredentialSource(
        {},
        { ...settings, env: { VITEST: 'true', OT_TEST_REAL_SYSTEM_KEYCHAIN: '1' } },
      )?.mechanism,
    ).toBe('system-keychain');
  });

  it('refuses the real adapter under the test runner, unless the real test asks for it', () => {
    const settings = { config: parseConfig(''), dataDir: '/data', platform: 'linux' } as const;
    expect(composeCredentialSource({}, { ...settings, env: { VITEST: 'true' } })).toBeUndefined();
    expect(
      composeCredentialSource(
        {},
        { ...settings, env: { VITEST: 'true', OT_TEST_REAL_SYSTEMD_CREDS: '1' } },
      )?.mechanism,
    ).toBe('systemd-creds');
    // Each platform has its own flag: the one of Linux does not open the DPAPI, and the other way round.
    const windows = { ...settings, platform: 'win32' } as const;
    expect(composeCredentialSource({}, { ...windows, env: { VITEST: 'true' } })).toBeUndefined();
    expect(
      composeCredentialSource(
        {},
        { ...windows, env: { VITEST: 'true', OT_TEST_REAL_SYSTEMD_CREDS: '1' } },
      ),
    ).toBeUndefined();
    expect(
      composeCredentialSource({}, { ...windows, env: { VITEST: 'true', OT_TEST_REAL_DPAPI: '1' } })
        ?.mechanism,
    ).toBe('dpapi');
  });
});

describe('sealKeyOf and serviceCredentialUnitOf (Phase 10b, P3a) [proposta]', () => {
  const system = 'service:\n  autostart: boot\n  linux_scope: system\n';

  it('follows the service with auto: the host key for the unit of the system, else the user key', () => {
    expect(sealKeyOf(parseConfig(''))).toBe('user');
    expect(sealKeyOf(parseConfig('service:\n  autostart: boot\n'))).toBe('user');
    expect(sealKeyOf(parseConfig(system))).toBe('host');
    // linux_scope alone changes nothing outside the boot mode.
    expect(sealKeyOf(parseConfig('service:\n  linux_scope: system\n'))).toBe('user');
  });

  it('is forced by vault.seal_key', () => {
    expect(sealKeyOf(parseConfig(`${system}vault:\n  seal_key: user\n`))).toBe('user');
    expect(sealKeyOf(parseConfig('vault:\n  seal_key: host\n'))).toBe('host');
  });

  it('names the credential of the unit only for the host key, on Linux, with a vault that has a password', () => {
    const file = `adapters:\n  vault: encrypted-file\n${system}`;
    expect(serviceCredentialUnitOf(parseConfig(file), '/data', 'linux')).toEqual({
      name: 'otheater-vault-password',
      path: '/data/vault-password.cred',
    });
    expect(serviceCredentialUnitOf(parseConfig(file), '/data', 'darwin')).toBeUndefined();
    expect(serviceCredentialUnitOf(parseConfig(system), '/data', 'linux')).toBeUndefined();
    expect(
      serviceCredentialUnitOf(parseConfig(`${file}vault:\n  unlock: prompt\n`), '/data', 'linux'),
    ).toBeUndefined();
    expect(
      serviceCredentialUnitOf(
        parseConfig('adapters:\n  vault: encrypted-file\n'),
        '/data',
        'linux',
      ),
    ).toBeUndefined();
  });
});
