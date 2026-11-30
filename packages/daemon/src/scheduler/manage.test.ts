// SPDX-License-Identifier: MPL-2.0
import { Conflict, InvalidInput, NotFound } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { ScheduleManager, validateScheduleRules } from './manage.js';
import { ScheduleRepository } from './schedule-repository.js';

const START = Date.parse('2026-05-10T12:00:00Z');
const HOUR = 3_600_000;
const SP = 'America/Sao_Paulo';
const RULES = { scenario: 'S1' } as const;

interface SetupOptions {
  /** The workflows the library knows (`resolve` finds them); default: `nightly`. */
  readonly known?: readonly string[];
  readonly reconcile?: () => Promise<unknown>;
  readonly fire?: (id?: string) => Promise<number | undefined>;
  readonly nextReset?: number | null;
}

function setup(options: SetupOptions = {}) {
  const clock = new FakeClock(START);
  const store = new InMemoryStore({ clock });
  const repository = new ScheduleRepository({ store, clock });
  const known = options.known ?? ['nightly'];
  const wake = vi.fn();
  const fire = vi.fn(options.fire ?? (() => Promise.resolve(1)));
  const reconcile = vi.fn(options.reconcile ?? (() => Promise.resolve({})));
  const resolve = vi.fn((id: string) =>
    Promise.resolve(known.includes(id) ? ({ id } as never) : undefined),
  );
  const manager = new ScheduleManager({
    clock,
    repository,
    scheduler: { wake, fire },
    osTrigger: { reconcile },
    library: { resolve },
    quota: { nextReset: () => Promise.resolve(options.nextReset ?? null) },
    events: store.events,
    logger: pino({ level: 'silent' }),
  });
  const events = async () => (await store.events.readFrom(0, 100)).map((e) => ({ ...e }));
  const types = async () => (await events()).map((event) => event.type);
  return { manager, repository, store, clock, wake, fire, reconcile, resolve, events, types };
}

const cron = { kind: 'cron', expression: '0 9 * * *' } as const;
const input = { target: 'nightly', trigger: cron, timezone: SP, rules: RULES } as const;

describe('ScheduleManager draft and create', () => {
  it('answers a draft with the next moment and writes nothing, emits nothing, wakes nothing', async () => {
    const { manager, repository, wake, reconcile, events } = setup();
    const outcome = await manager.create(input);
    expect(outcome.confirmed).toBe(false);
    expect(outcome.schedule).toBeUndefined();
    expect(outcome.draft).toMatchObject({
      target: 'nightly',
      trigger: cron,
      timezone: SP,
      state: 'active',
      rules: RULES,
    });
    expect(outcome.draft.nextFireAt).toBe(Date.parse('2026-05-11T12:00:00Z'));
    expect(await repository.list()).toEqual([]);
    expect(await events()).toEqual([]);
    expect(wake).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('treats confirm: false like a draft', async () => {
    const { manager, repository } = setup();
    expect((await manager.create(input, { confirm: false })).confirmed).toBe(false);
    expect(await repository.list()).toEqual([]);
  });

  it('saves with confirm, emits schedule.created, rewrites the trigger and wakes the scheduler', async () => {
    const { manager, repository, wake, reconcile, events } = setup();
    const outcome = await manager.create(input, { confirm: true, source: 'cli' });
    expect(outcome.confirmed).toBe(true);
    expect(outcome.schedule).toMatchObject({ id: 'SCH1', state: 'active', target: 'nightly' });
    expect(outcome.schedule?.nextFireAt).toBe(outcome.draft.nextFireAt);
    expect(await repository.list()).toHaveLength(1);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);
    const [created] = await events();
    expect(created).toMatchObject({
      type: 'schedule.created',
      payload: {
        schedule: 'SCH1',
        target: 'nightly',
        kind: 'cron',
        timezone: SP,
        nextFireAt: outcome.draft.nextFireAt,
        source: 'cli',
      },
    });
  });

  it('saves a paused schedule when asked', async () => {
    const { manager } = setup();
    const outcome = await manager.create({ ...input, paused: true }, { confirm: true });
    expect(outcome.draft.state).toBe('paused');
    expect(outcome.schedule?.state).toBe('paused');
  });

  it('refuses a workflow the library does not know, and writes nothing', async () => {
    const { manager, repository, types } = setup();
    await expect(manager.create({ ...input, target: 'ghost' }, { confirm: true })).rejects.toThrow(
      InvalidInput,
    );
    expect(await repository.list()).toEqual([]);
    expect(await types()).toEqual([]);
  });

  it('asks the library for the version range of the rules', async () => {
    const { manager, resolve } = setup();
    await manager.create({ ...input, rules: { ...RULES, version_range: '^1.0.0' } });
    expect(resolve).toHaveBeenCalledWith('nightly', '^1.0.0');
  });

  it('refuses a bad trigger, a bad zone and a once in the past', async () => {
    const { manager } = setup();
    await expect(
      manager.draft({ ...input, trigger: { kind: 'cron', expression: '61 9 * * *' } }),
    ).rejects.toThrow(InvalidInput);
    await expect(manager.draft({ ...input, timezone: 'Mars/Olympus' })).rejects.toThrow(
      InvalidInput,
    );
    await expect(
      manager.draft({ ...input, trigger: { kind: 'once', at: START - HOUR } }),
    ).rejects.toThrow(InvalidInput);
  });

  it('asks the quota for the reset of an after_reset schedule', async () => {
    const reset = START + 2 * HOUR;
    const { manager } = setup({ nextReset: reset });
    const draft = await manager.draft({
      ...input,
      trigger: { kind: 'after_reset', profileId: 'P1', delayMs: 60_000 },
    });
    expect(draft.nextFireAt).toBe(reset + 60_000);
  });

  it('keeps an after_reset draft with no next moment when no reset is known', async () => {
    const { manager } = setup();
    const draft = await manager.draft({
      ...input,
      trigger: { kind: 'after_reset', profileId: 'P1', delayMs: 0 },
    });
    expect(draft.nextFireAt).toBeNull();
  });
});

describe('validateScheduleRules', () => {
  it('takes the rules the scheduler reads', () => {
    expect(() => {
      validateScheduleRules({
        scenario: 'S1',
        inputs: { a: 1 },
        version_range: '*',
        overlap: 'queue',
        missed_mode: 'skip',
        missed_window: '2h',
        quota_max_delay: 'unlimited',
        os_trigger: 'off',
      });
    }).not.toThrow();
  });

  it('refuses what it cannot take, naming the key', () => {
    const bad = (rules: Record<string, unknown>, text: string): void => {
      expect(() => {
        validateScheduleRules(rules as never);
      }).toThrow(text);
    };
    bad({}, 'rules.scenario');
    bad({ scenario: 'S1', colour: 'blue' }, 'rules.colour');
    bad({ scenario: 'S1', overlap: 'both' }, 'rules.overlap');
    bad({ scenario: 'S1', missed_mode: 'x' }, 'rules.missed_mode');
    bad({ scenario: 'S1', os_trigger: 'x' }, 'rules.os_trigger');
    bad({ scenario: 'S1', missed_window: 'soon' }, 'rules.missed_window');
    bad({ scenario: 'S1', quota_max_delay: 'never' }, 'rules.quota_max_delay');
    bad({ scenario: 'S1', inputs: [1] }, 'rules.inputs');
  });
});

describe('ScheduleManager pause, resume, update, remove', () => {
  async function saved() {
    const world = setup();
    await world.manager.create(input, { confirm: true });
    world.wake.mockClear();
    world.reconcile.mockClear();
    return world;
  }

  it('pauses, emits schedule.paused and wakes; a second pause changes nothing', async () => {
    const { manager, wake, reconcile, types } = await saved();
    expect((await manager.pause('sch1', { source: 'tui' })).state).toBe('paused');
    expect(wake).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(await types()).toEqual(['schedule.created', 'schedule.paused']);
    await manager.pause('SCH1');
    expect(wake).toHaveBeenCalledTimes(1);
    expect(await types()).toEqual(['schedule.created', 'schedule.paused']);
  });

  it('resumes, emits schedule.resumed with the next moment; resuming an active one changes nothing', async () => {
    const { manager, wake, events, types } = await saved();
    await manager.resume('SCH1');
    expect(await types()).toEqual(['schedule.created']);
    await manager.pause('SCH1');
    const resumed = await manager.resume('SCH1', { source: 'mcp' });
    expect(resumed.state).toBe('active');
    expect(wake).toHaveBeenCalledTimes(2);
    const last = (await events()).at(-1);
    expect(last).toMatchObject({
      type: 'schedule.resumed',
      payload: { schedule: 'SCH1', nextFireAt: resumed.nextFireAt, source: 'mcp' },
    });
  });

  it('updates the trigger, says what changed and calculates the moment again', async () => {
    const { manager, wake, events } = await saved();
    const updated = await manager.update('SCH1', {
      trigger: { kind: 'interval', everyMs: HOUR },
      timezone: 'UTC',
    });
    expect(updated.trigger).toEqual({ kind: 'interval', everyMs: HOUR });
    expect(updated.nextFireAt).toBe(START + HOUR);
    expect(wake).toHaveBeenCalledTimes(1);
    expect((await events()).at(-1)).toMatchObject({
      type: 'schedule.updated',
      payload: { schedule: 'SCH1', changed: ['trigger', 'timezone'], nextFireAt: START + HOUR },
    });
  });

  it('writes nothing for an update that changes nothing', async () => {
    const { manager, wake, types } = await saved();
    await manager.update('SCH1', { trigger: cron, timezone: SP, rules: RULES });
    expect(wake).not.toHaveBeenCalled();
    expect(await types()).toEqual(['schedule.created']);
  });

  it('checks the new rules and keeps the old ones when they are bad', async () => {
    const { manager } = await saved();
    await expect(manager.update('SCH1', { rules: { overlap: 'skip' } })).rejects.toThrow(
      InvalidInput,
    );
    expect((await manager.get('SCH1')).rules).toEqual(RULES);
  });

  it('removes, emits schedule.deleted and wakes', async () => {
    const { manager, repository, wake, events } = await saved();
    expect(await manager.remove('SCH1', { source: 'cli' })).toEqual({ removed: 'SCH1' });
    expect(await repository.list()).toEqual([]);
    expect(wake).toHaveBeenCalledTimes(1);
    expect((await events()).at(-1)).toMatchObject({
      type: 'schedule.deleted',
      payload: { schedule: 'SCH1', target: 'nightly', source: 'cli' },
    });
  });

  it('answers NotFound for an unknown schedule, in every door', async () => {
    const { manager } = await saved();
    await expect(manager.get('SCH9')).rejects.toThrow(NotFound);
    await expect(manager.pause('SCH9')).rejects.toThrow(NotFound);
    await expect(manager.resume('SCH9')).rejects.toThrow(NotFound);
    await expect(manager.update('SCH9', { timezone: 'UTC' })).rejects.toThrow(NotFound);
    await expect(manager.remove('SCH9')).rejects.toThrow(NotFound);
  });

  it('keeps a completed schedule as it is: Conflict', async () => {
    const { manager, repository } = await saved();
    await manager.create(
      { ...input, trigger: { kind: 'once', at: START + HOUR } },
      { confirm: true },
    );
    await repository.recompute('SCH2', { after: START + HOUR });
    expect((await manager.get('SCH2')).state).toBe('completed');
    await expect(manager.pause('SCH2')).rejects.toThrow(Conflict);
  });

  it('lists by state and by target', async () => {
    const { manager } = await saved();
    await manager.pause('SCH1');
    await manager.create(
      { ...input, trigger: { kind: 'interval', everyMs: HOUR } },
      { confirm: true },
    );
    expect((await manager.list()).map((item) => item.id)).toEqual(['SCH1', 'SCH2']);
    expect((await manager.list({ state: 'paused' })).map((item) => item.id)).toEqual(['SCH1']);
    expect(await manager.list({ target: 'other' })).toEqual([]);
  });
});

describe('ScheduleManager.runNow', () => {
  it('fires the schedule now and says how many runs started', async () => {
    const { manager, fire } = setup();
    await manager.create(input, { confirm: true });
    expect(await manager.runNow('sch1')).toEqual({ schedule: 'SCH1', started: 1 });
    expect(fire).toHaveBeenCalledWith('SCH1');
  });

  it('says 0 when the moment was skipped', async () => {
    const { manager } = setup({ fire: () => Promise.resolve(0) });
    expect(await manager.runNow('SCH1')).toEqual({ schedule: 'SCH1', started: 0 });
  });

  it('answers NotFound when the scheduler does not know the schedule', async () => {
    const { manager } = setup({ fire: () => Promise.resolve(undefined) });
    await expect(manager.runNow('SCH7')).rejects.toThrow(NotFound);
  });
});

describe('the trigger of the system', () => {
  it('keeps the change and emits schedule.os_trigger_failed when it cannot be rewritten', async () => {
    const { manager, repository, wake, events } = setup({
      reconcile: () => Promise.reject(new Error('no systemd here')),
    });
    const outcome = await manager.create(input, { confirm: true });
    expect(outcome.confirmed).toBe(true);
    expect(await repository.list()).toHaveLength(1);
    expect(wake).toHaveBeenCalledTimes(1);
    expect((await events()).map((event) => event.type)).toEqual([
      'schedule.os_trigger_failed',
      'schedule.created',
    ]);
  });
});
