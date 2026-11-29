// SPDX-License-Identifier: MPL-2.0
import type { NewSchedule, NewScheduleRun } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { useHarness, type AdapterFactory } from '../harness.js';
import { advanceClock, expectCode, type AggregateHarness } from './aggregate-support.js';

const HOUR = 3_600_000;

export function sampleSchedule(extra: Partial<NewSchedule> = {}): NewSchedule {
  return {
    target: 'workflow-play',
    spec: { kind: 'cron', expression: '0 9 * * 1-5' },
    timezone: 'America/Sao_Paulo',
    ...extra,
  };
}

export function sampleScheduleRun(extra: Partial<NewScheduleRun> = {}): NewScheduleRun {
  return { scheduleId: 'SCH1', scheduledFor: 1_000, state: 'skipped', reason: 'busy', ...extra };
}

/**
 * Registers the conformance tests of `store.schedules` and `store.scheduleRuns` (Phase 9b, P1).
 * The clock of the harness must offer `advance(ms)`: the runs stamp the moment they fired.
 */
export function describeScheduleAggregatesConformance(
  name: string,
  factory: AdapterFactory<AggregateHarness>,
): void {
  describe(`Schedule conformance: ${name}`, () => {
    const harness = useHarness(factory);

    it('create assigns SCH1, SCH2 and stores the schedule active', async () => {
      const { store, clock } = harness();
      const first = await store.schedules.create(sampleSchedule());
      expect(first).toEqual({
        id: 'SCH1',
        seq: 1,
        target: 'workflow-play',
        kind: 'cron',
        params: { expression: '0 9 * * 1-5' },
        timezone: 'America/Sao_Paulo',
        state: 'active',
        rules: {},
        nextFireAt: null,
        createdAt: clock.now(),
        updatedAt: clock.now(),
      });
      const second = await store.schedules.create(
        sampleSchedule({
          spec: { kind: 'after_reset', profileId: 'claude-code/work' },
          rules: { overlap: 'skip' },
          state: 'paused',
          nextFireAt: 5_000,
        }),
      );
      expect(second).toMatchObject({
        id: 'SCH2',
        kind: 'after_reset',
        params: { profileId: 'claude-code/work', delayMs: 0 },
        state: 'paused',
        rules: { overlap: 'skip' },
        nextFireAt: 5_000,
      });
      expect(await store.schedules.get('SCH2')).toEqual(second);
      expect(await store.schedules.get('SCH9')).toBeUndefined();
    });

    it('rejects a bad input with InvalidInput', async () => {
      const { store } = harness();
      await expectCode(
        store.schedules.create(sampleSchedule({ timezone: 'Mars/Olympus' })),
        'INVALID_INPUT',
      );
      await expectCode(store.schedules.create(sampleSchedule({ timezone: '' })), 'INVALID_INPUT');
      await expectCode(
        store.schedules.create(sampleSchedule({ spec: { kind: 'cron', expression: '* *' } })),
        'INVALID_INPUT',
      );
      await expectCode(
        store.schedules.create(sampleSchedule({ spec: { kind: 'interval', everyMs: 10 } })),
        'INVALID_INPUT',
      );
      await expectCode(store.schedules.create(sampleSchedule({ target: '' })), 'INVALID_INPUT');
      expect(await store.schedules.list()).toEqual([]);
    });

    it('keeps each kind with its parameters', async () => {
      const { store } = harness();
      await store.schedules.create(sampleSchedule({ spec: { kind: 'once', at: 9_000 } }));
      await store.schedules.create(sampleSchedule({ spec: { kind: 'interval', everyMs: HOUR } }));
      await store.schedules.create(
        sampleSchedule({
          spec: { kind: 'after_reset', profileId: 'codex/work', window: '5h', delayMs: 60_000 },
        }),
      );
      const all = await store.schedules.list();
      expect(all.map((s) => [s.kind, s.params])).toEqual([
        ['once', { at: 9_000 }],
        ['interval', { everyMs: HOUR }],
        ['after_reset', { profileId: 'codex/work', window: '5h', delayMs: 60_000 }],
      ]);
    });

    it('list filters, and orders by the next moment (none first), then seq', async () => {
      const { store } = harness();
      await store.schedules.create(sampleSchedule({ nextFireAt: 300 }));
      await store.schedules.create(sampleSchedule({ target: 'task-a', nextFireAt: 100 }));
      await store.schedules.create(sampleSchedule({ target: 'task-a' }));
      await store.schedules.create(
        sampleSchedule({ spec: { kind: 'once', at: 50 }, state: 'paused', nextFireAt: 200 }),
      );
      const ids = async (filter: Parameters<typeof store.schedules.list>[0]): Promise<string[]> =>
        (await store.schedules.list(filter)).map((s) => s.id);
      expect(await ids(undefined)).toEqual(['SCH3', 'SCH2', 'SCH4', 'SCH1']);
      expect(await ids({ target: 'task-a' })).toEqual(['SCH3', 'SCH2']);
      expect(await ids({ kind: 'once' })).toEqual(['SCH4']);
      expect(await ids({ states: ['active'] })).toEqual(['SCH3', 'SCH2', 'SCH1']);
      expect(await ids({ dueBy: 200 })).toEqual(['SCH2', 'SCH4']);
      expect(await ids({ states: ['active'], dueBy: 250 })).toEqual(['SCH2']);
    });

    it('update changes the spec, the zone, the rules, the state and the next moment', async () => {
      const { store, clock } = harness();
      const created = await store.schedules.create(sampleSchedule());
      await advanceClock(harness(), 5_000);
      const moved = await store.schedules.update('SCH1', {
        spec: { kind: 'interval', everyMs: HOUR },
        timezone: 'UTC',
        rules: { overlap: 'queue' },
        nextFireAt: 123_456,
      });
      expect(moved).toMatchObject({
        kind: 'interval',
        params: { everyMs: HOUR },
        timezone: 'UTC',
        rules: { overlap: 'queue' },
        nextFireAt: 123_456,
        createdAt: created.createdAt,
        updatedAt: clock.now(),
      });
      expect(await store.schedules.get('SCH1')).toEqual(moved);
      const paused = await store.schedules.update('SCH1', { state: 'paused', nextFireAt: null });
      expect(paused).toMatchObject({ state: 'paused', nextFireAt: null, kind: 'interval' });
    });

    it('update rejects an unknown id, a bad patch and any change to a completed schedule', async () => {
      const { store } = harness();
      await store.schedules.create(sampleSchedule());
      await expectCode(store.schedules.update('SCH9', { state: 'paused' }), 'NOT_FOUND');
      await expectCode(
        store.schedules.update('SCH1', { timezone: 'Nowhere/Land' }),
        'INVALID_INPUT',
      );
      await expectCode(store.schedules.update('SCH1', { state: 'gone' as never }), 'INVALID_INPUT');
      await store.schedules.update('SCH1', { state: 'completed', nextFireAt: null });
      await expectCode(store.schedules.update('SCH1', { state: 'active' }), 'CONFLICT');
    });

    it('remove deletes the schedule and its runs, and only those', async () => {
      const { store } = harness();
      await store.schedules.create(sampleSchedule());
      await store.schedules.create(sampleSchedule({ target: 'task-b' }));
      await store.scheduleRuns.create(sampleScheduleRun());
      await store.scheduleRuns.create(sampleScheduleRun({ scheduleId: 'SCH2' }));
      await store.schedules.remove('SCH2');
      expect(await store.schedules.get('SCH2')).toBeUndefined();
      expect((await store.scheduleRuns.list()).map((r) => r.scheduleId)).toEqual(['SCH1']);
      await expectCode(store.schedules.remove('SCH2'), 'NOT_FOUND');
      expect((await store.schedules.create(sampleSchedule())).id).toBe('SCH2');
      expect(await store.scheduleRuns.list({ scheduleId: 'SCH2' })).toEqual([]);
    });

    it('the next moment is kept with the schedule', async () => {
      const { store } = harness();
      await store.schedules.create(sampleSchedule({ nextFireAt: 7_777 }));
      expect((await store.schedules.get('SCH1'))?.nextFireAt).toBe(7_777);
      await store.schedules.update('SCH1', { nextFireAt: 8_888 });
      expect((await store.schedules.list({ dueBy: 8_000 })).length).toBe(0);
      expect((await store.schedules.list({ dueBy: 8_888 })).map((s) => s.id)).toEqual(['SCH1']);
    });
  });

  describe(`Schedule runs conformance: ${name}`, () => {
    const harness = useHarness(factory);

    it('create assigns SCR1, SCR2 and stamps the moments a state implies', async () => {
      const { store, clock } = harness();
      const skipped = await store.scheduleRuns.create(sampleScheduleRun());
      expect(skipped).toEqual({
        id: 'SCR1',
        seq: 1,
        scheduleId: 'SCH1',
        scheduledFor: 1_000,
        firedAt: null,
        finishedAt: null,
        state: 'skipped',
        reason: 'busy',
        workflowRunId: null,
        createdAt: clock.now(),
        updatedAt: clock.now(),
      });
      const fired = await store.scheduleRuns.create(
        sampleScheduleRun({ state: 'fired', reason: null, workflowRunId: 'WR1' }),
      );
      expect(fired).toMatchObject({
        id: 'SCR2',
        state: 'fired',
        firedAt: clock.now(),
        finishedAt: null,
        workflowRunId: 'WR1',
      });
      const failed = await store.scheduleRuns.create(
        sampleScheduleRun({ state: 'failed', reason: 'boom' }),
      );
      expect(failed).toMatchObject({ firedAt: clock.now(), finishedAt: clock.now() });
      expect(await store.scheduleRuns.get('SCR2')).toEqual(fired);
      expect(await store.scheduleRuns.get('SCR9')).toBeUndefined();
    });

    it('rejects a bad input with InvalidInput', async () => {
      const { store } = harness();
      await expectCode(
        store.scheduleRuns.create(sampleScheduleRun({ state: 'running' as never })),
        'INVALID_INPUT',
      );
      await expectCode(
        store.scheduleRuns.create(sampleScheduleRun({ scheduledFor: -1 })),
        'INVALID_INPUT',
      );
      await expectCode(
        store.scheduleRuns.create(sampleScheduleRun({ scheduleId: '' })),
        'INVALID_INPUT',
      );
      expect(await store.scheduleRuns.list()).toEqual([]);
    });

    it('list filters and orders by the moment, then seq', async () => {
      const { store } = harness();
      await store.scheduleRuns.create(sampleScheduleRun({ scheduledFor: 3_000 }));
      await store.scheduleRuns.create(
        sampleScheduleRun({ scheduleId: 'SCH2', scheduledFor: 1_000, state: 'missed' }),
      );
      await store.scheduleRuns.create(
        sampleScheduleRun({ scheduledFor: 2_000, state: 'finished' }),
      );
      const ids = async (
        filter: Parameters<typeof store.scheduleRuns.list>[0],
      ): Promise<string[]> => (await store.scheduleRuns.list(filter)).map((r) => r.id);
      expect(await ids(undefined)).toEqual(['SCR2', 'SCR3', 'SCR1']);
      expect(await ids({ scheduleId: 'SCH1' })).toEqual(['SCR3', 'SCR1']);
      expect(await ids({ states: ['missed', 'finished'] })).toEqual(['SCR2', 'SCR3']);
      expect(await ids({ from: 2_000 })).toEqual(['SCR3', 'SCR1']);
      expect(await ids({ to: 2_000 })).toEqual(['SCR2', 'SCR3']);
      expect(await ids({ newestFirst: true })).toEqual(['SCR1', 'SCR3', 'SCR2']);
      expect(await ids({ newestFirst: true, limit: 1 })).toEqual(['SCR1']);
    });

    it('update settles an open run once and stamps the moments', async () => {
      const { store, clock } = harness();
      await store.scheduleRuns.create(
        sampleScheduleRun({ state: 'deferred', reason: 'quiet hours' }),
      );
      const fired = await store.scheduleRuns.update('SCR1', {
        state: 'fired',
        reason: null,
        workflowRunId: 'WR7',
      });
      expect(fired).toMatchObject({
        state: 'fired',
        firedAt: clock.now(),
        finishedAt: null,
        workflowRunId: 'WR7',
      });
      await advanceClock(harness(), HOUR);
      const done = await store.scheduleRuns.update('SCR1', { state: 'finished' });
      expect(done).toMatchObject({
        state: 'finished',
        firedAt: fired.firedAt,
        finishedAt: clock.now(),
        updatedAt: clock.now(),
      });
      expect(await store.scheduleRuns.get('SCR1')).toEqual(done);
    });

    it('update rejects an unknown id, a bad patch and any change to a final run', async () => {
      const { store } = harness();
      await store.scheduleRuns.create(sampleScheduleRun());
      await expectCode(store.scheduleRuns.update('SCR9', { reason: 'x' }), 'NOT_FOUND');
      await expectCode(
        store.scheduleRuns.update('SCR1', { state: 'running' as never }),
        'INVALID_INPUT',
      );
      await expectCode(store.scheduleRuns.update('SCR1', { reason: 'late' }), 'CONFLICT');
    });
  });
}
