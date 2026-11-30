// SPDX-License-Identifier: MPL-2.0
// Fase 9b, P15b: the example `daily-headlines` runs by the scheduler (criterion 7 of the acceptance).
// The clock of the scheduler is a FakeClock; the scripts of the task are real processes over a
// server on the loopback address, as in `tasks/examples.test.ts`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  CODE_HOST_REPO,
  exampleHarness,
  fixtureServer,
  rssOf,
  scheduleOver,
  type ExampleHarness,
  type FixtureServer,
} from '../tasks/examples.test-support.js';

const harnesses: ExampleHarness[] = [];
const servers: FixtureServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
});

const SUMMARY = {
  title: 'The day in one line',
  sections: [
    {
      heading: 'Morning',
      summary: 'Bravo and Alpha.',
      links: ['https://one.example.invalid/bravo'],
    },
  ],
};

describeWithLauncher('daily-headlines by the scheduler', () => {
  it('runs as run-<task>-<n>, with its folder, its artifact and the events of both sides', async () => {
    const harness = await exampleHarness();
    harnesses.push(harness);
    const server = await fixtureServer({
      '/one.xml': {
        type: 'application/rss+xml',
        body: rssOf('Portal One', [
          {
            title: 'Alpha story',
            link: 'https://one.example.invalid/alpha',
            published: 'Mon, 02 Nov 2026 08:00:00 GMT',
          },
          {
            title: 'Bravo story',
            link: 'https://one.example.invalid/bravo',
            published: 'Mon, 02 Nov 2026 09:00:00 GMT',
          },
        ]),
      },
    });
    servers.push(server);
    const { taskId } = await harness.makeTask('daily-headlines');
    harness.port.answer('summarize', { result: SUMMARY });

    const { repository, scheduler, manager } = scheduleOver(harness);
    // The schedule is made by the manager: a task as the target, no `rules.scenario`.
    const created = await manager.create(
      {
        target: taskId,
        trigger: { kind: 'cron', expression: '0 6 * * *' },
        timezone: 'UTC',
        rules: {
          inputs: { sources: [`${server.origin}/one.xml`], max_items: 3, edition: '2026-11-29' },
        },
      },
      { confirm: true },
    );
    const scheduleId = created.schedule?.id ?? '';
    const record = await repository.get(scheduleId);
    const clock = harness.world.clock;
    await clock.advance((record?.nextFireAt ?? 0) - clock.now());

    expect(await scheduler.tick()).toBe(1);
    const [fired] = await repository.listRuns({ scheduleId });
    expect(fired).toMatchObject({ state: 'fired', workflowRunId: `run-${taskId}-1` });

    // The run is the one of the task service: the folder, the record and `task.run.started`.
    await harness.runtime.idle();
    const settled = await harness.service.settle(taskId, 1);
    expect(settled).toMatchObject({ status: 'done', artifact: { path: 'report.html' } });
    const page = await readFile(join(harness.files.runFolder(taskId, 1), 'report.html'), 'utf8');
    expect(page).toContain('The day in one line');
    expect(harness.tools.codeHost.host.pullRequests()).toMatchObject([
      { headBranch: 'headlines/2026-11-29', title: 'Headlines of 2026-11-29' },
    ]);
    expect(CODE_HOST_REPO).toBeTruthy();
    expect(harness.tools.mail.outbox).toHaveLength(1);

    // The next look closes the row of the schedule with the id of the task run.
    await scheduler.tick();
    const [closed] = await repository.listRuns({ scheduleId });
    expect(closed).toMatchObject({ state: 'finished', workflowRunId: `run-${taskId}-1` });
    const events = await harness.world.store.events.readFrom(0, 20_000);
    const types = events.map((event) => event.type);
    for (const type of [
      'schedule.created',
      'schedule.fired',
      'schedule.run_started',
      'task.run.started',
      'task.run.finished',
      'schedule.run_finished',
    ]) {
      expect(types).toContain(type);
    }
    const finished = events.find((event) => event.type === 'schedule.run_finished');
    expect(finished?.payload).toMatchObject({
      schedule: scheduleId,
      workflowRun: `run-${taskId}-1`,
    });
  });
});
