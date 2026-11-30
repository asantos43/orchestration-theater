// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupApps, renderApp, type RenderedApp } from '../ink.test-support.js';
import { startTuiTestDaemon, type TuiTestDaemon } from '../test-daemon.test-support.js';

/**
 * The tab Agenda against a real daemon of this process (P12 of Phase 9b): the list, the history and
 * the pause, resume and run now travel the real `/v1/schedules` routes, and what the screen shows
 * is what the daemon answered. Nothing real runs (N57): in-memory store, clock and vault, no client
 * found, loopback only. The task is created through the client, the way `ot schedule add` does, and
 * the "run now" is made on a paused task, so the moment only leaves a record in the history (a
 * running one would start a workflow, which has no Executor here). The acceptance of the step: list
 * a task, pause it, run it now (and see the record in the history) and resume it, in both languages.
 */

vi.setConfig({ testTimeout: 60_000 });

const daemons: TuiTestDaemon[] = [];

async function startDaemon(): Promise<TuiTestDaemon> {
  const clock = new FakeClock();
  const daemon = await startTuiTestDaemon({
    clock,
    store: new InMemoryStore({ clock }),
    vault: new InMemorySecretVault(),
  });
  daemons.push(daemon);
  return daemon;
}

afterEach(async () => {
  cleanupApps();
  for (const daemon of daemons.splice(0)) await daemon.dispose();
});

const F9 = '\x1b[20~';

async function key(app: RenderedApp, sequence: string): Promise<string> {
  app.press(sequence);
  return app.settle();
}

async function waitUntil(check: () => boolean, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timeout waiting for the condition');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const LANGUAGES = [
  {
    name: 'en',
    locale: 'en_US.UTF-8',
    ready: 'SCENARIOS',
    empty: 'No scheduled task.',
    row: /pr-review\s+active\s+next \d{4}-\d\d-\d\d \d\d:\d\d\s+never ran/,
    pauseAsk: 'Pause pr-review?',
    yes: 'y',
    paused: 'pr-review paused.',
    pausedRow: /pr-review\s+paused\s+next not firing/,
    runAsk: 'Run pr-review now?',
    notStarted: 'pr-review did not start a run: see the history.',
    history: /skipped\s+\(the schedule is paused\)/,
    resumed: 'pr-review resumed.',
    resumedRow: /pr-review\s+active\s+next \d{4}/,
    lastRow: /last skipped \d{4}/,
  },
  {
    name: 'pt-BR',
    locale: 'pt_BR.UTF-8',
    ready: 'CENÁRIOS',
    empty: 'Nenhuma tarefa agendada.',
    row: /pr-review\s+ativa\s+próxima \d{4}-\d\d-\d\d \d\d:\d\d\s+nunca rodou/,
    pauseAsk: 'Pausar pr-review?',
    yes: 's',
    paused: 'pr-review pausada.',
    pausedRow: /pr-review\s+pausada\s+próxima não dispara/,
    runAsk: 'Rodar pr-review agora?',
    notStarted: 'pr-review não começou uma execução: veja o histórico.',
    history: /pulada\s+\(the schedule is paused\)/,
    resumed: 'pr-review retomada.',
    resumedRow: /pr-review\s+ativa\s+próxima \d{4}/,
    lastRow: /última pulada \d{4}/,
  },
] as const;

interface DaemonSchedule {
  readonly id: string;
  readonly state: string;
}

/** What the daemon says about the schedules, through the same client the screen uses. */
async function daemonSchedules(daemon: TuiTestDaemon): Promise<DaemonSchedule[]> {
  const connected = await daemon.connector.connect();
  if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
  try {
    const { items } = await connected.daemon.client.listSchedules();
    return items.map(({ id, state }) => ({ id, state }));
  } finally {
    connected.daemon.close();
  }
}

/** Creates the schedule the way `ot schedule add` does (a draft first is not needed here). */
async function createTask(daemon: TuiTestDaemon): Promise<void> {
  const connected = await daemon.connector.connect();
  if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
  try {
    const result = await connected.daemon.client.createSchedule(
      {
        target: 'pr-review',
        trigger: { kind: 'cron', expression: '0 9 * * *' },
        timezone: 'America/Sao_Paulo',
        rules: { scenario: 'S1' },
        confirm: true,
      },
      { idempotencyKey: randomUUID() },
    );
    if (!result.confirmed || result.schedule === undefined) {
      throw new Error('the schedule was not saved');
    }
  } finally {
    connected.daemon.close();
  }
}

describe('the tab Agenda, with a daemon', () => {
  for (const language of LANGUAGES) {
    it(`lists a task, pauses it, runs it now and resumes it, with its history (${language.name})`, async () => {
      const daemon = await startDaemon();
      const app = await renderApp({
        connector: daemon.connector,
        size: { columns: 260, rows: 60 },
        systemLocale: language.locale,
      });
      await app.waitForText(language.ready);
      app.press(F9);
      await app.waitForText(language.empty);

      // A task made in the terminal shows up (by its event; the other test is about that, so this
      // one also asks for a new read in case the event comes late).
      await createTask(daemon);
      await key(app, 'r');
      await waitUntil(() => language.row.test(app.frame()));
      expect(app.frame()).toContain('Workflow: pr-review');
      expect((await daemonSchedules(daemon)).map((task) => task.state)).toEqual(['active']);

      // Pause: the question, then the answer. Nothing happens before it.
      await key(app, 'p');
      await app.waitForText(language.pauseAsk);
      expect((await daemonSchedules(daemon)).map((task) => task.state)).toEqual(['active']);
      await key(app, language.yes);
      await app.waitForText(language.paused);
      await waitUntil(() => language.pausedRow.test(app.frame()));
      expect((await daemonSchedules(daemon)).map((task) => task.state)).toEqual(['paused']);

      // Run now on a paused task: the daemon starts nothing and leaves a record in the history.
      await key(app, 'n');
      await app.waitForText(language.runAsk);
      await key(app, language.yes);
      await app.waitForText(language.notStarted);
      await waitUntil(() => language.history.test(app.frame()));
      await waitUntil(() => language.lastRow.test(app.frame()));

      // Resume: no question.
      await key(app, 'e');
      await app.waitForText(language.resumed);
      await waitUntil(() => language.resumedRow.test(app.frame()));
      expect((await daemonSchedules(daemon)).map((task) => task.state)).toEqual(['active']);
    });
  }

  it('shows a change made by another client without a key press', async () => {
    const daemon = await startDaemon();
    await createTask(daemon);
    const app = await renderApp({
      connector: daemon.connector,
      size: { columns: 260, rows: 60 },
    });
    await app.waitForText('SCENARIOS');
    app.press(F9);
    await app.waitForText('pr-review');
    await waitUntil(() => /pr-review\s+active/.test(app.frame()));
    const connected = await daemon.connector.connect();
    if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
    try {
      const [task] = (await connected.daemon.client.listSchedules()).items;
      if (task === undefined) throw new Error('no task');
      await connected.daemon.client.pauseSchedule(task.id, { idempotencyKey: randomUUID() });
    } finally {
      connected.daemon.close();
    }
    await waitUntil(() => /pr-review\s+paused/.test(app.frame()));
  });
});
