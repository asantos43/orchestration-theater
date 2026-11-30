// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- the answers of the API are read as loose JSON */
import { afterEach, describe, expect, it } from 'vitest';
import { closeRigs, makeRig, type Rig } from './schedules.test-support.js';

afterEach(closeRigs);

const HOUR = 3_600_000;
const SP = 'America/Sao_Paulo';

/** The routes of the schedules (Phase 9b, P10) over the real HTTP server (`schedules.test-support.ts`). */

const body = {
  target: 'nightly',
  trigger: { kind: 'cron', expression: '0 9 * * *' },
  timezone: SP,
  rules: { scenario: 'S1' },
};

const eventTypes = async (rig: Rig): Promise<string[]> =>
  (await rig.store.events.readFrom(0, 100)).map((event) => event.type);

describe('the schedules over REST', () => {
  it('answers a draft with no confirm and writes nothing', async () => {
    const rig = await makeRig();
    const draft = await rig.call('POST', '/v1/schedules', body);
    expect(draft.status).toBe(200);
    expect(draft.json).toMatchObject({
      confirmed: false,
      draft: { target: 'nightly', state: 'active', timezone: SP },
    });
    expect(draft.json.draft.nextFireAt).toBe(Date.parse('2026-05-11T12:00:00Z'));
    expect(draft.json.schedule).toBeUndefined();
    expect((await rig.call('GET', '/v1/schedules')).json.items).toEqual([]);
    expect(await eventTypes(rig)).toEqual([]);
    expect(rig.wake).not.toHaveBeenCalled();
  });

  it('saves with confirm, wakes the scheduler and emits schedule.created', async () => {
    const rig = await makeRig();
    const saved = await rig.call('POST', '/v1/schedules', { ...body, confirm: true });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({
      confirmed: true,
      schedule: { id: 'SCH1', state: 'active', target: 'nightly' },
    });
    expect(rig.wake).toHaveBeenCalledTimes(1);
    expect(await eventTypes(rig)).toEqual(['schedule.created']);
    const listed = await rig.call('GET', '/v1/schedules');
    expect(listed.json.items.map((item: any) => item.id)).toEqual(['SCH1']);
    const one = await rig.call('GET', '/v1/schedules/SCH1');
    expect(one.json.schedule).toMatchObject({ id: 'SCH1', trigger: body.trigger });
  });

  it('refuses an unknown workflow, a bad rule and a bad zone with 400', async () => {
    const rig = await makeRig();
    const ghost = await rig.call('POST', '/v1/schedules', { ...body, target: 'ghost' });
    expect(ghost.status).toBe(400);
    expect(ghost.json.error.code).toBe('invalid_input');
    const noScenario = await rig.call('POST', '/v1/schedules', { ...body, rules: {} });
    expect(noScenario.status).toBe(400);
    expect(noScenario.json.error.message).toMatch(/rules\.scenario/);
    const zone = await rig.call('POST', '/v1/schedules', { ...body, timezone: 'Mars/Olympus' });
    expect(zone.status).toBe(400);
    expect((await rig.call('GET', '/v1/schedules')).json.items).toEqual([]);
  });

  it('pauses, resumes, updates and removes, with an event for each', async () => {
    const rig = await makeRig();
    await rig.call('POST', '/v1/schedules', { ...body, confirm: true });
    const paused = await rig.call('POST', '/v1/schedules/SCH1/pause');
    expect(paused.json.schedule.state).toBe('paused');
    const paused2 = await rig.call('GET', '/v1/schedules?state=paused');
    expect(paused2.json.items.map((item: any) => item.id)).toEqual(['SCH1']);
    const resumed = await rig.call('POST', '/v1/schedules/SCH1/resume');
    expect(resumed.json.schedule.state).toBe('active');
    const updated = await rig.call('PATCH', '/v1/schedules/SCH1', {
      trigger: { kind: 'interval', everyMs: HOUR },
    });
    expect(updated.json.schedule.trigger).toEqual({ kind: 'interval', everyMs: HOUR });
    const removed = await rig.call('DELETE', '/v1/schedules/SCH1');
    expect(removed.json).toEqual({ removed: 'SCH1' });
    expect((await rig.call('GET', '/v1/schedules/SCH1')).status).toBe(404);
    expect(await eventTypes(rig)).toEqual([
      'schedule.created',
      'schedule.paused',
      'schedule.resumed',
      'schedule.updated',
      'schedule.deleted',
    ]);
    expect(rig.wake).toHaveBeenCalledTimes(5);
  });

  it('refuses an empty update with 400 and an unknown schedule with 404', async () => {
    const rig = await makeRig();
    await rig.call('POST', '/v1/schedules', { ...body, confirm: true });
    expect((await rig.call('PATCH', '/v1/schedules/SCH1', {})).status).toBe(400);
    expect((await rig.call('POST', '/v1/schedules/SCH9/pause')).status).toBe(404);
    expect((await rig.call('POST', '/v1/schedules/SCH9/resume')).status).toBe(404);
    expect((await rig.call('DELETE', '/v1/schedules/SCH9')).status).toBe(404);
    expect((await rig.call('GET', '/v1/schedules/not-an-id')).status).toBe(400);
  });

  it('fires a schedule now', async () => {
    const rig = await makeRig();
    await rig.call('POST', '/v1/schedules', { ...body, confirm: true });
    const run = await rig.call('POST', '/v1/schedules/SCH1/run');
    expect(run.status).toBe(200);
    expect(run.json).toEqual({ schedule: 'SCH1', started: 1 });
    expect(rig.fire).toHaveBeenCalledWith('SCH1');
    expect((await rig.call('POST', '/v1/schedules/SCH404/run')).status).toBe(404);
  });

  it('lists the history of one schedule, newest moment first, by state and by page', async () => {
    const rig = await makeRig();
    await rig.call('POST', '/v1/schedules', { ...body, confirm: true });
    await rig.call('POST', '/v1/schedules', { ...body, confirm: true });
    const times = [1_000, 3_000, 2_000];
    for (const scheduledFor of times) {
      await rig.store.scheduleRuns.create({
        scheduleId: 'SCH1',
        scheduledFor,
        state: scheduledFor === 2_000 ? 'failed' : 'skipped',
        reason: scheduledFor === 2_000 ? 'boom' : 'paused',
      });
    }
    await rig.store.scheduleRuns.create({
      scheduleId: 'SCH2',
      scheduledFor: 9_000,
      state: 'missed',
    });

    const all = await rig.call('GET', '/v1/schedules/SCH1/runs');
    expect(all.status).toBe(200);
    expect(all.json.items.map((item: any) => item.scheduledFor)).toEqual([3_000, 2_000, 1_000]);
    expect(all.json.items[0]).toMatchObject({
      scheduleId: 'SCH1',
      state: 'skipped',
      reason: 'paused',
      firedAt: null,
      workflowRunId: null,
    });
    expect(all.json.nextCursor).toBeNull();

    const failed = await rig.call('GET', '/v1/schedules/SCH1/runs?state=failed');
    expect(failed.json.items.map((item: any) => item.reason)).toEqual(['boom']);

    const first = await rig.call('GET', '/v1/schedules/SCH1/runs?limit=2');
    expect(first.json.items).toHaveLength(2);
    expect(first.json.nextCursor).not.toBeNull();
    const second = await rig.call(
      'GET',
      `/v1/schedules/SCH1/runs?limit=2&after=${first.json.nextCursor as string}`,
    );
    expect(second.json.items.map((item: any) => item.scheduledFor)).toEqual([1_000]);
    expect(second.json.nextCursor).toBeNull();

    expect((await rig.call('GET', '/v1/schedules/SCH99/runs')).status).toBe(404);
    expect((await rig.call('GET', '/v1/schedules/SCH1/runs?state=bogus')).status).toBe(400);
  });

  it('answers 503 when the daemon composes no scheduler', async () => {
    const rig = await makeRig({ bare: true });
    for (const [method, path] of [
      ['GET', '/v1/schedules'],
      ['GET', '/v1/schedules/SCH1'],
      ['GET', '/v1/schedules/SCH1/runs'],
      ['POST', '/v1/schedules/SCH1/pause'],
      ['POST', '/v1/schedules/SCH1/run'],
    ] as const) {
      const answer = await rig.call(method, path);
      expect(answer.status, `${method} ${path}`).toBe(503);
      expect(answer.json.error.code).toBe('unavailable');
    }
    expect((await rig.call('POST', '/v1/schedules', body)).status).toBe(503);
  });
});
