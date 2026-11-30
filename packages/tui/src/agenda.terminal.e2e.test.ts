// SPDX-License-Identifier: MPL-2.0
// ot-ci: no-cross (the job `tui-terminal` runs it on the three systems)
import { randomUUID } from 'node:crypto';
import type { TuiTest } from '@microsoft/tui-test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitUntil, type ChatDaemon } from './chat/fake-agent.test-support.js';
import {
  REQUIRE_PTY,
  startTerminalDaemon,
  terminalBackendsOf,
  terminalUnavailable,
  withTui,
} from './terminal.test-support.js';

/**
 * The tab Agenda of the TUI in a real terminal, against a real daemon with the fake agent (P12 of
 * Phase 9b): the tab opens on F9, lists a task made through the client (as `ot schedule add` does),
 * pauses it after the question, runs it now (a paused task, so the moment only leaves a record and
 * no workflow starts) and resumes it, and the API of the daemon, asked afterwards by the client,
 * says what each step did. The clock of the daemon is frozen, so no moment of the task fires.
 * `agenda-tab.integration.test.tsx` covers the same in both languages with an emulated screen; here
 * it is the compiled binary, a pseudo-terminal and the keys of a person. Every wait is for a text
 * of the screen or a state of the daemon, never for a fixed time. Nothing real runs.
 */

const TEST_TIMEOUT = 120_000;
/** Wide, so the panel of the tab is not cut and the messages fit on one line. */
const SIZE = { columns: 240, rows: 60 } as const;
const TARGET = 'pr-review';

const skipReason = terminalUnavailable();
const backends = skipReason === undefined ? terminalBackendsOf() : [];

if (skipReason !== undefined) {
  describe(`the tab Agenda in a real terminal (skipped: ${skipReason})`, () => {
    (REQUIRE_PTY ? it : it.skip)('can run here', () => {
      throw new Error(`The tests of the TUI in a real terminal cannot run: ${skipReason}`);
    });
  });
}

/** The text of the screen, whole. */
async function screen(term: TuiTest): Promise<string> {
  return term.text();
}

/** Waits until the screen matches the pattern. */
async function screenMatches(term: TuiTest, what: string, pattern: RegExp): Promise<void> {
  await waitUntil(what, async () => pattern.test(await screen(term)));
}

/** Creates the schedule the way `ot schedule add` does. */
async function createTask(chat: ChatDaemon): Promise<void> {
  const online = await chat.connector.connect();
  if (online.kind !== 'online') throw new Error('the daemon is not online');
  try {
    const result = await online.daemon.client.createSchedule(
      {
        target: TARGET,
        trigger: { kind: 'cron', expression: '0 9 * * *' },
        timezone: 'America/Sao_Paulo',
        rules: { scenario: 'S1' },
        confirm: true,
      },
      { idempotencyKey: randomUUID() },
    );
    if (!result.confirmed) throw new Error('the schedule was not saved');
  } finally {
    online.daemon.close();
  }
}

/** What the daemon holds for the schedules, as `state` of each. */
async function statesOf(chat: ChatDaemon): Promise<string[]> {
  const online = await chat.connector.connect();
  if (online.kind !== 'online') throw new Error('the daemon is not online');
  try {
    const { items } = await online.daemon.client.listSchedules();
    return items.map((schedule) => schedule.state);
  } finally {
    online.daemon.close();
  }
}

describe.each(backends)('the tab Agenda in a real terminal (%s)', (backend) => {
  let chat: ChatDaemon | undefined;

  beforeEach(async () => {
    chat = await startTerminalDaemon();
  }, TEST_TIMEOUT);

  afterEach(async () => {
    await chat?.dispose();
    chat = undefined;
  }, 60_000);

  it(
    'lists a task, pauses it after the question, runs it now and resumes it, with no restart',
    async () => {
      if (chat === undefined) throw new Error('the test is not set up');
      const up = chat;
      const daemon = up.daemon;
      expect(await statesOf(up)).toEqual([]);

      await withTui(
        { backend, dataDir: up.dataDir, name: 'agenda-e2e', ...SIZE },
        async ({ term }) => {
          await term.getByText('Side bar').expect();
          await term.waitIdle();

          // The tab Agenda: nothing scheduled yet.
          await term.press('F9');
          await term.getByText('No scheduled task.').expect();

          // A task made in the terminal shows up (the tab reads again on its event, and on R).
          await createTask(up);
          await term.type('r');
          await screenMatches(
            term,
            'the task in the list',
            new RegExp(
              `${TARGET}\\s+active\\s+next \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\\s+never ran`,
              'u',
            ),
          );
          await term.getByText(`Workflow: ${TARGET}`).expect();
          await term.getByText('No moment recorded yet.').expect();

          // Pause: the question first, and nothing is paused until the answer.
          await term.type('p');
          await term.getByText(`Pause ${TARGET}?`).expect();
          expect(await statesOf(up)).toEqual(['active']);
          await term.type('y');
          await term.getByText(`${TARGET} paused.`).expect();
          await screenMatches(
            term,
            'the paused task',
            new RegExp(`${TARGET}\\s+paused\\s+next not firing`, 'u'),
          );
          expect(await statesOf(up)).toEqual(['paused']);

          // Run now on the paused task: nothing starts, and the history gets the record.
          await term.type('n');
          await term.getByText(`Run ${TARGET} now?`).expect();
          await term.type('y');
          await term.getByText(`${TARGET} did not start a run: see the history.`).expect();
          await screenMatches(
            term,
            'the skipped moment in the history',
            /skipped\s+\(the schedule is paused\)/u,
          );

          // Resume: no question.
          await term.type('e');
          await term.getByText(`${TARGET} resumed.`).expect();
          await screenMatches(
            term,
            'the active task',
            new RegExp(`${TARGET}\\s+active\\s+next \\d{4}`, 'u'),
          );
          expect(await statesOf(up)).toEqual(['active']);
        },
      );

      // The daemon of the start of the test answered all this, and its log has the three changes.
      expect(up.daemon).toBe(daemon);
      const kinds = (await up.events())
        .map((event) => event.type)
        .filter((type) => type.startsWith('schedule.'));
      expect(kinds).toEqual(
        expect.arrayContaining([
          'schedule.created',
          'schedule.paused',
          'schedule.skipped',
          'schedule.resumed',
        ]),
      );
    },
    TEST_TIMEOUT,
  );
});
