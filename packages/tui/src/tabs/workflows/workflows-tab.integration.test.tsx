// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupApps, renderApp, type RenderedApp } from '../../ink.test-support.js';
import { startTuiTestDaemon, type TuiTestDaemon } from '../../test-daemon.test-support.js';
import { workflowsApiOf as apiOf } from '@otheater/client';
import { newWorkflowYaml } from './model.js';

/**
 * The tab Workflows against a real daemon of this process (P11 of Phase 11b): the text travels the
 * real `POST /v1/workflows`, the activation the real `activate` route, and what the screen shows
 * is what the daemon answered. Nothing real runs (N57): in-memory store, clock and vault, no
 * client found, loopback only. The acceptance of the step: create a workflow, check it with the
 * error pointed at, correct it and activate it, in both languages.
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

const F7 = '\x1b[18~';
const UP = '\x1b[A';
const DOWN = '\x1b[B';
const END = '\x1b[F';
const CTRL_HOME = '\x1b[1;5H';
const CTRL_END = '\x1b[1;5F';
const CTRL_S = '\x13';
const CTRL_G = '\x07';
const BACKSPACE = '\x7f';

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timeout waiting for the condition');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function key(app: RenderedApp, sequence: string): Promise<string> {
  app.press(sequence);
  return app.settle();
}

async function keys(app: RenderedApp, sequence: string, times: number): Promise<void> {
  for (let n = 0; n < times; n += 1) await key(app, sequence);
}

/** The cursor to the end of the last line that has text (the text ends with a new line). */
async function toLastLine(app: RenderedApp): Promise<void> {
  await key(app, CTRL_END);
  await key(app, UP);
  await key(app, END);
}

const LANGUAGES = [
  {
    name: 'en',
    locale: 'en_US.UTF-8',
    ready: 'SCENARIOS',
    library: 'Library',
    fresh: 'New workflow',
    valid: 'valid',
    errors: '1 error',
    notSaved: 'Not saved: 1 error in the text.',
    savedActive: 'Saved my-workflow 0.1.0; it is the active version because the workflow had none.',
    ask: 'Save and activate my-workflow 0.2.0?',
    yes: 'y',
    activated: 'my-workflow 0.2.0 is now the active version.',
    pin: 'The runs in progress stay in the version they were born in',
  },
  {
    name: 'pt-BR',
    locale: 'pt_BR.UTF-8',
    ready: 'CENÁRIOS',
    library: 'Biblioteca',
    fresh: 'Workflow novo',
    valid: 'válido',
    errors: '1 erro',
    notSaved: 'Não gravou: 1 erro no texto.',
    savedActive:
      'my-workflow 0.1.0 gravada; ficou como a versão ativa porque o workflow não tinha nenhuma.',
    ask: 'Gravar e ativar my-workflow 0.2.0?',
    yes: 's',
    activated: 'my-workflow 0.2.0 é agora a versão ativa.',
    pin: 'As execuções em andamento ficam na versão em que nasceram',
  },
] as const;

describe('the tab Workflows, with a daemon', () => {
  for (const language of LANGUAGES) {
    it(`creates a workflow, points the error out, corrects it, saves and activates (${language.name})`, async () => {
      const daemon = await startDaemon();
      const app = await renderApp({
        connector: daemon.connector,
        size: { columns: 260, rows: 60 },
        systemLocale: language.locale,
      });
      await app.waitForText(language.ready);
      app.press(F7);
      await app.waitForText(language.library);

      // A new workflow: the template is valid as it comes.
      await key(app, 'n');
      await app.waitForText(language.fresh);
      await app.waitForText(language.valid);

      // The edge is broken, and the screen says where: line 9, column 5, with the path.
      await toLastLine(app);
      await keys(app, BACKSPACE, 'done'.length);
      await key(app, 'nowhere');
      await app.waitForText(language.errors);
      expect(app.frame()).toMatch(/9:5\s+edges\[0\]/);
      await key(app, CTRL_S);
      await app.waitForText(language.notSaved);

      // Corrected, it is saved; the first version of a workflow is the active one.
      await toLastLine(app);
      await keys(app, BACKSPACE, 'nowhere'.length);
      await key(app, 'done');
      await app.waitForText(language.valid);
      await key(app, CTRL_S);
      await app.waitForText(language.savedActive);

      // A second version: the version in the text changes, and Ctrl+G asks before it activates.
      await key(app, CTRL_HOME);
      await key(app, DOWN);
      await key(app, DOWN);
      await key(app, END);
      await keys(app, BACKSPACE, '0.1.0'.length);
      await key(app, '0.2.0');
      await app.waitForText(language.valid);
      await key(app, CTRL_G);
      await app.waitForText(language.ask);
      await key(app, language.yes);
      await app.waitForText(language.activated);
      // `workflows.running_on_change` of the daemon is `pin` by default (N295).
      expect(app.frame()).toContain(language.pin);

      const online = await daemon.connector.connect();
      if (online.kind !== 'online') throw new Error('the daemon is not online');
      try {
        const list = (await apiOf(online.daemon.stores.client).list()).filter(
          (v) => v.workflowId === 'my-workflow',
        );
        expect(list.map((v) => `${v.workflowId}@${v.version}:${v.state}`).sort()).toEqual([
          'my-workflow@0.1.0:inactive',
          'my-workflow@0.2.0:active',
        ]);
      } finally {
        online.daemon.close();
      }
    });
  }

  it('shows what the daemon holds, and turns the active version off', async () => {
    const daemon = await startDaemon();
    const online = await daemon.connector.connect();
    if (online.kind !== 'online') throw new Error('the daemon is not online');
    try {
      const api = apiOf(online.daemon.stores.client);
      const t = (key: string): string => key;
      const saved = await api.save(newWorkflowYaml([], t));
      expect(saved).toMatchObject({ workflowId: 'my-workflow', version: '0.1.0', state: 'active' });
      // The daemon brings its ready-made workflows; the new one is among them.
      const mine = async () => (await api.list()).filter((v) => v.workflowId === 'my-workflow');
      expect((await mine()).map((v) => v.version)).toEqual(['0.1.0']);
      expect((await api.list()).some((v) => v.source === 'builtin')).toBe(true);
      const detail = await api.version('my-workflow', '0.1.0');
      expect(detail.definition).toMatchObject({ id: 'my-workflow', version: '0.1.0' });
      const config = await api.config();
      expect(config).toBeTypeOf('object');

      const app = await renderApp({
        connector: daemon.connector,
        size: { columns: 260, rows: 60 },
      });
      await app.waitForText('SCENARIOS');
      app.press(F7);
      await app.waitForText(/my-workflow\s+0\.1\.0\s+active/);
      // The ready-made ones come first in the list: bundle-author, ci-fix, github-issues, then my-workflow.
      await key(app, 'j');
      await key(app, 'j');
      await key(app, 'j');
      await app.waitForText(/Version\s+my-workflow 0\.1\.0/);
      await key(app, 'd');
      await app.waitForText('Turn my-workflow 0.1.0 off?');
      await key(app, 'y');
      await app.waitForText('my-workflow has no active version now.');
      expect((await mine())[0]?.state).toBe('inactive');
    } finally {
      online.daemon.close();
    }
  });
  it('shows an activation made through the API on its own, without R (P10e)', async () => {
    const daemon = await startDaemon();
    const online = await daemon.connector.connect();
    if (online.kind !== 'online') throw new Error('the daemon is not online');
    try {
      const api = apiOf(online.daemon.stores.client);
      const t = (key: string): string => key;
      const first = newWorkflowYaml([], t);
      await api.save(first);
      await api.save(first.replace('version: 0.1.0', 'version: 0.2.0'));

      const app = await renderApp({
        connector: daemon.connector,
        size: { columns: 260, rows: 60 },
      });
      await app.waitForText('SCENARIOS');
      app.press(F7);
      await app.waitForText(/my-workflow\s+0\.1\.0\s+active/);
      expect(app.frame()).not.toMatch(/my-workflow\s+0\.2\.0\s+active/);

      // Another client changes the library: the tab hears `workflow.library.changed` and reads again.
      await api.activate('my-workflow', '0.2.0');
      await app.waitForText(/my-workflow\s+0\.2\.0\s+active/);
      expect(app.frame()).not.toMatch(/my-workflow\s+0\.1\.0\s+active/);

      await api.deactivate('my-workflow', '0.2.0');
      await waitFor(() => !/my-workflow\s+0\.2\.0\s+active/.test(app.frame()));
    } finally {
      online.daemon.close();
    }
  });
});
