// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupApps, renderApp, type RenderedApp } from '../ink.test-support.js';
import { startTuiTestDaemon, type TuiTestDaemon } from '../test-daemon.test-support.js';
import {
  describeWithSshKeygen,
  removeTechDocsFolders,
  signedTechDocsInGit,
  trustedKeyYaml,
} from './tech-docs.test-support.js';

/**
 * Phase 11c, P17a, acceptance 1a (the TUI part): the example bundle `tech-docs`, signed, in a local
 * git repository with a fixed commit, is installed through the tab Bundles with ONE approval (the
 * Enter of the full preview, because the signature checked and there is nothing new to confirm), in
 * the daemon that was already up: its roles are in the registry at once, with no restart. The key of
 * the signature is the one the daemon trusts (`bundles.packages.trusted_keys`), and the daemon
 * refuses what is not signed by it (`unsigned: reject`), so what the screen shows as "signed" was
 * checked by the real `ssh-keygen`. The daemon is real and in this process (in-memory store, clock
 * and vault, no client, loopback only); the screen is the emulated one of `renderApp`, not a real
 * terminal (`startTerminalDaemon` takes no configuration, so no key can be trusted there). The
 * bundle is a copy of the example made in the test, hashes computed on the spot; no network.
 */

vi.setConfig({ testTimeout: 90_000 });

const daemons: TuiTestDaemon[] = [];

afterEach(async () => {
  cleanupApps();
  for (const daemon of daemons.splice(0)) await daemon.dispose();
  await removeTechDocsFolders();
});

const F8 = '\x1b[19~';
const ENTER = '\r';
const PAGE_DOWN = '\x1b[6~';

async function typeText(app: RenderedApp, text: string): Promise<void> {
  for (const char of text) {
    app.press(char);
    await app.settle();
  }
}

describeWithSshKeygen('tech-docs, signed, installed from the tab Bundles (P17a)', () => {
  it('installs it from a git origin with one approval and no restart, and its roles are live', async () => {
    const { origin, key } = await signedTechDocsInGit();
    const clock = new FakeClock();
    const test = await startTuiTestDaemon(
      { clock, store: new InMemoryStore({ clock }), vault: new InMemorySecretVault() },
      trustedKeyYaml(key),
    );
    daemons.push(test);
    const url = test.daemon.api.url;
    expect(test.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);

    const app = await renderApp({
      connector: test.connector,
      size: { columns: 260, rows: 60 },
      systemLocale: 'en_US.UTF-8',
    });
    await app.waitForText('SCENARIOS');
    app.press(F8);
    await app.waitForText('No bundle installed.');

    // The origin is typed; the daemon answers the full preview and saves nothing yet.
    app.press('i');
    await app.waitForText('Install a bundle. Origin');
    await typeText(app, origin);
    app.press(ENTER);
    const preview = await app.waitForText('Install tech-docs 1.0.0? This is what it brings:');
    expect(preview).toContain('Signature: signed');
    // A signed bundle with nothing new to confirm: no typed letter, only Enter.
    expect(preview).not.toContain('It has no verified signature');
    expect(preview).toContain('Enter approves and installs it');
    expect(await bundlesOf(test)).toEqual([]);
    expect(test.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);

    // The one approval.
    app.press(ENTER);
    await app.waitForText('tech-docs 1.0.0 installed.');
    await app.waitForText(/tech-docs\s+1\.0\.0\s+git\s+signed\s+on/);
    expect(await bundlesOf(test)).toEqual([{ id: 'tech-docs', version: '1.0.0', enabled: true }]);

    // The same daemon, the same address: what the bundle brought is in its registries.
    expect(test.daemon.api.url).toBe(url);
    expect(test.daemon.roleRegistry.get('tech-docs/writer')).toMatchObject({
      origin: 'bundle',
      extends: 'actor',
    });
    expect(test.daemon.roleRegistry.get('tech-docs/diagrammer')).toMatchObject({
      origin: 'bundle',
      max_effect: 'read',
    });
  });
});

describeWithSshKeygen('tech-docs, the preview of the tab Bundles (P17b)', () => {
  it('shows the permissions with the ceiling of the roles, then the roles and the scenario template (1b)', async () => {
    const { origin, key } = await signedTechDocsInGit();
    const clock = new FakeClock();
    const test = await startTuiTestDaemon(
      { clock, store: new InMemoryStore({ clock }), vault: new InMemorySecretVault() },
      trustedKeyYaml(key),
    );
    daemons.push(test);
    const actorCeiling = test.daemon.roleRegistry.get('actor')?.max_effect;
    expect(actorCeiling).toBeDefined();
    expect(actorCeiling).not.toBe('read');

    const app = await renderApp({
      connector: test.connector,
      size: { columns: 260, rows: 60 },
      systemLocale: 'en_US.UTF-8',
    });
    await app.waitForText('SCENARIOS');
    app.press(F8);
    await app.waitForText('No bundle installed.');
    app.press('i');
    await app.waitForText('Install a bundle. Origin');
    await typeText(app, origin);
    app.press(ENTER);
    const top = await app.waitForText('Install tech-docs 1.0.0? This is what it brings:');

    // What the approval is about comes first: the writer inherits the ceiling of the Actor, so the
    // effects name it; the diagrammer reads, which is not an effect to approve. The preview adds
    // the effects up, it has no row per role.
    expect(top).toContain('What it may do:');
    expect(top).toMatch(new RegExp(`Effects: .*\\brole_${String(actorCeiling)}\\b`, 'u'));
    expect(top).toContain('Plugins: docs_publish');
    expect(top).not.toContain('role_read');

    // The lists of items come last: page down until the screen reaches the scenarios.
    let screen = top;
    for (let page = 0; page < 12 && !screen.includes('Section scenarios: 1 item'); page += 1) {
      app.press(PAGE_DOWN);
      screen = await app.settle();
    }
    expect(screen).toContain('Section roles: 2 item(s)');
    expect(screen).toMatch(/tech-docs\/writer\s+Writes the documentation of a module/u);
    expect(screen).toMatch(/tech-docs\/diagrammer\s+Draws the diagrams/u);
    expect(screen).toContain('Section scenarios: 1 item(s)');
    expect(screen).toMatch(/template:document-module\s+Writes the page of one module/u);

    // A preview saves nothing.
    expect(test.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);
  });
});

interface DaemonBundle {
  readonly id: string;
  readonly version: string;
  readonly enabled: boolean;
}

/** What the daemon says is installed, through the same client the screen uses. */
async function bundlesOf(test: TuiTestDaemon): Promise<DaemonBundle[]> {
  const connected = await test.connector.connect();
  if (connected.kind !== 'online') throw new Error('the test daemon is not reachable');
  try {
    const { items } = await connected.daemon.client.listBundles();
    return items.map(({ id, version, enabled }) => ({ id, version, enabled }));
  } finally {
    connected.daemon.close();
  }
}
