// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../client.js';
import type { Clock } from '../connection.js';
import { answerPermissionCard } from '../models/permissions/model.js';
import { waitFor } from '../test-clock.test-support.js';
import { applyEvent } from './core.js';
import {
  DAEMON_ID,
  FakeDaemon,
  pendingPermission,
  permissionRequested,
  permissionSettled,
  scenario,
  scenarioArchived,
} from './fixtures.test-support.js';
import {
  dropPermission,
  initialPermissions,
  reducePermissions,
  selectPendingPermissions,
  selectScenarioPermissions,
  settlePermissions,
} from './permissions.js';
import { DaemonStores } from './sync.js';

const HEAD_TIMEOUT = 123_456;
const hubs: DaemonStores[] = [];

afterEach(() => {
  for (const hub of hubs.splice(0)) hub.close();
});

const clock: Clock = {
  async sleep(ms, signal) {
    if (ms === HEAD_TIMEOUT) {
      await new Promise<void>((resolve) => {
        if (signal?.aborted === true) resolve();
        else {
          signal?.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true },
          );
        }
      });
      return;
    }
    if (signal?.aborted === true) return;
    await Promise.resolve();
  },
};

function hubOf(daemon: FakeDaemon): DaemonStores {
  const client = new ApiClient({
    url: 'http://127.0.0.1:1',
    token: 'test-token',
    daemonId: DAEMON_ID,
    fetch: daemon.fetch,
    timeoutMs: 0,
  });
  const hub = new DaemonStores(client, {
    clock,
    headTimeoutMs: HEAD_TIMEOUT,
    stream: { random: () => 0.5 },
  });
  hubs.push(hub);
  return hub;
}

const A = pendingPermission('R1', 'S1');
const B = pendingPermission('R2', 'S1', { sessionId: 'S2', demandId: 'D2', deadlineAt: null });

describe('the reducer of the permission questions', () => {
  it('adds a question from `permission.requested`, without the title, and marks the scenario to be read', () => {
    const state = applyEvent(initialPermissions(), permissionRequested(1, A), reducePermissions);
    const [item] = selectScenarioPermissions(state, 'S1');
    expect(item).toMatchObject({
      id: 'R1',
      scenarioId: 'S1',
      source: 'attempt',
      title: '',
      tool: 'edit',
      kind: 'edit',
      paths: ['.env.test'],
      demandId: 'D1',
      deadlineAt: A.deadlineAt,
    });
    expect(state.stale).toEqual({ S1: 1 });
    expect(state.lastEventId).toBe(1);
  });

  it('keeps the questions oldest first, skips an old event and ignores a repeated one', () => {
    let state = initialPermissions();
    state = applyEvent(state, permissionRequested(5, B), reducePermissions);
    state = applyEvent(state, permissionRequested(2, A), reducePermissions);
    // The event 2 is below the last one taken (5): it is the stream replaying, nothing changes.
    expect(selectScenarioPermissions(state, 'S1').map((item) => item.id)).toEqual(['R2']);
    state = applyEvent(state, permissionRequested(6, A), reducePermissions);
    state = applyEvent(state, permissionRequested(7, A), reducePermissions);
    expect(selectPendingPermissions(state).map((item) => item.id)).toEqual(['R2', 'R1']);
  });

  it.each(['granted', 'denied', 'expired'] as const)(
    'takes the question away on `permission.%s`, whoever answered',
    (verdict) => {
      let state = applyEvent(initialPermissions(), permissionRequested(1, A), reducePermissions);
      state = applyEvent(state, permissionRequested(2, B), reducePermissions);
      state = applyEvent(state, permissionSettled(3, verdict, A), reducePermissions);
      expect(selectScenarioPermissions(state, 'S1').map((item) => item.id)).toEqual(['R2']);
    },
  );

  it('does not wake anyone for a question it never had', () => {
    const state = initialPermissions();
    const next = applyEvent(state, permissionSettled(3, 'granted', A), reducePermissions);
    expect(next).toBe(state);
  });

  it('marks the scenario again when a read is in flight, so the read cannot bring the question back', () => {
    let state = applyEvent(initialPermissions(), permissionRequested(1, A), reducePermissions);
    const revision = state.stale.S1 ?? 0;
    state = applyEvent(state, permissionSettled(2, 'denied', A), reducePermissions);
    expect(state.stale.S1).toBe(revision + 1);
    // The read that started at `revision` carried the question: it does not clear the key.
    state = settlePermissions(state, 'S1', revision, { enabled: true, permissions: [A] });
    expect(state.stale.S1).toBe(revision + 1);
  });

  it('forgets a scenario that is archived and a question the Producer answered here', () => {
    let state = applyEvent(initialPermissions(), permissionRequested(1, A), reducePermissions);
    state = dropPermission(state, 'R1');
    expect(selectScenarioPermissions(state, 'S1')).toEqual([]);
    state = applyEvent(state, permissionRequested(2, B), reducePermissions);
    state = applyEvent(state, scenarioArchived(3, 'S1'), reducePermissions);
    expect(state.byScenario).toEqual({});
  });

  it('lets the read have the last word: the list, the title and `enabled`', () => {
    let state = applyEvent(initialPermissions(), permissionRequested(1, A), reducePermissions);
    state = settlePermissions(state, 'S1', state.stale.S1 ?? 0, {
      enabled: true,
      permissions: [A],
    });
    expect(selectScenarioPermissions(state, 'S1')[0]?.title).toBe('Edit .env.test');
    expect(state.enabled.S1).toBe(true);
    expect(state.stale).toEqual({});
    state = settlePermissions(state, 'S1', 0, { enabled: false, permissions: [] });
    expect(selectScenarioPermissions(state, 'S1')).toEqual([]);
    expect(state.enabled.S1).toBe(false);
  });

  it('ignores an event without a scenario', () => {
    const state = initialPermissions();
    const full = permissionRequested(1, A);
    const bare: Partial<typeof full> = { ...full };
    delete bare.scenarioId;
    expect(applyEvent(state, bare as typeof full, reducePermissions)).toBe(state);
  });
});

describe('DaemonStores.permissions', () => {
  function daemonWith(...items: (typeof A)[]): FakeDaemon {
    const daemon = new FakeDaemon();
    daemon.head = 1;
    daemon.scenarios = [scenario('S1')];
    daemon.permissions.set('S1', items);
    return daemon;
  }

  it('reads the questions of a scenario and says whether the daemon asks', async () => {
    const daemon = daemonWith(A);
    const hub = hubOf(daemon);
    await hub.start();
    await hub.loadPermissions('S1');
    expect(selectScenarioPermissions(hub.permissions.getState(), 'S1')).toEqual([A]);
    expect(hub.permissions.getState().enabled.S1).toBe(true);
  });

  it('shows a new question at once and fills the title from the read', async () => {
    const daemon = daemonWith();
    const hub = hubOf(daemon);
    await hub.start();
    await hub.loadPermissions('S1');
    await waitFor(() => daemon.streamCount === 1, 'the stream');
    daemon.permissions.set('S1', [A]);
    daemon.push(permissionRequested(2, A));
    await waitFor(
      () => selectScenarioPermissions(hub.permissions.getState(), 'S1').length === 1,
      'the question',
    );
    await hub.whenIdle();
    expect(selectScenarioPermissions(hub.permissions.getState(), 'S1')[0]?.title).toBe(
      'Edit .env.test',
    );
  });

  it('takes the card away when another client answers or the deadline passes', async () => {
    const daemon = daemonWith(A, B);
    const hub = hubOf(daemon);
    await hub.start();
    await hub.loadPermissions('S1');
    await waitFor(() => daemon.streamCount === 1, 'the stream');
    daemon.permissions.set('S1', [B]);
    daemon.push(permissionSettled(2, 'granted', A));
    await waitFor(
      () => selectScenarioPermissions(hub.permissions.getState(), 'S1').length === 1,
      'the first card gone',
    );
    daemon.permissions.set('S1', []);
    daemon.push(permissionSettled(3, 'expired', B));
    await waitFor(
      () => selectScenarioPermissions(hub.permissions.getState(), 'S1').length === 0,
      'the second card gone',
    );
  });

  it('answers: sends the answer of the API and drops the card', async () => {
    const daemon = daemonWith(A, B);
    const hub = hubOf(daemon);
    await hub.start();
    await hub.loadPermissions('S1');
    expect(await answerPermissionCard(hub, 'R1', 'approve')).toEqual({
      kind: 'answered',
      verdict: 'granted',
      waitedMs: 1000,
    });
    expect(await answerPermissionCard(hub, 'R2', 'deny')).toMatchObject({
      kind: 'answered',
      verdict: 'denied',
    });
    expect(daemon.permissionAnswers).toEqual([
      { requestId: 'R1', answer: 'allow' },
      { requestId: 'R2', answer: 'reject' },
    ]);
    expect(selectScenarioPermissions(hub.permissions.getState(), 'S1')).toEqual([]);
  });

  it('treats a question that is gone as gone, not as a failure', async () => {
    const daemon = daemonWith(A);
    const hub = hubOf(daemon);
    await hub.start();
    await hub.loadPermissions('S1');
    daemon.permissions.set('S1', []);
    expect(await answerPermissionCard(hub, 'R1', 'approve')).toEqual({ kind: 'gone' });
    expect(selectScenarioPermissions(hub.permissions.getState(), 'S1')).toEqual([]);
  });

  it('keeps the card when the answer fails for another reason', async () => {
    const daemon = daemonWith(A);
    const hub = hubOf(daemon);
    await hub.start();
    await hub.loadPermissions('S1');
    daemon.intercept = (request) =>
      request.method === 'POST' ? new Response('boom', { status: 500 }) : undefined;
    const outcome = await answerPermissionCard(hub, 'R1', 'approve');
    expect(outcome.kind).toBe('failed');
    expect(selectScenarioPermissions(hub.permissions.getState(), 'S1')).toHaveLength(1);
  });
});
