// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { AsyncPermissionBroker } from './async-permission-broker.js';
import {
  PermissionNotPending,
  type PendingPermission,
  type PermissionAsk,
  type SettledPermission,
} from './ports/async-permission.js';
import { FakeClock } from './testing/fake-clock.js';

function ask(overrides: Partial<PermissionAsk> = {}): PermissionAsk {
  return {
    scenarioId: 's1',
    source: 'direct',
    sessionId: 'direct-1',
    correlation: {},
    title: 'Edit a.txt',
    tool: 'Edit',
    kind: 'edit',
    paths: ['a.txt'],
    pathCount: 1,
    ...overrides,
  };
}

function setup(deadlineMs: number | null = 60_000) {
  const clock = new FakeClock();
  const requested: PendingPermission[] = [];
  const settled: SettledPermission[] = [];
  let next = 0;
  const broker = new AsyncPermissionBroker({
    clock,
    deadlineMs: () => deadlineMs,
    newId: () => `q${String((next += 1))}`,
    onRequested: (pending) => requested.push(pending),
    onSettled: (item) => settled.push(item),
  });
  return { clock, broker, requested, settled };
}

describe('AsyncPermissionBroker', () => {
  it('holds a question until the Producer allows it', async () => {
    const { broker, requested, settled, clock } = setup();
    const verdict = broker.ask(ask());
    expect(requested).toHaveLength(1);
    expect(requested[0]).toMatchObject({ id: 'q1', scenarioId: 's1' });
    expect(requested[0]?.deadlineAt).toEqual(expect.any(String));
    expect(broker.pending('s1').map((p) => p.id)).toEqual(['q1']);
    await clock.advance(5_000);
    const closed = broker.answer('q1', 'allow');
    expect(closed).toMatchObject({ verdict: 'granted', by: 'producer', waitedMs: 5_000 });
    await expect(verdict).resolves.toBe('granted');
    expect(settled).toHaveLength(1);
    expect(broker.pending()).toEqual([]);
    expect(clock.pendingSleeps).toBe(0);
  });

  it('turns a rejection into denied', async () => {
    const { broker } = setup();
    const verdict = broker.ask(ask());
    broker.answer('q1', 'reject');
    await expect(verdict).resolves.toBe('denied');
  });

  it('expires at the deadline and says who closed it', async () => {
    const { broker, clock, settled } = setup(10_000);
    const verdict = broker.ask(ask());
    await clock.advance(9_999);
    expect(broker.pending()).toHaveLength(1);
    await clock.advance(1);
    await expect(verdict).resolves.toBe('expired');
    expect(settled[0]).toMatchObject({ verdict: 'expired', by: 'deadline', waitedMs: 10_000 });
    expect(broker.pending()).toEqual([]);
  });

  it('waits for ever with no deadline', async () => {
    const { broker, clock } = setup(null);
    const verdict = broker.ask(ask());
    expect(broker.pending()[0]?.deadlineAt).toBeNull();
    await clock.advance(24 * 3_600_000);
    expect(broker.pending()).toHaveLength(1);
    broker.answer('q1', 'allow');
    await expect(verdict).resolves.toBe('granted');
  });

  it('cancels when the signal aborts, and at once when it is already aborted', async () => {
    const { broker, settled } = setup();
    const controller = new AbortController();
    const verdict = broker.ask(ask({ signal: controller.signal }));
    controller.abort();
    await expect(verdict).resolves.toBe('cancelled');
    expect(settled[0]).toMatchObject({ verdict: 'cancelled', by: 'session_ended' });
    const late = broker.ask(ask({ signal: controller.signal }));
    await expect(late).resolves.toBe('cancelled');
    expect(broker.pending()).toEqual([]);
  });

  it('refuses an answer to a question that is gone', () => {
    const { broker } = setup();
    void broker.ask(ask());
    broker.answer('q1', 'allow');
    expect(() => broker.answer('q1', 'allow')).toThrow(PermissionNotPending);
    expect(() => broker.answer('nope', 'reject')).toThrow(PermissionNotPending);
  });

  it('lists the questions of one scenario, oldest first', () => {
    const { broker } = setup();
    void broker.ask(ask());
    void broker.ask(ask({ scenarioId: 's2' }));
    void broker.ask(ask());
    expect(broker.pending('s1').map((p) => p.id)).toEqual(['q1', 'q3']);
    expect(broker.pending().map((p) => p.id)).toEqual(['q1', 'q2', 'q3']);
  });

  it('is not hurt by an observer that throws', async () => {
    const clock = new FakeClock();
    const broker = new AsyncPermissionBroker({
      clock,
      deadlineMs: () => 1_000,
      onRequested: () => {
        throw new Error('boom');
      },
      onSettled: () => {
        throw new Error('boom');
      },
    });
    const verdict = broker.ask(ask());
    await clock.advance(1_000);
    await expect(verdict).resolves.toBe('expired');
  });
});
