// SPDX-License-Identifier: MPL-2.0
import { Conflict, InvalidInput, NotFound } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { ScheduleRepository } from './schedule-repository.js';

const SP = 'America/Sao_Paulo';
const NY = 'America/New_York';
const START = Date.parse('2026-05-10T12:00:00Z');
const HOUR = 3_600_000;

function setup(): { repo: ScheduleRepository; clock: FakeClock; store: InMemoryStore } {
  const clock = new FakeClock(START);
  const store = new InMemoryStore({ clock });
  return { repo: new ScheduleRepository({ store, clock }), clock, store };
}

const iso = (ms: number | null | undefined): string | null | undefined =>
  typeof ms === 'number' ? new Date(ms).toISOString() : ms;

describe('ScheduleRepository.create', () => {
  it('stores a cron schedule with its next moment already calculated', async () => {
    const { repo } = setup();
    const created = await repo.create({
      target: 'nightly-review',
      spec: { kind: 'cron', expression: '0 9 * * *' },
      timezone: SP,
    });
    expect(created).toMatchObject({
      id: 'SCH1',
      target: 'nightly-review',
      kind: 'cron',
      params: { expression: '0 9 * * *' },
      timezone: SP,
      state: 'active',
      rules: {},
    });
    expect(iso(created.nextFireAt)).toBe('2026-05-11T12:00:00.000Z');
    expect(await repo.get('SCH1')).toEqual(created);
  });

  it('counts an interval from now when nothing ran yet', async () => {
    const { repo } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'interval', everyMs: 2 * HOUR },
      timezone: 'UTC',
    });
    expect(created.nextFireAt).toBe(START + 2 * HOUR);
  });

  it('keeps a once in the future and rejects one already due', async () => {
    const { repo } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'once', at: START + HOUR },
      timezone: SP,
    });
    expect(created.nextFireAt).toBe(START + HOUR);
    await expect(
      repo.create({ target: 't', spec: { kind: 'once', at: START - 1 }, timezone: SP }),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      repo.create({ target: 't', spec: { kind: 'once', at: START }, timezone: SP }),
    ).rejects.toBeInstanceOf(InvalidInput);
  });

  it('an after_reset waits (no moment) until a reset is known', async () => {
    const { repo } = setup();
    const waiting = await repo.create({
      target: 't',
      spec: { kind: 'after_reset', profileId: 'acme' },
      timezone: 'UTC',
    });
    expect(waiting.nextFireAt).toBeNull();
    const known = await repo.create({
      target: 't',
      spec: { kind: 'after_reset', profileId: 'acme', delayMs: 60_000 },
      timezone: 'UTC',
      resetsAt: START + 5 * HOUR,
    });
    expect(known.nextFireAt).toBe(START + 5 * HOUR + 60_000);
  });

  it('can create it paused, and keeps the rules', async () => {
    const { repo } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'interval', everyMs: HOUR },
      timezone: 'UTC',
      paused: true,
      rules: { overlap: 'skip' },
    });
    expect(created).toMatchObject({ state: 'paused', rules: { overlap: 'skip' } });
  });

  it('rejects a bad zone, a bad cron expression and a bad spec', async () => {
    const { repo } = setup();
    const cron = { kind: 'cron', expression: '0 9 * * *' } as const;
    await expect(
      repo.create({ target: 't', spec: cron, timezone: 'Nowhere' }),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      repo.create({
        target: 't',
        spec: { kind: 'cron', expression: '99 9 * * *' },
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      repo.create({ target: 't', spec: { kind: 'interval', everyMs: 5 }, timezone: 'UTC' }),
    ).rejects.toBeInstanceOf(InvalidInput);
    expect(await repo.list()).toEqual([]);
  });
});

describe('ScheduleRepository.list and due', () => {
  it('lists by next moment and finds the ones that are due', async () => {
    const { repo, clock } = setup();
    await repo.create({
      target: 'a',
      spec: { kind: 'interval', everyMs: 3 * HOUR },
      timezone: 'UTC',
    });
    await repo.create({ target: 'b', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    await repo.create({
      target: 'c',
      spec: { kind: 'interval', everyMs: 2 * HOUR },
      timezone: 'UTC',
      paused: true,
    });
    expect((await repo.list()).map((s) => s.target)).toEqual(['b', 'c', 'a']);
    expect(await repo.due()).toEqual([]);
    await clock.advance(HOUR);
    expect((await repo.due()).map((s) => s.target)).toEqual(['b']);
    await clock.advance(5 * HOUR);
    // The paused one is never due.
    expect((await repo.due()).map((s) => s.target)).toEqual(['b', 'a']);
    expect((await repo.list({ target: 'a' })).map((s) => s.id)).toEqual(['SCH1']);
    expect((await repo.list({ states: ['paused'] })).map((s) => s.target)).toEqual(['c']);
  });
});

describe('ScheduleRepository.update', () => {
  it('calculates the next moment again when the spec or the zone changes', async () => {
    const { repo } = setup();
    await repo.create({
      target: 't',
      spec: { kind: 'cron', expression: '0 9 * * *' },
      timezone: SP,
    });
    const moved = await repo.update('SCH1', { timezone: NY });
    // 08:00 in New York at START, so 09:00 there is the same day, 13:00 UTC.
    expect(iso(moved.nextFireAt)).toBe('2026-05-10T13:00:00.000Z');
    const respec = await repo.update('SCH1', { spec: { kind: 'interval', everyMs: HOUR } });
    expect(respec).toMatchObject({ kind: 'interval', params: { everyMs: HOUR } });
    expect(respec.nextFireAt).toBe(START + HOUR);
  });

  it('only the rules changing leaves the next moment alone', async () => {
    const { repo, clock } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'interval', everyMs: HOUR },
      timezone: 'UTC',
    });
    await clock.advance(10 * 60_000);
    const updated = await repo.update('SCH1', { rules: { overlap: 'queue' } });
    expect(updated.rules).toEqual({ overlap: 'queue' });
    expect(updated.nextFireAt).toBe(created.nextFireAt);
    expect(updated.updatedAt).toBe(clock.now());
  });

  it('counts an interval from the end of the last execution', async () => {
    const { repo, clock } = setup();
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    await repo.recordRun({
      scheduleId: 'SCH1',
      scheduledFor: START + HOUR,
      state: 'finished',
      firedAt: START + HOUR,
      finishedAt: START + HOUR + 20 * 60_000,
    });
    await clock.advance(2 * HOUR);
    const updated = await repo.update('SCH1', { spec: { kind: 'interval', everyMs: 2 * HOUR } });
    expect(updated.nextFireAt).toBe(START + HOUR + 20 * 60_000 + 2 * HOUR);
  });

  it('refuses an unknown id, a bad zone and a bad spec', async () => {
    const { repo } = setup();
    await expect(repo.update('SCH9', { rules: {} })).rejects.toBeInstanceOf(NotFound);
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    await expect(repo.update('SCH1', { timezone: 'Nowhere' })).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      repo.update('SCH1', { spec: { kind: 'cron', expression: '99 * * * *' } }),
    ).rejects.toBeInstanceOf(InvalidInput);
    expect((await repo.get('SCH1'))?.kind).toBe('interval');
  });
});

describe('ScheduleRepository.pause and resume', () => {
  it('a paused schedule is kept with its moment but is not due; resume recalculates from now', async () => {
    const { repo, clock } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
    });
    const paused = await repo.pause('SCH1');
    expect(paused.state).toBe('paused');
    expect(paused.nextFireAt).toBe(created.nextFireAt);
    await clock.advance(5 * HOUR);
    expect(await repo.due()).toEqual([]);
    const resumed = await repo.resume('SCH1');
    expect(resumed.state).toBe('active');
    expect(iso(resumed.nextFireAt)).toBe('2026-05-10T18:00:00.000Z');
  });

  it('a once that passed while paused keeps its instant, now overdue', async () => {
    const { repo, clock } = setup();
    await repo.create({ target: 't', spec: { kind: 'once', at: START + HOUR }, timezone: 'UTC' });
    await repo.pause('SCH1');
    await clock.advance(3 * HOUR);
    const resumed = await repo.resume('SCH1');
    expect(resumed.state).toBe('active');
    expect(resumed.nextFireAt).toBe(START + HOUR);
    expect((await repo.due()).map((s) => s.id)).toEqual(['SCH1']);
  });

  it('refuses an unknown id', async () => {
    const { repo } = setup();
    await expect(repo.pause('SCH1')).rejects.toBeInstanceOf(NotFound);
    await expect(repo.resume('SCH1')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('ScheduleRepository.recompute', () => {
  it('moves a cron on to the moment after the one just handled', async () => {
    const { repo, clock } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
    });
    expect(iso(created.nextFireAt)).toBe('2026-05-10T13:00:00.000Z');
    // The daemon was down: it is 15:30 and the 13:00 moment is only now handled.
    await clock.advance(3.5 * HOUR);
    const handled = created.nextFireAt ?? 0;
    expect(iso((await repo.recompute('SCH1', { after: handled })).nextFireAt)).toBe(
      '2026-05-10T14:00:00.000Z',
    );
    expect(iso((await repo.recompute('SCH1')).nextFireAt)).toBe('2026-05-10T16:00:00.000Z');
  });

  it('an interval counts from the end of the last finished execution, or the one given', async () => {
    const { repo, clock } = setup();
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    await clock.advance(HOUR);
    const fired = await repo.recordRun({
      scheduleId: 'SCH1',
      scheduledFor: START + HOUR,
      state: 'fired',
      workflowRunId: 'run-1',
    });
    await clock.advance(30 * 60_000);
    await repo.updateRun(fired.id, { state: 'finished' });
    const endedAt = clock.now();
    await clock.advance(10 * 60_000);
    expect((await repo.recompute('SCH1')).nextFireAt).toBe(endedAt + HOUR);
    expect((await repo.recompute('SCH1', { lastEndedAt: START })).nextFireAt).toBe(START + HOUR);
  });

  it('a once with no moment left is completed, and a completed schedule stays as it is', async () => {
    const { repo, clock } = setup();
    await repo.create({ target: 't', spec: { kind: 'once', at: START + HOUR }, timezone: 'UTC' });
    await clock.advance(2 * HOUR);
    const done = await repo.recompute('SCH1', { after: START + HOUR });
    expect(done).toMatchObject({ state: 'completed', nextFireAt: null });
    expect(await repo.recompute('SCH1')).toEqual(done);
    await expect(repo.update('SCH1', { rules: { a: 1 } })).rejects.toBeInstanceOf(Conflict);
  });

  it('an after_reset takes the new reset, and waits with no moment when it is handled', async () => {
    const { repo } = setup();
    await repo.create({
      target: 't',
      spec: { kind: 'after_reset', profileId: 'acme' },
      timezone: 'UTC',
    });
    const reset = START + 4 * HOUR;
    const set = await repo.recompute('SCH1', { resetsAt: reset });
    expect(set).toMatchObject({ state: 'active', nextFireAt: reset });
    const waiting = await repo.recompute('SCH1', { after: reset, resetsAt: reset });
    expect(waiting).toMatchObject({ state: 'active', nextFireAt: null });
  });

  it('refuses an unknown id', async () => {
    const { repo } = setup();
    await expect(repo.recompute('SCH1')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('ScheduleRepository.setNextFire and remove', () => {
  it('writes the moment as given', async () => {
    const { repo } = setup();
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    expect((await repo.setNextFire('SCH1', 42)).nextFireAt).toBe(42);
    expect((await repo.setNextFire('SCH1', null)).nextFireAt).toBeNull();
  });

  it('remove deletes the schedule and its runs', async () => {
    const { repo } = setup();
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    await repo.recordRun({ scheduleId: 'SCH1', scheduledFor: START, state: 'missed' });
    await repo.remove('SCH1');
    expect(await repo.get('SCH1')).toBeUndefined();
    expect(await repo.listRuns()).toEqual([]);
    await expect(repo.remove('SCH1')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('ScheduleRepository runs', () => {
  it('records the moments of a schedule and lists them', async () => {
    const { repo, clock } = setup();
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    await repo.create({ target: 'u', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    const missed = await repo.recordRun({
      scheduleId: 'SCH1',
      scheduledFor: START + HOUR,
      state: 'missed',
      reason: 'daemon down',
    });
    expect(missed).toMatchObject({
      id: 'SCR1',
      firedAt: null,
      finishedAt: null,
      reason: 'daemon down',
    });
    await clock.advance(2 * HOUR);
    const fired = await repo.recordRun({
      scheduleId: 'SCH1',
      scheduledFor: START + 2 * HOUR,
      state: 'fired',
      workflowRunId: 'run-7',
    });
    expect(fired).toMatchObject({ firedAt: clock.now(), finishedAt: null, workflowRunId: 'run-7' });
    await repo.recordRun({ scheduleId: 'SCH2', scheduledFor: START, state: 'skipped' });

    expect((await repo.listRuns({ scheduleId: 'SCH1' })).map((r) => r.id)).toEqual([
      'SCR1',
      'SCR2',
    ]);
    expect(
      (await repo.listRuns({ scheduleId: 'SCH1', newestFirst: true, limit: 1 })).map((r) => r.id),
    ).toEqual(['SCR2']);
    expect((await repo.listRuns({ states: ['skipped'] })).map((r) => r.scheduleId)).toEqual([
      'SCH2',
    ]);
    expect(await repo.getRun('SCR2')).toEqual(fired);
  });

  it('a run of a schedule that does not exist is refused', async () => {
    const { repo } = setup();
    await expect(
      repo.recordRun({ scheduleId: 'SCH5', scheduledFor: START, state: 'fired' }),
    ).rejects.toBeInstanceOf(NotFound);
  });

  it('an open run is finished once and then stays', async () => {
    const { repo, clock } = setup();
    await repo.create({ target: 't', spec: { kind: 'interval', everyMs: HOUR }, timezone: 'UTC' });
    const run = await repo.recordRun({ scheduleId: 'SCH1', scheduledFor: START, state: 'fired' });
    await clock.advance(60_000);
    const done = await repo.updateRun(run.id, { state: 'finished' });
    expect(done).toMatchObject({
      state: 'finished',
      firedAt: run.firedAt,
      finishedAt: clock.now(),
    });
    await expect(repo.updateRun(run.id, { state: 'failed' })).rejects.toBeInstanceOf(Conflict);
  });
});

describe('ScheduleRepository persistence of the next moment', () => {
  it('what was calculated is what a second repository over the same store reads back', async () => {
    const { repo, clock, store } = setup();
    const created = await repo.create({
      target: 't',
      spec: { kind: 'cron', expression: '30 2 * * *' },
      timezone: NY,
    });
    const other = new ScheduleRepository({ store, clock });
    const read = await other.get('SCH1');
    expect(read?.nextFireAt).toBe(created.nextFireAt);
    expect(iso(read?.nextFireAt)).toBe('2026-05-11T06:30:00.000Z');
    // The stored value is used as is: the repository does not recalculate on reading.
    await clock.advance(30 * 24 * HOUR);
    expect((await other.get('SCH1'))?.nextFireAt).toBe(created.nextFireAt);
  });
});
