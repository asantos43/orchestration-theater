// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSilentLogger } from '../logger.js';
import { RecordingSituations } from '../test-helpers.js';
import { appendScmPending, drainScmPending, scmPendingPath } from './scm-pending.js';

/** The hand-off of the situations of the real Windows service (Phase 12, P23c). Temp folder, no real service. */

let dataDir: string;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'otheater-scm-pending-'));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

const read = (path: string): Promise<string | undefined> =>
  readFile(path, 'utf8').catch(() => undefined);

describe('scm-pending.jsonl', () => {
  it('does nothing when there is no file', async () => {
    const sink = new RecordingSituations();
    expect(await drainScmPending(dataDir, createSilentLogger(), sink)).toBe(0);
    expect(sink.recorded).toHaveLength(0);
  });

  it('hands over what ot service appended, as events and notices, and removes the file', async () => {
    expect(
      await appendScmPending(dataDir, {
        kind: 'installed',
        payload: { restart: 'on_failure', start: 'delayed' },
      }),
    ).toBe(true);
    await appendScmPending(dataDir, {
      kind: 'fallback',
      payload: { reason: 'no_host', to: 'task' },
    });
    await appendScmPending(dataDir, {
      kind: 'warning',
      payload: { what: 'logon_right', win32: 5 },
    });
    await appendScmPending(dataDir, { kind: 'password_changed', payload: {} });
    await appendScmPending(dataDir, {
      kind: 'failed',
      payload: { action: 'start', reason: 'logon_failed', win32: 1069 },
    });
    await appendScmPending(dataDir, { kind: 'uninstalled', payload: { wasInstalled: true } });

    const sink = new RecordingSituations();
    expect(await drainScmPending(dataDir, createSilentLogger(), sink)).toBe(6);
    expect(sink.recorded.map((item) => item.type)).toEqual([
      'service.scm_installed',
      'service.scm_fallback',
      'daemon.notice',
      'service.scm_warning',
      'daemon.notice',
      'service.scm_password_changed',
      'daemon.notice',
      'service.scm_failed',
      'daemon.notice',
      'service.scm_uninstalled',
    ]);
    expect(sink.of('daemon.notice').map((notice) => (notice as { kind: string }).kind)).toEqual([
      'scm_fallback',
      'scm_warning',
      'scm_password_changed',
      'scm_failed',
    ]);
    expect(await read(scmPendingPath(dataDir))).toBeUndefined();
    // A second drain finds nothing.
    expect(await drainScmPending(dataDir, createSilentLogger(), sink)).toBe(0);
  });

  it('hands over what the host wrote (daemon_exited, stop_forced, ...) as one event and one notice', async () => {
    await mkdir(join(dataDir, 'service'), { recursive: true });
    await writeFile(
      scmPendingPath(dataDir),
      [
        '{"kind":"daemon_exited","atMs":1000,"detail":"exit code 1"}',
        '{"kind":"stop_forced","atMs":2000}',
        '{"kind":"stop_request_failed","atMs":3000,"detail":"HTTP 500"}',
        '{"kind":"spawn_failed","atMs":4000,"detail":"not found"}',
      ].join('\n') + '\n',
      'utf8',
    );
    const sink = new RecordingSituations();
    expect(await drainScmPending(dataDir, createSilentLogger(), sink)).toBe(4);
    expect(sink.of('service.scm_host_event')).toHaveLength(4);
    expect(sink.of('daemon.notice').map((notice) => (notice as { kind: string }).kind)).toEqual([
      'scm_daemon_exited',
      'scm_stop_forced',
      'scm_stop_request_failed',
      'scm_spawn_failed',
    ]);
  });

  it('drops what is not a valid line and carries on', async () => {
    await mkdir(join(dataDir, 'service'), { recursive: true });
    await writeFile(
      scmPendingPath(dataDir),
      [
        'not json',
        '[1,2]',
        '{"kind":"unknown_kind","atMs":1}',
        '{"kind":"installed","atMs":1,"payload":{"restart":"sometimes","start":"delayed"}}',
        '{"kind":"stop_forced","atMs":"later"}',
        '',
        '{"kind":"password_changed","atMs":1}',
      ].join('\n'),
      'utf8',
    );
    const sink = new RecordingSituations();
    expect(await drainScmPending(dataDir, createSilentLogger(), sink)).toBe(1);
    expect(sink.of('service.scm_password_changed')).toHaveLength(1);
  });

  it('an append that cannot be written is only false, never a throw', async () => {
    // The data "folder" is a file: the folder of the pending file cannot be made.
    const blocker = join(dataDir, 'blocker');
    await writeFile(blocker, 'x', 'utf8');
    expect(await appendScmPending(blocker, { kind: 'password_changed', payload: {} })).toBe(false);
  });
});
