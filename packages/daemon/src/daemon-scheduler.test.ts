// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import {
  FakeClock,
  FakeIssueTracker,
  FakeProcessLauncher,
  FakeSessionTransport,
  InMemorySecretVault,
  InMemoryStore,
} from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';
import { startDaemon, type DaemonHandle } from './daemon.js';
import { createSilentLogger } from './logger.js';
import { dataPaths } from './paths.js';
import { FakeOsTrigger } from './scheduler/os-trigger/fake-trigger.js';
import { ScheduleRepository } from './scheduler/schedule-repository.js';
import { makeTempDataDir } from './test-helpers.js';

/**
 * Phase 9b, P6: the scheduler in the composition of the daemon. Only fakes: the clock, the store,
 * the launcher and the trigger of the system answer from memory, so nothing reaches the timers of
 * the machine and no workflow runs (the schedule is far ahead of the fake clock).
 */

const MANUAL = 'backup:\n  when: manual\n';
const HOUR = 3_600_000;

interface Rig {
  readonly daemon: DaemonHandle;
  readonly clock: FakeClock;
  readonly trigger: FakeOsTrigger;
  readonly token: string;
  dispose(): Promise<void>;
}

async function start(options: { schedule: boolean; withTrigger: boolean }): Promise<Rig> {
  const tmp = await makeTempDataDir();
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  if (options.schedule) {
    await new ScheduleRepository({ store, clock }).create({
      target: 'play',
      spec: { kind: 'once', at: clock.now() + 5 * HOUR },
      timezone: 'UTC',
    });
  }
  const trigger = new FakeOsTrigger();
  const daemon = await startDaemon({
    dataDir: tmp.dir,
    config: parseConfig(MANUAL),
    overrides: {
      clock,
      store,
      vault: new InMemorySecretVault(),
      launcher: new FakeProcessLauncher(),
      transport: new FakeSessionTransport(),
      issueTracker: new FakeIssueTracker({ clock }),
    },
    ...(options.withTrigger
      ? { osTrigger: trigger, otLauncher: { node: '/opt/ot/node', entry: '/opt/ot/cli.js' } }
      : {}),
    logger: createSilentLogger(),
    version: '0.0.0-test',
  });
  const token = (await readFile(dataPaths(tmp.dir).apiToken, 'utf8')).trim();
  return {
    daemon,
    clock,
    trigger,
    token,
    dispose: async () => {
      await daemon.stop();
      await tmp.dispose();
    },
  };
}

function fire(rig: Rig, body: string): Promise<Response> {
  return fetch(`${rig.daemon.api.url}/v1/schedules/fire`, {
    method: 'POST',
    headers: { authorization: `Bearer ${rig.token}`, 'content-type': 'application/json' },
    body,
  });
}

describe('the daemon runs the scheduler (P6)', () => {
  it('writes the wake-up trigger of the system for the next moment when it starts', async () => {
    const rig = await start({ schedule: true, withTrigger: true });
    try {
      const spec = rig.trigger.specs.get('next');
      expect(spec).toBeDefined();
      expect(spec?.command.args).toContain('run');
      expect(spec?.command.command).toBe('/opt/ot/node');
    } finally {
      await rig.dispose();
    }
  });

  it('touches no timer of the system when none was handed in', async () => {
    const rig = await start({ schedule: true, withTrigger: false });
    try {
      expect(rig.trigger.calls).toEqual([]);
    } finally {
      await rig.dispose();
    }
  });

  it('answers the fire route: nothing due fires 0, an unknown schedule is a 404', async () => {
    const rig = await start({ schedule: true, withTrigger: false });
    try {
      const due = await fire(rig, '{}');
      expect(due.status).toBe(200);
      expect(await due.json()).toEqual({ fired: 0 });
      expect((await fire(rig, '{"task":"SCH99"}')).status).toBe(404);
    } finally {
      await rig.dispose();
    }
  });

  it('stops its loop with the daemon: no sleep is left on the clock', async () => {
    const rig = await start({ schedule: true, withTrigger: false });
    try {
      await rig.daemon.stop();
      expect(rig.clock.pendingSleeps).toBe(0);
    } finally {
      await rig.dispose();
    }
  });
});
