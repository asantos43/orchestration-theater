// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { buildDaemonEvent, validateEventPayload } from './events.js';

const AT = 1_800_000_000_000;

describe('the events of the scheduler (P6)', () => {
  const fired = {
    schedule: 'SCH1',
    target: 'nightly',
    scheduledFor: AT,
    run: 'SCR1',
    origin: 'time',
    lateMs: 0,
  } as const;
  const deferred = {
    schedule: 'SCH1',
    scheduledFor: AT,
    reason: 'quota',
    run: 'SCR1',
    until: AT + 1000,
    deadline: null,
  } as const;
  const missed = {
    schedule: 'SCH1',
    scheduledFor: AT,
    lateMs: 5000,
    windowMs: 43_200_000,
    mode: 'run_once',
    decision: 'run',
  } as const;

  it('accepts schedule.fired for each origin and refuses an unknown one', () => {
    for (const origin of ['time', 'manual', 'missed', 'queue', 'quota'] as const) {
      const payload = { ...fired, origin };
      expect(validateEventPayload('schedule.fired', 1, payload)).toEqual(payload);
    }
    expect(() => validateEventPayload('schedule.fired', 1, { ...fired, origin: 'cron' })).toThrow();
    expect(() => validateEventPayload('schedule.fired', 1, { ...fired, lateMs: -1 })).toThrow();
    expect(() => validateEventPayload('schedule.fired', 1, { ...fired, extra: 1 })).toThrow();
  });

  it('accepts schedule.skipped for each reason, with or without the run and detail', () => {
    for (const reason of ['overlap', 'missed_window', 'quota', 'paused'] as const) {
      const payload = { schedule: 'SCH1', scheduledFor: AT, reason };
      expect(validateEventPayload('schedule.skipped', 1, payload)).toEqual(payload);
    }
    const full = {
      schedule: 'SCH1',
      scheduledFor: AT,
      reason: 'quota',
      run: 'SCR2',
      detail: 'late',
    };
    expect(validateEventPayload('schedule.skipped', 1, full)).toEqual(full);
    expect(() =>
      validateEventPayload('schedule.skipped', 1, {
        schedule: 'SCH1',
        scheduledFor: AT,
        reason: 'x',
      }),
    ).toThrow();
  });

  it('accepts schedule.deferred with a null until and deadline, and refuses a missing run', () => {
    expect(validateEventPayload('schedule.deferred', 1, deferred)).toEqual(deferred);
    const queue = { ...deferred, reason: 'queue', until: null };
    expect(validateEventPayload('schedule.deferred', 1, queue)).toEqual(queue);
    const noRun: Record<string, unknown> = { ...deferred };
    delete noRun.run;
    expect(() => validateEventPayload('schedule.deferred', 1, noRun)).toThrow();
    expect(() =>
      validateEventPayload('schedule.deferred', 1, { ...deferred, reason: 'x' }),
    ).toThrow();
  });

  it('accepts schedule.missed for each decision and mode', () => {
    for (const decision of ['run', 'queue', 'skip'] as const) {
      const payload = { ...missed, decision, run: 'SCR3' };
      expect(validateEventPayload('schedule.missed', 1, payload)).toEqual(payload);
    }
    for (const mode of ['run_once', 'skip', 'run_all'] as const) {
      expect(validateEventPayload('schedule.missed', 1, { ...missed, mode })).toEqual({
        ...missed,
        mode,
      });
    }
    expect(() => validateEventPayload('schedule.missed', 1, { ...missed, mode: 'all' })).toThrow();
  });

  it('accepts the three events of a run and refuses a failure with no reason', () => {
    const started = {
      schedule: 'SCH1',
      run: 'SCR1',
      workflowRun: 'sch-sch1-1',
      target: 'nightly',
      scheduledFor: AT,
    };
    expect(validateEventPayload('schedule.run_started', 1, started)).toEqual(started);
    const finished = {
      schedule: 'SCH1',
      run: 'SCR1',
      workflowRun: 'sch-sch1-1',
      scheduledFor: AT,
      durationMs: 1200,
    };
    expect(validateEventPayload('schedule.run_finished', 1, finished)).toEqual(finished);
    const failed = {
      schedule: 'SCH1',
      run: 'SCR1',
      scheduledFor: AT,
      phase: 'start',
      reason: 'no',
    };
    expect(validateEventPayload('schedule.run_failed', 1, failed)).toEqual(failed);
    const withRun = { ...failed, phase: 'run', workflowRun: 'sch-sch1-1' };
    expect(validateEventPayload('schedule.run_failed', 1, withRun)).toEqual(withRun);
    expect(() =>
      validateEventPayload('schedule.run_failed', 1, { ...failed, reason: '' }),
    ).toThrow();
    expect(() =>
      validateEventPayload('schedule.run_failed', 1, { ...failed, phase: 'later' }),
    ).toThrow();
  });

  it('validates the events of the registry of schedules (P10)', () => {
    const created = {
      schedule: 'SCH1',
      target: 'nightly',
      kind: 'cron',
      timezone: 'America/Sao_Paulo',
      nextFireAt: AT,
      source: 'api',
    };
    expect(validateEventPayload('schedule.created', 1, created)).toEqual(created);
    const open = { ...created, kind: 'after_reset', nextFireAt: null };
    expect(validateEventPayload('schedule.created', 1, open)).toEqual(open);
    expect(() =>
      validateEventPayload('schedule.created', 1, { ...created, kind: 'daily' }),
    ).toThrow();
    expect(() => validateEventPayload('schedule.created', 1, { ...created, extra: 1 })).toThrow();
    const updated = {
      schedule: 'SCH1',
      changed: ['trigger', 'rules'],
      nextFireAt: AT,
      source: 'cli',
    };
    expect(validateEventPayload('schedule.updated', 1, updated)).toEqual(updated);
    expect(() =>
      validateEventPayload('schedule.updated', 1, { ...updated, changed: [] }),
    ).toThrow();
    const paused = { schedule: 'SCH1', source: 'mcp' };
    expect(validateEventPayload('schedule.paused', 1, paused)).toEqual(paused);
    const resumed = { schedule: 'SCH1', nextFireAt: AT, source: 'tui' };
    expect(validateEventPayload('schedule.resumed', 1, resumed)).toEqual(resumed);
    const deleted = { schedule: 'SCH1', target: 'nightly', source: 'api' };
    expect(validateEventPayload('schedule.deleted', 1, deleted)).toEqual(deleted);
    expect(() =>
      validateEventPayload('schedule.deleted', 1, { ...deleted, source: 'somewhere' }),
    ).toThrow();
  });

  it('builds the envelope of the events', () => {
    expect(buildDaemonEvent('schedule.fired', fired)).toMatchObject({
      type: 'schedule.fired',
      schemaVersion: 1,
      payload: fired,
    });
    expect(buildDaemonEvent('schedule.deferred', deferred)).toMatchObject({
      type: 'schedule.deferred',
      schemaVersion: 1,
      payload: deferred,
    });
  });
});
