// SPDX-License-Identifier: MPL-2.0
import type { ScheduleListFilter, ScheduleRecord } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import type { ScheduleOsTriggerMode } from '../../config.js';
import type { SituationSink } from '../../situations.js';
import { FakeOsTrigger } from './fake-trigger.js';
import type { OsTriggerNoLogin } from './no-login.js';
import {
  desiredTriggers,
  effectiveOsTriggerMode,
  NEXT_DUE_TRIGGER_ID,
  OsTriggerService,
  perTaskTriggerId,
} from './reconcile.js';
import { runCommandOf } from './run-command.js';

const MIN = 60_000;
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

let counter = 0;
function schedule(over: Partial<ScheduleRecord> = {}): ScheduleRecord {
  counter += 1;
  return {
    id: `SCH${String(counter)}`,
    seq: counter,
    target: 'WF1',
    kind: 'once',
    params: {},
    timezone: 'UTC',
    state: 'active',
    rules: {},
    nextFireAt: NOW + 60 * MIN,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

interface Recorded {
  readonly type: string;
  readonly payload: unknown;
}

function setup(initial: ScheduleRecord[], mode: ScheduleOsTriggerMode = 'next_due') {
  const state = {
    schedules: initial,
    mode,
    now: NOW,
    noLogin: undefined as OsTriggerNoLogin | undefined,
  };
  const trigger = new FakeOsTrigger();
  const events: Recorded[] = [];
  const situations: SituationSink = {
    record: (type, payload) => {
      events.push({ type, payload });
    },
  };
  const service = new OsTriggerService({
    trigger,
    schedules: {
      list: (filter?: ScheduleListFilter) =>
        Promise.resolve(
          state.schedules.filter(
            (item) => filter?.states === undefined || filter.states.includes(item.state),
          ),
        ),
    },
    clock: { now: () => state.now },
    mode: () => state.mode,
    noLogin: () => state.noLogin,
    commandFor: (task) =>
      runCommandOf({ command: '/opt/ot/node', args: ['/opt/ot/cli.js'] }, '/data', task),
    path: '/usr/bin',
    situations,
  });
  return { state, trigger, events, service };
}

describe('which triggers the schedules ask for (desiredTriggers)', () => {
  it('next_due: one trigger at the earliest moment, for the schedules that are active', () => {
    const list = [
      schedule({ nextFireAt: NOW + 90 * MIN }),
      schedule({ nextFireAt: NOW + 30 * MIN }),
      schedule({ nextFireAt: NOW + 5 * MIN, state: 'paused' }),
      schedule({ nextFireAt: NOW + 6 * MIN, state: 'completed' }),
      schedule({ nextFireAt: null }),
    ];
    expect(desiredTriggers(list, 'next_due')).toEqual([
      { id: NEXT_DUE_TRIGGER_ID, at: NOW + 30 * MIN },
    ]);
  });

  it('per_task: one trigger per active schedule with a moment, named after the schedule', () => {
    const a = schedule({ id: 'SCH12', nextFireAt: NOW + 10 * MIN });
    const b = schedule({ id: 'SCH7', nextFireAt: NOW + 20 * MIN });
    const gone = schedule({ nextFireAt: null });
    expect(desiredTriggers([a, b, gone], 'per_task')).toEqual([
      { id: 'sch12', at: NOW + 10 * MIN, schedule: 'SCH12', task: 'SCH12' },
      { id: 'sch7', at: NOW + 20 * MIN, schedule: 'SCH7', task: 'SCH7' },
    ]);
    expect(perTaskTriggerId('SCH12')).toBe('sch12');
  });

  it('off: no trigger at all', () => {
    expect(desiredTriggers([schedule()], 'off')).toEqual([]);
  });

  it('a schedule can choose its own mode in rules.os_trigger; a wrong value is ignored', () => {
    const own = schedule({
      id: 'SCH50',
      rules: { os_trigger: 'per_task' },
      nextFireAt: NOW + 20 * MIN,
    });
    const shared = schedule({ nextFireAt: NOW + 40 * MIN });
    const muted = schedule({ rules: { os_trigger: 'off' }, nextFireAt: NOW + 1 * MIN });
    const wrong = schedule({ rules: { os_trigger: 'sometimes' }, nextFireAt: NOW + 50 * MIN });
    expect(desiredTriggers([own, shared, muted, wrong], 'next_due')).toEqual([
      { id: NEXT_DUE_TRIGGER_ID, at: NOW + 40 * MIN },
      { id: 'sch50', at: NOW + 20 * MIN, schedule: 'SCH50', task: 'SCH50' },
    ]);
    expect(effectiveOsTriggerMode(wrong, 'per_task')).toBe('per_task');
    expect(effectiveOsTriggerMode(muted, 'per_task')).toBe('off');
  });
});

describe('OsTriggerService.reconcile', () => {
  it('next_due writes one trigger that runs `ot run`, and announces it', async () => {
    const { service, trigger, events } = setup([schedule({ nextFireAt: NOW + 30 * MIN })]);
    const result = await service.reconcile();
    expect(result).toEqual({ set: ['next'], removed: [], failed: 0 });
    expect(trigger.specs.get('next')).toEqual({
      id: 'next',
      at: NOW + 30 * MIN,
      command: {
        command: '/opt/ot/node',
        args: ['/opt/ot/cli.js', 'run', '--data-dir', '/data', '--non-interactive'],
      },
      path: '/usr/bin',
    });
    expect(events).toEqual([
      {
        type: 'schedule.os_trigger_set',
        payload: { system: 'fake', trigger: 'next', at: NOW + 30 * MIN },
      },
    ]);
  });

  it('rewrites only when the next moment changes, and says nothing when it does not', async () => {
    const first = schedule({ nextFireAt: NOW + 30 * MIN });
    const { service, trigger, events, state } = setup([first]);
    await service.reconcile();
    events.length = 0;
    expect(await service.reconcile()).toEqual({ set: [], removed: [], failed: 0 });
    expect(events).toEqual([]);

    state.schedules = [{ ...first, nextFireAt: NOW + 20 * MIN }];
    expect((await service.reconcile()).set).toEqual(['next']);
    expect(trigger.specs.get('next')?.at).toBe(NOW + 20 * MIN);
    expect(events).toHaveLength(1);
  });

  it('per_task writes one trigger per schedule, with `ot run <task>`, and drops the one that ended', async () => {
    const a = schedule({ id: 'SCH3', nextFireAt: NOW + 10 * MIN });
    const b = schedule({ id: 'SCH4', nextFireAt: NOW + 20 * MIN });
    const { service, trigger, events, state } = setup([a, b], 'per_task');
    expect((await service.reconcile()).set).toEqual(['sch3', 'sch4']);
    expect(trigger.specs.get('sch3')?.command.args).toEqual([
      '/opt/ot/cli.js',
      'run',
      'SCH3',
      '--data-dir',
      '/data',
      '--non-interactive',
    ]);
    expect(events.map((event) => event.payload)).toEqual([
      { system: 'fake', trigger: 'sch3', at: NOW + 10 * MIN, schedule: 'SCH3' },
      { system: 'fake', trigger: 'sch4', at: NOW + 20 * MIN, schedule: 'SCH4' },
    ]);

    state.schedules = [{ ...a, state: 'completed', nextFireAt: null }, b];
    expect(await service.reconcile()).toEqual({ set: [], removed: ['sch3'], failed: 0 });
    expect([...trigger.specs.keys()]).toEqual(['sch4']);
  });

  it('a change of mode swaps the triggers: the leftovers of the old mode go', async () => {
    const list = [
      schedule({ id: 'SCH3', nextFireAt: NOW + 10 * MIN }),
      schedule({ id: 'SCH4', nextFireAt: NOW + 20 * MIN }),
    ];
    const { service, trigger, state } = setup(list, 'per_task');
    await service.reconcile();
    expect([...trigger.specs.keys()]).toEqual(['sch3', 'sch4']);

    state.mode = 'next_due';
    expect(await service.reconcile()).toEqual({
      set: ['next'],
      removed: ['sch3', 'sch4'],
      failed: 0,
    });
    expect([...trigger.specs.keys()]).toEqual(['next']);

    state.mode = 'off';
    expect(await service.reconcile()).toEqual({ set: [], removed: ['next'], failed: 0 });
    expect(trigger.specs.size).toBe(0);
  });

  it('off with nothing in the system touches nothing but the listing', async () => {
    const { service, trigger, events } = setup([schedule()], 'off');
    expect(await service.reconcile()).toEqual({ set: [], removed: [], failed: 0 });
    expect(trigger.calls).toEqual([{ op: 'list' }]);
    expect(events).toEqual([]);
  });

  it('with no schedule left the trigger is removed', async () => {
    const only = schedule();
    const { service, trigger, state } = setup([only]);
    await service.reconcile();
    state.schedules = [];
    expect((await service.reconcile()).removed).toEqual(['next']);
    expect(trigger.specs.size).toBe(0);
  });

  it('rings at least a minute from now: a moment already past becomes now plus the lead, to the minute', async () => {
    const late = schedule({ nextFireAt: NOW - 10 * MIN });
    const { service, trigger, state } = setup([late]);
    state.now = NOW + 20_000;
    await service.reconcile();
    // NOW + 20 s + 60 s = 12:01:20 -> 12:02:00.
    expect(trigger.specs.get('next')?.at).toBe(NOW + 2 * MIN);
  });

  it('rounds the moment up to the minute, never down', async () => {
    const odd = schedule({ nextFireAt: NOW + 30 * MIN + 1 });
    const { service, trigger } = setup([odd]);
    await service.reconcile();
    expect(trigger.specs.get('next')?.at).toBe(NOW + 31 * MIN);
  });

  it('serializes calls: two at once leave one write', async () => {
    const { service, trigger, events } = setup([schedule()]);
    await Promise.all([service.reconcile(), service.reconcile()]);
    expect(trigger.calls.filter((call) => call.op === 'set')).toHaveLength(2);
    expect(events).toHaveLength(1);
  });
});

describe('what happens when the system fails', () => {
  it('a failed set is the event schedule.os_trigger_failed, not an exception', async () => {
    const { service, trigger, events } = setup([schedule()]);
    trigger.failing = { op: 'set' };
    const result = await service.reconcile();
    expect(result).toEqual({ set: [], removed: [], failed: 1 });
    expect(events).toEqual([
      {
        type: 'schedule.os_trigger_failed',
        payload: {
          system: 'fake',
          action: 'set',
          trigger: 'next',
          error: 'fake set failed: fake set error',
        },
      },
    ]);
  });

  it('does not announce the same failure twice, but announces it again after a success', async () => {
    const only = schedule({ nextFireAt: NOW + 30 * MIN });
    const { service, trigger, events, state } = setup([only]);
    trigger.failing = { op: 'set' };
    await service.reconcile();
    await service.reconcile();
    expect(events).toHaveLength(1);

    trigger.failing = undefined;
    await service.reconcile();
    expect(events.map((event) => event.type)).toEqual([
      'schedule.os_trigger_failed',
      'schedule.os_trigger_set',
    ]);

    trigger.failing = { op: 'set' };
    state.schedules = [{ ...only, nextFireAt: NOW + 20 * MIN }];
    await service.reconcile();
    expect(events.at(-1)?.type).toBe('schedule.os_trigger_failed');
    expect(events).toHaveLength(3);
  });

  it('a failed list is reported and the writes go on', async () => {
    const { service, trigger, events } = setup([schedule()]);
    trigger.failing = { op: 'list', code: 'unavailable' };
    const result = await service.reconcile();
    expect(result.set).toEqual(['next']);
    expect(result.failed).toBe(1);
    expect(events[0]).toEqual({
      type: 'schedule.os_trigger_failed',
      payload: {
        system: 'fake',
        action: 'list',
        error: 'fake list failed: fake list error',
      },
    });
  });

  it('a failed remove keeps the others going', async () => {
    const { service, trigger, events, state } = setup(
      [schedule({ id: 'SCH3' }), schedule({ id: 'SCH4' })],
      'per_task',
    );
    await service.reconcile();
    state.schedules = [];
    trigger.failing = { op: 'remove' };
    const result = await service.reconcile();
    expect(result.failed).toBe(2);
    expect(events.filter((event) => event.type === 'schedule.os_trigger_failed')).toHaveLength(2);
  });

  it('with no adapter for the platform it says so once, with the system "none"', async () => {
    const events: Recorded[] = [];
    const service = new OsTriggerService({
      trigger: undefined,
      schedules: { list: () => Promise.resolve([schedule()]) },
      clock: { now: () => NOW },
      mode: () => 'next_due',
      commandFor: () => ({ command: 'ot', args: [] }),
      situations: {
        record: (type, payload) => {
          events.push({ type, payload });
        },
      },
    });
    expect(await service.reconcile()).toEqual({ set: [], removed: [], failed: 1 });
    await service.reconcile();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ system: 'none', action: 'set' });
  });

  it('with no adapter and nothing to trigger it is silent', async () => {
    const events: Recorded[] = [];
    const service = new OsTriggerService({
      trigger: undefined,
      schedules: { list: () => Promise.resolve([]) },
      clock: { now: () => NOW },
      mode: () => 'next_due',
      commandFor: () => ({ command: 'ot', args: [] }),
      situations: {
        record: (type, payload) => {
          events.push({ type, payload });
        },
      },
    });
    expect(await service.reconcile()).toEqual({ set: [], removed: [], failed: 0 });
    expect(events).toEqual([]);
  });
});

describe('runCommandOf', () => {
  it('builds `ot run` with the data folder and no questions, and the task when there is one', () => {
    const self = { command: '/opt/ot/node', args: ['/opt/ot/cli.js'] };
    expect(runCommandOf(self, '/data')).toEqual({
      command: '/opt/ot/node',
      args: ['/opt/ot/cli.js', 'run', '--data-dir', '/data', '--non-interactive'],
    });
    expect(runCommandOf(self, '/data', 'SCH3').args).toEqual([
      '/opt/ot/cli.js',
      'run',
      'SCH3',
      '--data-dir',
      '/data',
      '--non-interactive',
    ]);
  });
});

describe('without a login (Phase 10b, P4; D11)', () => {
  const OFF: OsTriggerNoLogin = {
    kind: 'off',
    subject: 'service.macos_scope',
    detail: 'launch_daemon: the scheduler of the daemon fires the schedules while it is up',
  };
  const S4U: OsTriggerNoLogin = { kind: 'logon', logon: { type: 's4u', userId: 'HOST\\user' } };
  const notice = (subject = OFF.subject, detail = OFF.detail): Recorded => ({
    type: 'daemon.notice',
    payload: { kind: 'os_trigger_off', subject, detail },
  });

  it('off: writes no trigger, tells it once as daemon.notice and leaves no failure', async () => {
    const { service, trigger, events, state } = setup([schedule()]);
    state.noLogin = OFF;
    expect(await service.reconcile()).toEqual({ set: [], removed: [], failed: 0 });
    expect(trigger.calls.filter((call) => call.op === 'set')).toEqual([]);
    expect(events).toEqual([notice()]);
    await service.reconcile();
    expect(events).toHaveLength(1);
  });

  it('off: says nothing when no schedule would have a trigger (or the mode is already off)', async () => {
    const quiet = setup([schedule({ nextFireAt: null })]);
    quiet.state.noLogin = OFF;
    await quiet.service.reconcile();
    const mode = setup([schedule()], 'off');
    mode.state.noLogin = OFF;
    await mode.service.reconcile();
    expect([...quiet.events, ...mode.events]).toEqual([]);
  });

  it('off: takes out the trigger the user mode had left, and the notice comes with it', async () => {
    const { service, trigger, events, state } = setup([schedule()]);
    await service.reconcile();
    expect(trigger.specs.size).toBe(1);
    events.length = 0;
    state.noLogin = OFF;
    expect((await service.reconcile()).removed).toEqual(['next']);
    expect(trigger.specs.size).toBe(0);
    expect(events).toEqual([notice()]);
  });

  it('logon: the specs carry the logon of the S4U task and nothing else changes', async () => {
    const { service, trigger, events, state } = setup([schedule()]);
    state.noLogin = S4U;
    expect((await service.reconcile()).set).toEqual(['next']);
    expect(trigger.specs.get('next')?.logon).toEqual({ type: 's4u', userId: 'HOST\\user' });
    expect(events.map((event) => event.type)).toEqual(['schedule.os_trigger_set']);
  });

  it('user: no no-login policy leaves the spec without a logon, as in Phase 9b', async () => {
    const { service, trigger } = setup([schedule()]);
    await service.reconcile();
    expect(trigger.specs.get('next')?.logon).toBeUndefined();
  });

  it('logon denied: the trigger goes off for the run, tells it once and tries no more', async () => {
    const { service, trigger, events, state } = setup([schedule()]);
    state.noLogin = S4U;
    trigger.failing = { op: 'set', code: 'denied' };
    const first = await service.reconcile();
    expect(first.set).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'daemon.notice',
      payload: { kind: 'os_trigger_off', subject: 'service.windows_logon' },
    });
    expect(JSON.stringify(events[0]?.payload)).toContain('needs the administrator');
    trigger.calls.length = 0;
    trigger.failing = undefined;
    expect(await service.reconcile()).toEqual({ set: [], removed: [], failed: 0 });
    expect(trigger.calls.filter((call) => call.op === 'set')).toEqual([]);
    expect(events).toHaveLength(1);
  });

  it('denied without the no-session logon stays an ordinary failure (the user mode of 9b)', async () => {
    const { service, trigger, events } = setup([schedule()]);
    trigger.failing = { op: 'set', code: 'denied' };
    await service.reconcile();
    expect(events.map((event) => event.type)).toEqual(['schedule.os_trigger_failed']);
  });
});
