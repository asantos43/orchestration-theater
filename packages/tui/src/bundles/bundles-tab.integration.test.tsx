// SPDX-License-Identifier: MPL-2.0
import { join } from 'node:path';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupApps, renderApp, type RenderedApp } from '../ink.test-support.js';
import { startTuiTestDaemon, type TuiTestDaemon } from '../test-daemon.test-support.js';
import { removeRoot, tempRoot, writeTestBundle } from './bundle-folder.test-support.js';

/**
 * The tab Bundles against a real daemon of this process (P14 of Phase 11c): the origin travels the
 * real `POST /v1/bundles/install` (first as a preview, then with the hash that was approved), the
 * turn on and off the real routes, and what the screen shows is what the daemon answered. Nothing
 * real runs (N57): in-memory store, clock and vault, no client found, loopback only, a bundle
 * folder made in a temporary folder. The acceptance of the step: install a local bundle after the
 * full preview, turn it off and on, update it and remove it, in both languages.
 */

vi.setConfig({ testTimeout: 60_000 });

const daemons: TuiTestDaemon[] = [];
const roots: string[] = [];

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
  for (const root of roots.splice(0)) await removeRoot(root);
});

const F8 = '\x1b[19~';
const ENTER = '\r';

async function key(app: RenderedApp, sequence: string): Promise<string> {
  app.press(sequence);
  return app.settle();
}

/** Types a text one character at a time, the way the keyboard does. */
async function typeText(app: RenderedApp, text: string): Promise<void> {
  for (const char of text) await key(app, char);
}

const LANGUAGES = [
  {
    name: 'en',
    locale: 'en_US.UTF-8',
    ready: 'SCENARIOS',
    empty: 'No bundle installed.',
    question: 'Install a bundle. Origin',
    ask: 'Install ib 1.0.0? This is what it brings:',
    unsigned: 'It has no verified signature',
    yes: 'y',
    installed: 'ib 1.0.0 installed.',
    row: /ib\s+1\.0\.0\s+folder\s+unsigned\s+on/,
    off: 'ib is off.',
    offRow: /ib\s+1\.0\.0\s+folder\s+unsigned\s+off/,
    on: 'ib is on.',
    updateAsk: 'Update ib from 1.0.0 to 1.0.1? This is what changes:',
    updated: 'ib updated from 1.0.0 to 1.0.1.',
    updatedRow: /ib\s+1\.0\.1\s+folder\s+unsigned\s+on/,
    failed: 'Failed:',
    removed: 'ib removed.',
  },
  {
    name: 'pt-BR',
    locale: 'pt_BR.UTF-8',
    ready: 'CENÁRIOS',
    empty: 'Nenhum bundle instalado.',
    question: 'Instalar um bundle. Origem',
    ask: 'Instalar ib 1.0.0? Isto é o que ele traz:',
    unsigned: 'Ele não tem assinatura verificada',
    yes: 's',
    installed: 'ib 1.0.0 instalado.',
    row: /ib\s+1\.0\.0\s+pasta\s+sem assinatura\s+ligado/,
    off: 'ib está desligado.',
    offRow: /ib\s+1\.0\.0\s+pasta\s+sem assinatura\s+desligado/,
    on: 'ib está ligado.',
    updateAsk: 'Atualizar ib de 1.0.0 para 1.0.1? Isto é o que muda:',
    updated: 'ib atualizado de 1.0.0 para 1.0.1.',
    updatedRow: /ib\s+1\.0\.1\s+pasta\s+sem assinatura\s+ligado/,
    failed: 'Falhou:',
    removed: 'ib removido.',
  },
] as const;

describe('the tab Bundles, with a daemon', () => {
  for (const language of LANGUAGES) {
    it(`installs a local bundle after the preview, turns it off and on, updates it and removes it (${language.name})`, async () => {
      const daemon = await startDaemon();
      const root = await tempRoot();
      roots.push(root);
      const folder = join(root, 'ib');
      await writeTestBundle(folder, {
        id: 'ib',
        version: '1.0.0',
        workflowId: 'ib-flow',
        workflowVersion: '1.0.0',
      });

      const app = await renderApp({
        connector: daemon.connector,
        size: { columns: 260, rows: 60 },
        systemLocale: language.locale,
      });
      await app.waitForText(language.ready);
      app.press(F8);
      await app.waitForText(language.empty);

      // Install: the origin is typed, the daemon answers a preview and saves nothing yet.
      await key(app, 'i');
      await app.waitForText(language.question);
      await typeText(app, folder);
      app.press(ENTER);
      await app.waitForText(language.ask);
      expect(app.frame()).toContain(language.unsigned);
      expect(app.frame()).toContain('ib-flow@1.0.0');
      expect(await daemonBundles(daemon)).toEqual([]);

      // The warning is approved with the typed letter; the bundle is installed and on.
      app.press(language.yes);
      await app.waitForText(language.installed);
      expect(app.frame()).toMatch(language.row);
      expect(await daemonBundles(daemon)).toEqual([{ id: 'ib', version: '1.0.0', enabled: true }]);

      // Turn the whole bundle off and on again.
      await key(app, 'f');
      app.press(language.yes);
      await app.waitForText(language.off);
      expect(app.frame()).toMatch(language.offRow);
      expect(await daemonBundles(daemon)).toEqual([{ id: 'ib', version: '1.0.0', enabled: false }]);
      await key(app, 'o');
      await app.waitForText(language.on);
      expect(await daemonBundles(daemon)).toEqual([{ id: 'ib', version: '1.0.0', enabled: true }]);

      // Update: the folder gets a new version, the screen reads the recorded origin again.
      await writeTestBundle(folder, {
        id: 'ib',
        version: '1.0.1',
        workflowId: 'ib-flow',
        workflowVersion: '1.0.1',
      });
      await key(app, 'u');
      await app.waitForText(language.updateAsk);
      expect(app.frame()).toContain('ib-flow@1.0.1');
      app.press(language.yes);
      await app.waitForText(language.updated);
      expect(app.frame()).toMatch(language.updatedRow);
      expect(await daemonBundles(daemon)).toEqual([{ id: 'ib', version: '1.0.1', enabled: true }]);

      // Remove: the daemon refuses while the bundle is on, then it works after turning it off.
      await key(app, 'x');
      app.press(language.yes);
      await app.waitForText(language.failed);
      expect(await daemonBundles(daemon)).toHaveLength(1);
      await key(app, 'f');
      app.press(language.yes);
      await app.waitForText(language.off);
      await key(app, 'x');
      app.press(language.yes);
      await app.waitForText(language.removed);
      await app.waitForText(language.empty);
      expect(await daemonBundles(daemon)).toEqual([]);
    });
  }
});

interface DaemonBundle {
  readonly id: string;
  readonly version: string;
  readonly enabled: boolean;
}

/** What the daemon says is installed, through the same client the screen uses. */
async function daemonBundles(daemon: TuiTestDaemon): Promise<DaemonBundle[]> {
  const connected = await daemon.connector.connect();
  if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
  try {
    const { items } = await connected.daemon.client.listBundles();
    return items.map(({ id, version, enabled }) => ({ id, version, enabled }));
  } finally {
    connected.daemon.close();
  }
}
