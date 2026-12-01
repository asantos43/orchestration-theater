// SPDX-License-Identifier: MPL-2.0
import { Conflict, type ScheduleRecord, type ScheduleRunRecord } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../config.js';
import type { StartWorkflowInput } from '../workflows/runtime.js';
import { ScheduleRepository } from './schedule-repository.js';
import { scheduledRunId, SchedulerService } from './service.js';

const START = Date.parse('2026-05-10T12:00:00Z');
const MINUTE = 60_000;
const HOUR = 3_600_000;
const iso = (text: string): number => Date.parse(text);

interface FakePlay {
  state: string;
  finishedAt: number | null;
}

function setup(config = '') {
  const clock = new FakeClock(START);
  const store = new InMemoryStore({ clock });
  const repository = new ScheduleRepository({ store, clock });
  const settings = parseConfig(config).schedule;
  const plays = new Map<string, FakePlay>();
  const started: StartWorkflowInput[] = [];
  const refuse = { next: undefined as string | undefined };
  const runtime = {
    start: vi.fn((input: StartWorkflowInput) => {
      if (refuse.next !== undefined) {
        const detail = refuse.next;
        return Promise.resolve({ ok: false, refusal: 'invalid_inputs', detail } as never);
      }
      if (plays.has(input.runId)) return Promise.reject(new Conflict('run exists'));
      plays.set(input.runId, { state: 'running', finishedAt: null });
      started.push(input);
      return Promise.resolve({ ok: true, runId: input.runId, workflow: {} } as never);
    }),
    cancel: vi.fn((runId: string) => {
      plays.set(runId, { state: 'cancelled', finishedAt: clock.now() });
      return Promise.resolve(true);
    }),
  };
  const library = {
    resolve: vi.fn((workflowId: string) =>
      Promise.resolve(
        workflowId === 'nightly' ? ({ definition: { id: workflowId } } as never) : undefined,
      ),
    ),
  };
  const events: { type: string; payload: Record<string, unknown> }[] = [];
  const eventLog = {
    append: vi.fn((event: { type: string; payload: Record<string, unknown> }) => {
      events.push({ type: event.type, payload: event.payload });
      return Promise.resolve(event as never);
    }),
  };
  const notifier = { notify: vi.fn(() => Promise.resolve({ deliveries: [] } as never)) };
  const leases: { release: ReturnType<typeof vi.fn> }[] = [];
  const keepAwake = {
    acquire: vi.fn(() => {
      const lease = { release: vi.fn(() => Promise.resolve()) };
      leases.push(lease);
      return Promise.resolve(lease);
    }),
    releaseAll: vi.fn(() => Promise.resolve()),
  };
  const gate = {
    exhausted: false,
    resetsAt: null as number | null,
    nextReset: null as number | null,
  };
  const nextFireChanged = vi.fn();
  const service = new SchedulerService({
    clock,
    repository,
    settings: () => settings,
    runtime,
    library,
    plays: {
      get: (id: string) => {
        const play = plays.get(id);
        return Promise.resolve(play === undefined ? undefined : (play as never));
      },
    },
    events: eventLog,
    logger: pino({ level: 'silent' }),
    notifier,
    keepAwake,
    quota: {
      status: () => Promise.resolve({ exhausted: gate.exhausted, resetsAt: gate.resetsAt }),
      nextReset: () => Promise.resolve(gate.nextReset),
    },
    onNextFireChanged: nextFireChanged,
  });
  const types = (): string[] => events.map((event) => event.type);
  const payloads = (type: string): Record<string, unknown>[] =>
    events.filter((event) => event.type === type).map((event) => event.payload);
  const runs = (scheduleId = 'SCH1'): Promise<readonly ScheduleRunRecord[]> =>
    repository.listRuns({ scheduleId });
  const hourly = (rules: Record<string, string | number | object> = {}): Promise<ScheduleRecord> =>
    repository.create({
      target: 'nightly',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
      rules: { scenario: 'scn-1', ...rules },
    });
  return {
    clock,
    repository,
    plays,
    started,
    runtime,
    library,
    events,
    notifier,
    keepAwake,
    leases,
    gate,
    nextFireChanged,
    service,
    types,
    payloads,
    runs,
    hourly,
    refuse,
  };
}

describe('SchedulerService: a moment on time', () => {
  it('does nothing before the moment', async () => {
    const t = setup();
    await t.hourly();
    await t.clock.advance(30 * MINUTE);
    expect(await t.service.tick()).toBe(0);
    expect(t.runtime.start).not.toHaveBeenCalled();
    expect(await t.runs()).toHaveLength(0);
  });

  it('fires the workflow of the schedule at its moment and records it', async () => {
    const t = setup();
    const schedule = await t.hourly({ inputs: { branch: 'main' } });
    await t.clock.advance(HOUR);
    expect(await t.service.tick()).toBe(1);
    const moment = iso('2026-05-10T13:00:00Z');
    const workflowRun = scheduledRunId(schedule.id, moment);
    expect(t.started).toEqual([
      {
        runId: workflowRun,
        scenarioId: 'scn-1',
        definition: { id: 'nightly' },
        limits: {
          budget_usd: { ceiling: 5, source: 'schedule' },
          max_duration: { ceiling: 3_600_000, source: 'schedule' },
        },
        inputs: { branch: 'main' },
      },
    ]);
    const [run] = await t.runs();
    expect(run).toMatchObject({
      state: 'fired',
      scheduledFor: moment,
      workflowRunId: workflowRun,
    });
    expect(t.payloads('schedule.fired')).toEqual([
      {
        schedule: 'SCH1',
        target: 'nightly',
        scheduledFor: moment,
        run: run?.id,
        origin: 'time',
        lateMs: 0,
      },
    ]);
    expect(t.types()).toContain('schedule.run_started');
    // The next moment is already calculated, and the system trigger is told.
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBe(iso('2026-05-10T14:00:00Z'));
    expect(t.nextFireChanged).toHaveBeenCalled();
    // The machine is held awake while the run goes.
    expect(t.keepAwake.acquire).toHaveBeenCalledTimes(1);
  });

  it('closes the row when the workflow run is done and gives the machine back', async () => {
    const t = setup();
    await t.hourly();
    await t.clock.advance(HOUR);
    await t.service.tick();
    const workflowRun = scheduledRunId('SCH1', iso('2026-05-10T13:00:00Z'));
    await t.clock.advance(10 * MINUTE);
    t.plays.set(workflowRun, { state: 'done', finishedAt: t.clock.now() });
    await t.service.tick();
    const [run] = await t.runs();
    expect(run).toMatchObject({ state: 'finished', finishedAt: t.clock.now() });
    expect(t.payloads('schedule.run_finished')[0]).toMatchObject({
      schedule: 'SCH1',
      workflowRun,
      durationMs: 10 * MINUTE,
    });
    expect(t.leases[0]?.release).toHaveBeenCalledTimes(1);
    expect(t.notifier.notify).not.toHaveBeenCalled();
  });

  it('records a failed workflow run, says so and tells the Producer', async () => {
    const t = setup();
    await t.hourly();
    await t.clock.advance(HOUR);
    await t.service.tick();
    const workflowRun = scheduledRunId('SCH1', iso('2026-05-10T13:00:00Z'));
    t.plays.set(workflowRun, { state: 'failed', finishedAt: t.clock.now() });
    await t.service.tick();
    const [run] = await t.runs();
    expect(run?.state).toBe('failed');
    expect(t.payloads('schedule.run_failed')[0]).toMatchObject({ phase: 'run', workflowRun });
    expect(t.notifier.notify).toHaveBeenCalledTimes(1);
    expect(t.leases[0]?.release).toHaveBeenCalledTimes(1);
  });

  it('fails the moment when the schedule names no scenario or the workflow is not in the library', async () => {
    const t = setup();
    await t.repository.create({
      target: 'nightly',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
    });
    await t.repository.create({
      target: 'gone',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
      rules: { scenario: 'scn-1' },
    });
    await t.clock.advance(HOUR);
    expect(await t.service.tick()).toBe(0);
    expect(t.runtime.start).not.toHaveBeenCalled();
    expect((await t.runs('SCH1'))[0]).toMatchObject({ state: 'failed' });
    expect((await t.runs('SCH2'))[0]).toMatchObject({ state: 'failed' });
    expect(t.payloads('schedule.run_failed').map((p) => p.phase)).toEqual(['start', 'start']);
    expect(t.notifier.notify).toHaveBeenCalledTimes(2);
  });

  // [proposal, P6c] the scenario of the schedule is also the `project` of the message, so the plugin
  // channel reaches the plugins active in it; a schedule with no scenario sends no project.
  it('tells the notifier the project of a failed moment when the schedule has a scenario', async () => {
    const t = setup();
    await t.repository.create({
      target: 'nightly',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
    });
    await t.repository.create({
      target: 'gone',
      spec: { kind: 'cron', expression: '0 * * * *' },
      timezone: 'UTC',
      rules: { scenario: 'scn-1' },
    });
    await t.clock.advance(HOUR);
    await t.service.tick();
    const calls = t.notifier.notify.mock.calls as unknown as readonly (readonly unknown[])[];
    const messages = calls.map(([message]) => message as Record<string, unknown>);
    expect(messages).toHaveLength(2);
    expect(messages[0]).not.toHaveProperty('project');
    expect(messages[1]).toMatchObject({ scenarioId: 'scn-1', project: 'scn-1' });
  });

  it('records a start the engine refused as a failed run and lets the machine go', async () => {
    const t = setup();
    await t.hourly();
    t.refuse.next = 'a required input is missing';
    await t.clock.advance(HOUR);
    expect(await t.service.tick()).toBe(0);
    expect((await t.runs())[0]).toMatchObject({ state: 'failed' });
    expect(t.payloads('schedule.run_failed')[0]).toMatchObject({ phase: 'start' });
    expect(t.leases[0]?.release).toHaveBeenCalledTimes(1);
  });
});

describe('SchedulerService: a missed moment', () => {
  it('run_once (default): inside the window the latest moment runs and the earlier ones are recorded', async () => {
    const t = setup();
    await t.hourly();
    await t.clock.advance(2 * HOUR + 30 * MINUTE); // 14:30: moments 13:00 and 14:00 passed
    expect(await t.service.tick()).toBe(1);
    const rows = await t.runs();
    expect(rows.map((r) => [r.scheduledFor, r.state])).toEqual([
      [iso('2026-05-10T13:00:00Z'), 'missed'],
      [iso('2026-05-10T14:00:00Z'), 'fired'],
    ]);
    expect(t.payloads('schedule.fired')[0]).toMatchObject({
      origin: 'missed',
      scheduledFor: iso('2026-05-10T14:00:00Z'),
      lateMs: 30 * MINUTE,
    });
    expect(t.payloads('schedule.missed').map((p) => [p.scheduledFor, p.decision])).toEqual([
      [iso('2026-05-10T13:00:00Z'), 'skip'],
      [iso('2026-05-10T14:00:00Z'), 'run'],
    ]);
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBe(iso('2026-05-10T15:00:00Z'));
  });

  it('outside the window the moment is skipped and recorded, and nothing starts', async () => {
    const t = setup();
    await t.repository.create({
      target: 'nightly',
      spec: { kind: 'cron', expression: '0 9 * * *' },
      timezone: 'UTC',
      rules: { scenario: 'scn-1' },
    });
    // The next 09:00 is 2026-05-11; the daemon wakes at 23:00, 14h late (the window is 12h).
    await t.clock.advance(35 * HOUR);
    expect(t.clock.now()).toBe(iso('2026-05-11T23:00:00Z'));
    expect(await t.service.tick()).toBe(0);
    expect(t.runtime.start).not.toHaveBeenCalled();
    const [run] = await t.runs();
    expect(run).toMatchObject({ state: 'missed', scheduledFor: iso('2026-05-11T09:00:00Z') });
    expect(t.payloads('schedule.skipped')[0]).toMatchObject({
      reason: 'missed_window',
      run: run?.id,
    });
    expect(t.payloads('schedule.missed')[0]).toMatchObject({
      decision: 'skip',
      windowMs: 12 * HOUR,
      lateMs: 14 * HOUR,
    });
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBe(iso('2026-05-12T09:00:00Z'));
  });

  it('takes the window of the config and of the schedule', async () => {
    const t = setup('schedule:\n  missed:\n    window: 1h\n');
    await t.hourly();
    await t.clock.advance(2 * HOUR + 30 * MINUTE); // 14:30: 13:00 is 90 min late, 14:00 is 30 min
    await t.service.tick();
    const rows = await t.runs();
    expect(rows.map((r) => r.state)).toEqual(['missed', 'fired']);
    expect(t.payloads('schedule.skipped')).toHaveLength(1);

    const own = setup();
    await own.hourly({ missed_window: '10m' });
    await own.clock.advance(HOUR + 30 * MINUTE);
    await own.service.tick();
    expect((await own.runs()).map((r) => r.state)).toEqual(['missed']);
  });

  it('skip: every late moment is only recorded', async () => {
    const t = setup('schedule:\n  missed:\n    mode: skip\n');
    await t.hourly();
    await t.clock.advance(2 * HOUR + 30 * MINUTE);
    expect(await t.service.tick()).toBe(0);
    expect((await t.runs()).map((r) => r.state)).toEqual(['missed', 'missed']);
    expect(t.runtime.start).not.toHaveBeenCalled();
  });

  it('run_all: the late moments run one after the other', async () => {
    const t = setup('schedule:\n  missed:\n    mode: run_all\n');
    await t.hourly();
    await t.clock.advance(2 * HOUR + 30 * MINUTE); // 13:00 and 14:00
    expect(await t.service.tick()).toBe(1);
    expect((await t.runs()).map((r) => r.state)).toEqual(['fired', 'deferred']);
    expect(t.payloads('schedule.deferred')[0]).toMatchObject({ reason: 'catch_up' });
    // The second waits while the first goes.
    expect(await t.service.tick()).toBe(0);
    t.plays.set(scheduledRunId('SCH1', iso('2026-05-10T13:00:00Z')), {
      state: 'done',
      finishedAt: t.clock.now(),
    });
    expect(await t.service.tick()).toBe(1);
    expect((await t.runs()).map((r) => r.state)).toEqual(['finished', 'fired']);
    expect(t.runtime.start).toHaveBeenCalledTimes(2);
  });

  it('starts the run with the ceiling of the preset, and the definition limits when they are smaller (P5)', async () => {
    const t = setup('schedule:\n  preset: conservative\n');
    await t.hourly();
    await t.clock.advance(HOUR + 30_000);
    expect(await t.service.tick()).toBe(1);
    expect(t.started[0]?.limits).toEqual({
      budget_usd: { ceiling: 2, source: 'schedule' },
      max_duration: { ceiling: 1_800_000, source: 'schedule' },
    });

    const u = setup('schedule:\n  budget:\n    usd: 8\n');
    u.library.resolve.mockImplementation(() =>
      Promise.resolve({
        definition: { id: 'nightly', limits: { budget_usd: 3, max_steps: 40 } },
      } as never),
    );
    await u.hourly();
    await u.clock.advance(HOUR + 30_000);
    expect(await u.service.tick()).toBe(1);
    expect(u.started[0]?.limits).toEqual({
      budget_usd: { ceiling: 3, source: 'definition' },
      max_duration: { ceiling: 3_600_000, source: 'schedule' },
      max_steps: { ceiling: 40, source: 'definition' },
    });
  });

  it('a moment within the grace is on time, not missed', async () => {
    const t = setup();
    await t.hourly();
    await t.clock.advance(HOUR + 30_000);
    await t.service.tick();
    expect(t.payloads('schedule.fired')[0]).toMatchObject({ origin: 'time', lateMs: 30_000 });
    expect(t.types()).not.toContain('schedule.missed');
  });
});

describe('SchedulerService: overlap', () => {
  async function secondMoment(config: string) {
    const t = setup(config);
    await t.hourly();
    await t.clock.advance(HOUR);
    await t.service.tick();
    await t.clock.advance(HOUR);
    return t;
  }

  it('skip (default): the moment is dropped while the previous run goes', async () => {
    const t = await secondMoment('');
    expect(await t.service.tick()).toBe(0);
    expect(t.runtime.start).toHaveBeenCalledTimes(1);
    expect((await t.runs()).map((r) => r.state)).toEqual(['fired', 'skipped']);
    expect(t.payloads('schedule.skipped')[0]).toMatchObject({ reason: 'overlap' });
  });

  it('queue: the moment waits and runs when the previous one ends', async () => {
    const t = await secondMoment('schedule:\n  overlap: queue\n');
    expect(await t.service.tick()).toBe(0);
    expect((await t.runs()).map((r) => r.state)).toEqual(['fired', 'deferred']);
    expect(t.payloads('schedule.deferred')[0]).toMatchObject({ reason: 'queue' });
    // Still going: it stays deferred, and the event is not repeated.
    expect(await t.service.tick()).toBe(0);
    expect(t.payloads('schedule.deferred')).toHaveLength(1);
    t.plays.set(scheduledRunId('SCH1', iso('2026-05-10T13:00:00Z')), {
      state: 'done',
      finishedAt: t.clock.now(),
    });
    expect(await t.service.tick()).toBe(1);
    expect((await t.runs()).map((r) => r.state)).toEqual(['finished', 'fired']);
    expect(t.payloads('schedule.fired')[1]).toMatchObject({ origin: 'queue' });
  });

  it('replace: the previous run is cancelled and the new one starts', async () => {
    const t = await secondMoment('schedule:\n  overlap: replace\n');
    expect(await t.service.tick()).toBe(1);
    const first = scheduledRunId('SCH1', iso('2026-05-10T13:00:00Z'));
    expect(t.runtime.cancel).toHaveBeenCalledWith(first, 'replaced');
    expect((await t.runs()).map((r) => r.state)).toEqual(['failed', 'fired']);
    expect(t.runtime.start).toHaveBeenCalledTimes(2);
    // Cancelling on purpose is not a reason to bother the Producer.
    expect(t.notifier.notify).not.toHaveBeenCalled();
  });

  it('the schedule can choose its own overlap', async () => {
    const t = setup();
    await t.hourly({ overlap: 'replace' });
    await t.clock.advance(HOUR);
    await t.service.tick();
    await t.clock.advance(HOUR);
    expect(await t.service.tick()).toBe(1);
    expect(t.runtime.cancel).toHaveBeenCalledTimes(1);
  });
});

describe('SchedulerService: quota', () => {
  it('defers the moment while the quota is exhausted and runs it when it comes back', async () => {
    const t = setup();
    await t.hourly();
    t.gate.exhausted = true;
    t.gate.resetsAt = iso('2026-05-10T14:00:00Z') - 1;
    await t.clock.advance(HOUR);
    expect(await t.service.tick()).toBe(0);
    expect(t.runtime.start).not.toHaveBeenCalled();
    const [run] = await t.runs();
    expect(run?.state).toBe('deferred');
    expect(t.payloads('schedule.deferred')).toEqual([
      {
        schedule: 'SCH1',
        scheduledFor: iso('2026-05-10T13:00:00Z'),
        reason: 'quota',
        run: run?.id,
        until: iso('2026-05-10T14:00:00Z') - 1,
        deadline: iso('2026-05-10T19:00:00Z'),
      },
    ]);
    await t.clock.advance(30 * MINUTE);
    expect(await t.service.tick()).toBe(0);
    expect(t.payloads('schedule.deferred')).toHaveLength(1);
    t.gate.exhausted = false;
    expect(await t.service.tick()).toBe(1);
    expect((await t.runs())[0]).toMatchObject({ state: 'fired', id: run?.id });
    expect(t.payloads('schedule.fired')[0]).toMatchObject({ origin: 'quota', lateMs: 30 * MINUTE });
  });

  it('skips the moment and tells the Producer when the reset is past schedule.quota.max_delay', async () => {
    const t = setup('schedule:\n  quota:\n    max_delay: 1h\n');
    await t.hourly();
    t.gate.exhausted = true;
    t.gate.resetsAt = iso('2026-05-10T13:00:00Z') + 3 * HOUR;
    await t.clock.advance(HOUR);
    expect(await t.service.tick()).toBe(0);
    expect((await t.runs())[0]).toMatchObject({ state: 'skipped' });
    expect(t.payloads('schedule.skipped')[0]).toMatchObject({ reason: 'quota' });
    expect(t.notifier.notify).toHaveBeenCalledTimes(1);
    expect(t.runtime.start).not.toHaveBeenCalled();
  });

  it('gives up when the maximum passes and nobody said when the quota returns', async () => {
    const t = setup('schedule:\n  quota:\n    max_delay: 30m\n');
    await t.hourly();
    t.gate.exhausted = true;
    await t.clock.advance(HOUR);
    await t.service.tick();
    expect((await t.runs())[0]?.state).toBe('deferred');
    await t.clock.advance(30 * MINUTE);
    await t.service.tick();
    expect((await t.runs())[0]?.state).toBe('skipped');
    expect(t.payloads('schedule.skipped')[0]).toMatchObject({ reason: 'quota' });
    expect(t.notifier.notify).toHaveBeenCalledTimes(1);
  });

  it('uses the maximum of the preset when the key is absent, and `unlimited` never gives up', async () => {
    const conservative = setup('schedule:\n  preset: conservative\n');
    await conservative.hourly();
    conservative.gate.exhausted = true;
    conservative.gate.resetsAt = iso('2026-05-10T13:00:00Z') + 3 * HOUR; // past the 2h of the preset
    await conservative.clock.advance(HOUR);
    await conservative.service.tick();
    expect((await conservative.runs())[0]?.state).toBe('skipped');

    const unlimited = setup('schedule:\n  quota:\n    max_delay: unlimited\n');
    await unlimited.hourly();
    unlimited.gate.exhausted = true;
    unlimited.gate.resetsAt = iso('2026-05-10T13:00:00Z') + 40 * HOUR;
    await unlimited.clock.advance(HOUR);
    await unlimited.service.tick();
    const [run] = await unlimited.runs();
    expect(run?.state).toBe('deferred');
    expect(unlimited.payloads('schedule.deferred')[0]).toMatchObject({ deadline: null });
  });
});

describe('SchedulerService: fire (ot run and the route)', () => {
  it('fires one schedule now, by its id in any case, whatever its moment', async () => {
    const t = setup();
    await t.hourly();
    expect(await t.service.fire('sch1')).toBe(1);
    expect(t.runtime.start).toHaveBeenCalledTimes(1);
    expect(t.payloads('schedule.fired')[0]).toMatchObject({ origin: 'manual', lateMs: 0 });
    // The regular moment is untouched.
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBe(iso('2026-05-10T13:00:00Z'));
  });

  it('says undefined for a schedule that does not exist', async () => {
    const t = setup();
    expect(await t.service.fire('SCH99')).toBeUndefined();
    expect(t.runtime.start).not.toHaveBeenCalled();
  });

  it('records a paused schedule as skipped and fires nothing', async () => {
    const t = setup();
    await t.hourly();
    await t.repository.pause('SCH1');
    expect(await t.service.fire('SCH1')).toBe(0);
    expect((await t.runs())[0]).toMatchObject({ state: 'skipped' });
    expect(t.payloads('schedule.skipped')[0]).toMatchObject({ reason: 'paused' });
  });

  it('with no task it is a look: what is due runs', async () => {
    const t = setup();
    await t.hourly();
    expect(await t.service.fire()).toBe(0);
    await t.clock.advance(HOUR);
    expect(await t.service.fire()).toBe(1);
  });

  it('an interval is counted from the end of the run it started by hand', async () => {
    const t = setup();
    await t.repository.create({
      target: 'nightly',
      spec: { kind: 'interval', everyMs: 2 * HOUR },
      timezone: 'UTC',
      rules: { scenario: 'scn-1' },
    });
    expect(await t.service.fire('SCH1')).toBe(1);
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBeNull();
    await t.clock.advance(HOUR);
    const workflowRun = [...t.plays.keys()][0] ?? '';
    t.plays.set(workflowRun, { state: 'done', finishedAt: t.clock.now() });
    await t.service.tick();
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBe(t.clock.now() + 2 * HOUR);
  });
});

describe('SchedulerService: start (reconciliation) and the loop', () => {
  it('on start looks at what the previous daemon left: a late moment runs', async () => {
    const t = setup();
    await t.hourly();
    await t.clock.advance(5 * HOUR + 30 * MINUTE);
    await t.service.start();
    await t.service.stop();
    expect(t.runtime.start).toHaveBeenCalledTimes(1);
    expect(t.payloads('schedule.fired')[0]).toMatchObject({
      origin: 'missed',
      scheduledFor: iso('2026-05-10T17:00:00Z'),
    });
    expect(t.nextFireChanged).toHaveBeenCalled();
    expect(t.keepAwake.releaseAll).toHaveBeenCalledTimes(1);
  });

  it('on start a row fired with no workflow run (a crash between the two) becomes failed', async () => {
    const t = setup();
    await t.hourly();
    const run = await t.repository.recordRun({
      scheduleId: 'SCH1',
      scheduledFor: iso('2026-05-10T11:00:00Z'),
      state: 'fired',
      workflowRunId: 'sch-sch1-x',
    });
    await t.service.start();
    await t.service.stop();
    expect((await t.repository.getRun(run.id))?.state).toBe('failed');
    expect(t.payloads('schedule.run_failed')[0]).toMatchObject({ run: run.id, phase: 'start' });
  });

  it('on start a run still going is closed when it ends and holds the machine again', async () => {
    const t = setup();
    await t.hourly();
    await t.repository.recordRun({
      scheduleId: 'SCH1',
      scheduledFor: iso('2026-05-10T11:00:00Z'),
      state: 'fired',
      workflowRunId: 'sch-sch1-old',
    });
    t.plays.set('sch-sch1-old', { state: 'running', finishedAt: null });
    await t.service.start();
    expect(t.keepAwake.acquire).toHaveBeenCalledTimes(1);
    t.plays.set('sch-sch1-old', { state: 'done', finishedAt: t.clock.now() });
    await t.service.tick();
    await t.service.stop();
    expect((await t.runs())[0]?.state).toBe('finished');
    expect(t.leases[0]?.release).toHaveBeenCalledTimes(1);
  });

  it('on start the moment a paused schedule lost is recorded once', async () => {
    const t = setup();
    await t.hourly();
    await t.repository.pause('SCH1');
    await t.clock.advance(2 * HOUR);
    await t.service.start();
    await t.service.stop();
    const rows = await t.runs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'skipped', scheduledFor: iso('2026-05-10T13:00:00Z') });
    expect(t.payloads('schedule.skipped')[0]).toMatchObject({ reason: 'paused' });
    expect(t.runtime.start).not.toHaveBeenCalled();
  });

  it('the loop fires a schedule when the clock reaches its moment', async () => {
    const t = setup();
    await t.hourly();
    await t.service.start();
    expect(t.runtime.start).not.toHaveBeenCalled();
    // Time moves only once the loop is asleep, so the lap that follows sees the new time.
    await vi.waitFor(() => {
      expect(t.clock.pendingSleeps).toBe(1);
    });
    await t.clock.advance(HOUR);
    await vi.waitFor(() => {
      expect(t.runtime.start).toHaveBeenCalledTimes(1);
    });
    await t.service.stop();
    expect(t.clock.pendingSleeps).toBe(0);
  });

  it('an idle loop (no active schedule) backs off instead of looking every check_every', async () => {
    const t = setup();
    const due = vi.spyOn(t.repository, 'due');
    await t.service.start();
    await vi.waitFor(() => {
      expect(t.clock.pendingSleeps).toBe(1);
    });
    await t.clock.advance(24 * HOUR);
    await t.service.stop();
    // At `check_every` of 10 s a day would be 8640 laps.
    expect(due.mock.calls.length).toBeLessThan(60);
    expect(t.clock.pendingSleeps).toBe(0);
  });

  it('stop is safe to call twice and without a start', async () => {
    const t = setup();
    await t.service.stop();
    await t.service.start();
    await t.service.stop();
    await t.service.stop();
    expect(t.clock.pendingSleeps).toBe(0);
  });

  it('an after_reset schedule takes its moment from the next window reset the quota knows', async () => {
    const t = setup();
    await t.repository.create({
      target: 'nightly',
      spec: { kind: 'after_reset', profileId: 'p1', delayMs: 5 * MINUTE },
      timezone: 'UTC',
      rules: { scenario: 'scn-1' },
    });
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBeNull();
    t.gate.nextReset = START + HOUR;
    await t.service.tick();
    expect((await t.repository.get('SCH1'))?.nextFireAt).toBe(START + HOUR + 5 * MINUTE);
    await t.clock.advance(HOUR + 5 * MINUTE);
    expect(await t.service.tick()).toBe(1);
  });
});
