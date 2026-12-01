// SPDX-License-Identifier: MPL-2.0
// ot-ci: no-cross (the job `tui-terminal` runs it on the three systems)
import { join } from 'node:path';
import type { TuiTest } from '@microsoft/tui-test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitUntil, type ChatDaemon } from './chat/fake-agent.test-support.js';
import { removeRoot, tempRoot, writeTestBundle } from './bundles/bundle-folder.test-support.js';
import {
  REQUIRE_PTY,
  startTerminalDaemon,
  terminalBackendsOf,
  terminalUnavailable,
  withTui,
} from './terminal.test-support.js';

/**
 * The tab Bundles of the TUI in a real terminal, against a real daemon with the fake agent (P14 of
 * Phase 11c): the tab opens on F8, a local test bundle is installed after the full preview and the
 * approval of the warning (it is not signed), turned off and on, updated to a new version and
 * removed, and the API of the daemon, asked afterwards by the client, says what each step did. The
 * daemon is the one that was up since the start of the test, never restarted.
 * `bundles-tab.integration.test.tsx` covers the same in both languages with an emulated screen;
 * here it is the compiled binary, a pseudo-terminal and the keys of a person. Nothing real runs: a
 * temporary folder for the bundle, the fake agent, no network, no keychain.
 */

const TEST_TIMEOUT = 120_000;
/** Wide, so the panel of the tab is not cut and the messages fit on one line. */
const SIZE = { columns: 240, rows: 60 } as const;
const ID = 'ib';

const skipReason = terminalUnavailable();
const backends = skipReason === undefined ? terminalBackendsOf() : [];

if (skipReason !== undefined) {
  describe(`the tab Bundles in a real terminal (skipped: ${skipReason})`, () => {
    (REQUIRE_PTY ? it : it.skip)('can run here', () => {
      throw new Error(`The tests of the TUI in a real terminal cannot run: ${skipReason}`);
    });
  });
}

/** The text of the screen, whole. */
async function screen(term: TuiTest): Promise<string> {
  return term.text();
}

/** What the daemon holds for the bundle, by the typed client, as `version:on|off` (empty if absent). */
async function bundlesOf(chat: ChatDaemon): Promise<string[]> {
  const online = await chat.connector.connect();
  if (online.kind !== 'online') throw new Error('the daemon is not online');
  try {
    const { items } = await online.daemon.client.listBundles();
    return items
      .filter((bundle) => bundle.id === ID)
      .map((bundle) => `${bundle.version}:${bundle.enabled ? 'on' : 'off'}`);
  } finally {
    online.daemon.close();
  }
}

describe.each(backends)('the tab Bundles in a real terminal (%s)', (backend) => {
  let chat: ChatDaemon | undefined;
  let root: string | undefined;

  beforeEach(async () => {
    chat = await startTerminalDaemon();
    root = await tempRoot();
  }, TEST_TIMEOUT);

  afterEach(async () => {
    await chat?.dispose();
    chat = undefined;
    if (root !== undefined) await removeRoot(root);
    root = undefined;
  }, 60_000);

  it(
    'installs a local bundle after the preview, turns it off and on, updates it and removes it, with no restart',
    async () => {
      if (chat === undefined || root === undefined) throw new Error('the test is not set up');
      const up = chat;
      const daemon = up.daemon;
      const folder = join(root, ID);
      await writeTestBundle(folder, {
        id: ID,
        version: '1.0.0',
        workflowId: 'ib-flow',
        workflowVersion: '1.0.0',
      });
      expect(await bundlesOf(up)).toEqual([]);

      await withTui(
        { backend, dataDir: up.dataDir, name: 'bundles-e2e', ...SIZE },
        async ({ term }) => {
          await term.getByText('Side bar').expect();
          await term.waitIdle();

          // The tab Bundles: nothing installed yet.
          await term.press('F8');
          await term.getByText('No bundle installed.').expect();

          // Install: the origin is typed, the screen shows the full preview and the warning of an
          // unsigned bundle, and nothing is saved until the person approves it.
          await term.type('i');
          await term.getByText('Install a bundle. Origin').expect();
          await term.type(folder);
          // Enter only after the line shows what was typed. Ink does not split "text\r" read in one
          // chunk (a `\r` may be part of a paste), so on a slow runner the text and the Enter, written
          // one after the other, can reach the TUI as a single read: the Enter would be taken as
          // text and nothing would be asked.
          await term.getByText(folder).expect();
          await term.press('Enter');
          await term.getByText(`Install ${ID} 1.0.0? This is what it brings:`).expect();
          await term.getByText('It has no verified signature').expect();
          await term.getByText('ib-flow@1.0.0').expect();
          expect(await bundlesOf(up)).toEqual([]);
          await term.type('y');
          await term.getByText(`${ID} 1.0.0 installed.`).expect();
          await waitUntil('the bundle in the list', async () =>
            new RegExp(`${ID}\\s+1\\.0\\.0\\s+folder\\s+unsigned\\s+on`, 'u').test(
              await screen(term),
            ),
          );
          expect(await bundlesOf(up)).toEqual(['1.0.0:on']);

          // Turn the whole bundle off and on again.
          await term.type('f');
          await term.getByText('Turn ib off in every project?').expect();
          await term.type('y');
          await term.getByText(`${ID} is off.`).expect();
          expect(await bundlesOf(up)).toEqual(['1.0.0:off']);
          await term.type('o');
          await term.getByText(`${ID} is on.`).expect();
          expect(await bundlesOf(up)).toEqual(['1.0.0:on']);

          // Update: the folder gets a new version and the tab reads the recorded origin again.
          await writeTestBundle(folder, {
            id: ID,
            version: '1.0.1',
            workflowId: 'ib-flow',
            workflowVersion: '1.0.1',
          });
          await term.type('u');
          await term.getByText(`Update ${ID} from 1.0.0 to 1.0.1? This is what changes:`).expect();
          await term.getByText('ib-flow@1.0.1').expect();
          await term.type('y');
          await term.getByText(`${ID} updated from 1.0.0 to 1.0.1.`).expect();
          expect(await bundlesOf(up)).toEqual(['1.0.1:on']);

          // Remove: refused while the bundle is on, done after turning it off.
          await term.type('x');
          await term.getByText('Remove ib and everything it brought?').expect();
          await term.type('y');
          await term.getByText('Failed:').expect();
          expect(await bundlesOf(up)).toEqual(['1.0.1:on']);
          await term.type('f');
          await term.getByText('Turn ib off in every project?').expect();
          await term.type('y');
          await term.getByText(`${ID} is off.`).expect();
          await term.waitIdle();
          await term.type('x');
          await term.getByText('Remove ib and everything it brought?').expect();
          await term.type('y');
          await term.getByText(`${ID} removed.`).expect();
          await term.getByText('No bundle installed.').expect();
        },
      );

      // The daemon of the start of the test answered all this, and now says nothing is installed.
      expect(up.daemon).toBe(daemon);
      expect(await bundlesOf(up)).toEqual([]);
      const kinds = (await up.events())
        .map((event) => event.type)
        .filter((type) => type.startsWith('bundle.'));
      expect(kinds).toEqual(
        expect.arrayContaining(['bundle.installed', 'bundle.updated', 'bundle.removed']),
      );
    },
    TEST_TIMEOUT,
  );
});
