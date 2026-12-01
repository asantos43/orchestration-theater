// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import {
  FakeClientAdapter,
  FakeClock,
  FakeProcessLauncher,
  FakeSessionTransport,
  InMemorySecretVault,
  InMemoryStore,
} from '@otheater/core/testing';
import {
  PermissionDenied,
  ROLE_POLICY_FIELDS,
  type Enforcement,
  type EventEnvelope,
  type Profile,
  type RolePolicy,
} from '@otheater/core';
import type { ApiStatus, ConfigEditResult } from '@otheater/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ClientFactory } from '../../clients.js';
import { parseConfig, type DaemonConfig } from '../../config.js';
import { startDaemon, type DaemonHandle } from '../../daemon.js';
import { dataPaths } from '../../paths.js';
import { captureLogger, makeTempDataDir } from '../../test-helpers.js';

/**
 * N405 (2026-12-01, issue #532): `security.unenforced` is a hot key. A write of the file with the
 * daemon running changes `GET /v1/status`, announces it with `daemon.notice`, and the next session
 * is no longer refused. The adapter reads the mode the way `compose.ts` hands it over: a function
 * over the live configuration.
 */

const PROFILE: Profile = { client: 'fake', profile: 'p', id: 'fake/p', dir: '/profiles/fake/p' };
const POLICY: RolePolicy = {
  nativeTools: ['read'],
  nativeShell: 'none',
  mcpServers: [],
  mcpTools: {},
  onAsk: 'reject',
  bypass: 'forbidden',
  writeScope: 'worktree',
  network: { allow: [] },
};
/** No layer for the write scope and the network, as on a machine with no sandbox. */
const SHORT = {
  ...Object.fromEntries(ROLE_POLICY_FIELDS.map((field) => [field, ['client']])),
  writeScope: [],
  network: [],
} as unknown as Enforcement;

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let daemon: DaemonHandle;
let token: string;
let adapter: FakeClientAdapter;
let config: DaemonConfig;

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${daemon.api.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function status(): Promise<ApiStatus> {
  return (await (await send('GET', '/v1/status')).json()) as ApiStatus;
}

async function notices(): Promise<readonly EventEnvelope[]> {
  const all = await daemon.store.events.readFrom(0, 10_000);
  return all.filter(
    (event) =>
      event.type === 'daemon.notice' &&
      (event.payload as { kind?: string }).kind === 'protection_reduced',
  );
}

beforeEach(async () => {
  tmp = await makeTempDataDir();
  const clock = new FakeClock();
  config = parseConfig('backup:\n  when: manual\nsandbox:\n  mode: off\n');
  // No process: the sessions open over a fake transport.
  const launcher = new FakeProcessLauncher();
  const clients: ClientFactory = () => {
    adapter = new FakeClientAdapter({
      launcher,
      baseEnv: { PATH: '/bin' },
      adapterVersion: '1.0.0',
      command: { cmd: 'fake-client', args: ['--acp'] },
      enforcement: SHORT,
      unenforced: () => config.security.unenforced,
    });
    return [adapter];
  };
  daemon = await startDaemon({
    dataDir: tmp.dir,
    clients,
    config,
    overrides: {
      clock,
      vault: new InMemorySecretVault(),
      store: new InMemoryStore({ clock }),
      // Windows without the Job Object file has no launcher, and then no client is built.
      launcher,
    },
    logger: captureLogger().logger,
    version: '0.0.0-test',
  });
  token = (await readFile(dataPaths(tmp.dir).apiToken, 'utf8')).trim();
});

afterEach(async () => {
  await daemon.stop();
  await tmp.dispose();
});

it('writing security.unenforced: warn with the daemon running changes the status and lets a new session open (N405)', async () => {
  expect((await status()).security).toEqual({ layer3: false, unenforced: 'refuse' });
  await expect(
    adapter.openSession(PROFILE, POLICY, '/work', new FakeSessionTransport()),
  ).rejects.toBeInstanceOf(PermissionDenied);
  const before = await notices();

  const edited = await send('PUT', '/v1/config', {
    set: [{ path: ['security', 'unenforced'], value: 'warn' }],
  });
  expect(edited.status).toBe(200);
  const result = (await edited.json()) as ConfigEditResult;
  expect(result).toMatchObject({
    appliesOn: 'hot',
    hot: ['security.unenforced'],
    restart: [],
  });

  // The status is the value of now, and the interfaces are told to read it again.
  expect((await status()).security).toEqual({ layer3: false, unenforced: 'warn' });
  const after = await notices();
  expect(after).toHaveLength(before.length + 1);
  expect(after.at(-1)?.payload).toMatchObject({ kind: 'protection_reduced', subject: 'warn' });

  // The next session opens with the protection reduced, and the mode can go back.
  const open = await adapter.openSession(PROFILE, POLICY, '/work', new FakeSessionTransport());
  await open.close();
  await send('PUT', '/v1/config', { set: [{ path: ['security', 'unenforced'], value: 'refuse' }] });
  expect((await status()).security).toEqual({ layer3: false, unenforced: 'refuse' });
  await expect(
    adapter.openSession(PROFILE, POLICY, '/work', new FakeSessionTransport()),
  ).rejects.toBeInstanceOf(PermissionDenied);
});

it('another key of security still waits for the restart (N405)', async () => {
  const edited = await send('PUT', '/v1/config', {
    set: [{ path: ['security', 'catalog_probe'], value: 'refuse' }],
  });
  expect(edited.status).toBe(200);
  expect(await edited.json()).toMatchObject({
    appliesOn: 'restart',
    hot: [],
    restart: ['security.catalog_probe'],
  });
  expect((await status()).security?.unenforced).toBe('refuse');
});
