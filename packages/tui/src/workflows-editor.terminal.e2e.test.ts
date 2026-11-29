// SPDX-License-Identifier: MPL-2.0
// ot-ci: no-cross (the job `tui-terminal` runs it on the three systems)
import type { TuiTest } from '@microsoft/tui-test';
import type { ApiWorkflowVersion } from '@otheater/protocol';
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
 * The editor of workflows of the TUI in a real terminal, against a real daemon with the fake agent
 * (Phase 11b, extra 1 of the closing, decided by the owner on 2026-11-28): the tab Workflows opens
 * on F7, a new definition is checked while it is typed (an invalid text shows the error where it
 * is, a valid one passes), the first version is saved, the editor of that saved version opens, a
 * new version is saved and activated, and the API of the daemon, asked afterwards by the client,
 * says the active version changed. The daemon is the one that was up since the start of the test,
 * never restarted. `workflows-tab.integration.test.tsx` covers the same in both languages with an
 * emulated screen; here it is the compiled binary, a pseudo-terminal and the keys of a person.
 */

const TEST_TIMEOUT = 120_000;
/** Wide, so the panel of the tab is not cut and the messages fit on one line. */
const SIZE = { columns: 240, rows: 60 } as const;
const ID = 'my-workflow';

const skipReason = terminalUnavailable();
const backends = skipReason === undefined ? terminalBackendsOf() : [];

if (skipReason !== undefined) {
  describe(`the editor of workflows in a real terminal (skipped: ${skipReason})`, () => {
    (REQUIRE_PTY ? it : it.skip)('can run here', () => {
      throw new Error(`The tests of the TUI in a real terminal cannot run: ${skipReason}`);
    });
  });
}

/** The text of the screen, whole. */
async function screen(term: TuiTest): Promise<string> {
  return term.text();
}

/** Presses `key` `times` times, one after the other. */
async function pressTimes(term: TuiTest, key: string, times: number): Promise<void> {
  for (let n = 0; n < times; n += 1) await term.press(key);
}

/** The cursor to the first line of the text (a page up is a plain key on the three systems). */
async function toTop(term: TuiTest): Promise<void> {
  await pressTimes(term, 'PageUp', 3);
}

/**
 * The editor says `valid` (and no error). The word is looked up as a whole, so `invalid` and
 * `validated` do not count.
 */
async function expectValid(term: TuiTest): Promise<void> {
  await waitUntil('the editor says valid', async () => /\bvalid\b/u.test(await screen(term)));
  expect(await screen(term)).not.toMatch(/\b\d+ errors?\b/u);
}

/** What the library of the daemon holds for the workflow, by the typed client, as `version:state`. */
async function versionsOf(chat: ChatDaemon): Promise<string[]> {
  const online = await chat.connector.connect();
  if (online.kind !== 'online') throw new Error('the daemon is not online');
  try {
    const page = await online.daemon.stores.client.listWorkflows({ limit: 200 });
    return page.items
      .filter((entry: ApiWorkflowVersion) => entry.workflowId === ID)
      .map((entry) => `${entry.version}:${entry.state}`)
      .sort();
  } finally {
    online.daemon.close();
  }
}

describe.each(backends)('the editor of workflows in a real terminal (%s)', (backend) => {
  let chat: ChatDaemon | undefined;

  beforeEach(async () => {
    chat = await startTerminalDaemon();
  }, TEST_TIMEOUT);

  afterEach(async () => {
    await chat?.dispose();
    chat = undefined;
  }, 60_000);

  it(
    'checks while typing, saves a version, edits it, saves a new one and activates it, with no restart',
    async () => {
      if (chat === undefined) throw new Error('the daemon is not up');
      const up = chat;
      const daemon = up.daemon;
      expect(await versionsOf(up)).toEqual([]);

      await withTui(
        { backend, dataDir: up.dataDir, name: 'workflows-editor-e2e', ...SIZE },
        async ({ term }) => {
          await term.getByText('Side bar').expect();
          await term.waitIdle();

          // The tab Workflows: the library the daemon holds (the ready-made workflows).
          await term.press('F7');
          await term.getByText('Library').expect();

          // A new definition: the template is valid as it comes.
          await term.type('n');
          await term.getByText('New workflow').expect();
          await term.getByText(`id: ${ID}`).expect();
          await expectValid(term);

          // An invalid text: the edge points to a node that does not exist, and the screen says
          // where (line 9, column 5, with the path), while the daemon is not asked anything.
          await toTop(term);
          await pressTimes(term, 'Down', 8);
          await term.press('End');
          await pressTimes(term, 'Backspace', 'done'.length);
          await term.type('nowhere');
          await term.getByText('1 error').expect();
          await term.getByText('9:5').expect();
          await term.getByText('edges[0]').expect();
          expect(await versionsOf(up)).toEqual([]);

          // Saving it is refused here, and nothing reaches the library.
          await term.press('Ctrl+S');
          await term.getByText('Not saved: 1 error in the text.').expect();
          expect(await versionsOf(up)).toEqual([]);

          // Corrected (the refused save moved the cursor to the problem, so the line is found again
          // from the top), it passes, and the first version of a workflow is born active.
          await toTop(term);
          await pressTimes(term, 'Down', 8);
          await term.press('End');
          await pressTimes(term, 'Backspace', 'nowhere'.length);
          await term.type('done');
          await term.getByText('1 error').expect({ not: true });
          await expectValid(term);
          await term.press('Ctrl+S');
          await term.getByText(`Saved ${ID} 0.1.0`).expect();
          expect(await versionsOf(up)).toEqual(['0.1.0:active']);

          // Leaves the editor (nothing unsaved) and opens the saved version from the list: the
          // cursor walks down the library until the detail says the version is one of the person's.
          await term.press('Escape');
          await term.getByText('Library').expect();
          await waitUntil('the saved version in the list', async () =>
            new RegExp(`${ID}\\s+0\\.1\\.0\\s+active`, 'u').test(await screen(term)),
          );
          await waitUntil(
            'the cursor on the saved version',
            async () => {
              if ((await screen(term)).includes('Origin: yours')) return true;
              await term.press('j');
              await term.waitIdle();
              return false;
            },
            30_000,
          );
          await term.type('e');
          // The editor of a saved version shows the text of its definition (without the comments).
          await term.getByText(`${ID} 0.1.0`).expect();
          await term.getByText('version: 0.1.0').expect();
          await expectValid(term);

          // A new version: the version in the text changes, and the daemon is asked to save it and
          // activate it, after the question of the tab.
          await toTop(term);
          await term.press('Down');
          await term.press('End');
          await pressTimes(term, 'Backspace', '0.1.0'.length);
          await term.type('0.2.0');
          await term.getByText('version: 0.2.0').expect();
          await expectValid(term);
          await term.press('Ctrl+G');
          await term.getByText(`Save and activate ${ID} 0.2.0?`).expect();
          await term.type('y');
          await term.getByText(`${ID} 0.2.0 is now the active version.`).expect();
          // `workflows.running_on_change` of the daemon is `pin` by default (N295).
          await term
            .getByText('The runs in progress stay in the version they were born in')
            .expect();
        },
      );

      // The daemon of the start of the test answered all this, and now says the active one moved.
      expect(up.daemon).toBe(daemon);
      expect(await versionsOf(up)).toEqual(['0.1.0:inactive', '0.2.0:active']);
      const changes = (await up.events()).filter(
        (event) => event.type === 'workflow.library.changed',
      );
      expect(changes.length).toBeGreaterThanOrEqual(3);
    },
    TEST_TIMEOUT,
  );
});
