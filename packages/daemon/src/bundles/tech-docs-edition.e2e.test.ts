// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- the answers of the API are read as loose JSON */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeClock, InMemorySecretVault } from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, afterEach, expect, it } from 'vitest';
import { defaultLauncher } from '../compose.js';
import { startDaemon, type DaemonHandle } from '../daemon.js';
import { editionStatePath } from '../edition-preinstall.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import { createSilentLogger } from '../logger.js';
import { makeTempDataDir } from '../test-helpers.js';
import { removeTempFolders } from './bundles.test-support.js';
import { apiCall, bundleHashOf, copyTechDocs } from './tech-docs.test-support.js';

/**
 * Phase 11c, P17a, acceptance 5: an `edition.yaml` that lists `tech-docs` pre-installs it at the
 * first start, **disabled** (D5/N343): its roles, workflows and plugin are not in the registries
 * until the user turns it on; after the user's approval (`enable`), it is on, with no restart. The
 * daemon is the real one, started the way `ot daemon` starts it: no parsed configuration, so the
 * layers (defaults, edition, bundles, `config.yaml`) are assembled and `preinstallEdition` runs.
 * The bundle is a copy of the example in a temporary folder; the hash the edition pins is the
 * one of that copy. Nothing real: no network, no keychain.
 */

afterAll(disposeTestGitIsolation);
afterEach(removeTempFolders);

function editionYaml(origin: string, hash: string): string {
  return [
    'id: docsco',
    'name: Docs Co',
    'short_name: docsco',
    'bundles:',
    `  - origin: ${JSON.stringify(origin)}`,
    `    hash: ${JSON.stringify(hash)}`,
    '',
  ].join('\n');
}

async function withEditionDaemon(
  edition: (dataDir: string) => Promise<string>,
  body: (daemon: DaemonHandle, dataDir: string) => Promise<void>,
): Promise<void> {
  const tmp = await makeTempDataDir();
  const launcher = defaultLauncher();
  if (launcher === undefined) throw new Error('this platform has no process launcher');
  await writeFile(join(tmp.dir, 'edition.yaml'), await edition(tmp.dir));
  await writeFile(
    join(tmp.dir, 'config.yaml'),
    ['backup:', '  when: manual', 'security:', '  unenforced: warn', ''].join('\n'),
  );
  const daemon = await startDaemon({
    dataDir: tmp.dir,
    overrides: { clock: new FakeClock(), vault: new InMemorySecretVault(), launcher },
    logger: createSilentLogger(),
    version: '0.0.0-test',
  });
  try {
    await body(daemon, tmp.dir);
  } finally {
    await daemon.stop();
    await tmp.dispose();
  }
}

async function eventsOf(daemon: DaemonHandle, type: string): Promise<readonly any[]> {
  return (await daemon.store.events.readFrom(0, 100_000))
    .filter((event) => event.type === type)
    .map((event) => event.payload);
}

describeWithLauncher('an edition that pre-installs tech-docs (P17a of Phase 11c)', () => {
  it('installs it disabled at the start, and it turns on when the user approves', async () => {
    const folder = await copyTechDocs();
    const hash = await bundleHashOf(folder);
    await withEditionDaemon(
      () => Promise.resolve(editionYaml(folder, hash)),
      async (daemon, dataDir) => {
        const harness = { daemon, dataDir };

        // Installed, and waiting: nothing of it is live.
        const shown = await apiCall(harness, 'GET', '/v1/bundles/tech-docs');
        expect(shown.status).toBe(200);
        expect(shown.json.bundle).toMatchObject({ id: 'tech-docs', enabled: false });
        expect(daemon.roleRegistry.has('tech-docs/writer')).toBe(false);
        expect(daemon.roleRegistry.has('tech-docs/diagrammer')).toBe(false);
        // The workflow is in the library, but no version of it is active.
        const before = await apiCall(harness, 'GET', '/v1/workflows?source=package&limit=200');
        expect(
          before.json.items
            .filter((item: { packageId: string | null }) => item.packageId === 'tech-docs')
            .map((item: { workflowId: string; state: string }) => [item.workflowId, item.state]),
        ).toEqual([['publish-docs', 'inactive']]);

        // The start-up said it, and remembered it, so a bundle the user removes does not come back.
        expect(await eventsOf(daemon, 'edition.preinstalled')).toEqual([
          {
            editionId: 'docsco',
            bundleId: 'tech-docs',
            version: '1.0.0',
            origin: folder,
            hash,
            enabled: false,
          },
        ]);
        expect(await eventsOf(daemon, 'edition.preinstall_failed')).toEqual([]);
        const state = JSON.parse(await readFile(editionStatePath(dataDir), 'utf8')) as unknown;
        expect(state).toMatchObject({
          version: 1,
          done: [{ editionId: 'docsco', bundleId: 'tech-docs', hash }],
        });

        // The user approves: it is turned on, with no restart.
        const on = await apiCall(harness, 'POST', '/v1/bundles/tech-docs/enable');
        expect(on.status).toBe(200);
        const after = await apiCall(harness, 'GET', '/v1/bundles/tech-docs');
        expect(after.json.bundle).toMatchObject({ id: 'tech-docs', enabled: true });
        expect(daemon.roleRegistry.get('tech-docs/writer')).toMatchObject({
          origin: 'bundle',
          extends: 'actor',
        });
        expect(daemon.roleRegistry.get('tech-docs/diagrammer')).toMatchObject({
          origin: 'bundle',
          max_effect: 'read',
        });
        const live = await apiCall(harness, 'GET', '/v1/workflows?source=package&limit=200');
        expect(
          live.json.items
            .filter((item: { packageId: string | null }) => item.packageId === 'tech-docs')
            .map((item: { workflowId: string; state: string }) => [item.workflowId, item.state]),
        ).toEqual([['publish-docs', 'active']]);
      },
    );
  }, 120_000);

  it('does not install a bundle whose hash is not the one the edition pins, and says so', async () => {
    const folder = await copyTechDocs();
    const wrong = `sha256:${'0'.repeat(64)}`;
    await withEditionDaemon(
      () => Promise.resolve(editionYaml(folder, wrong)),
      async (daemon, dataDir) => {
        const missing = await apiCall({ daemon, dataDir }, 'GET', '/v1/bundles/tech-docs');
        expect(missing.status).toBe(404);
        expect(daemon.roleRegistry.has('tech-docs/writer')).toBe(false);
        expect(await eventsOf(daemon, 'edition.preinstalled')).toEqual([]);
        expect(await eventsOf(daemon, 'edition.preinstall_failed')).toMatchObject([
          { editionId: 'docsco', origin: folder, reason: 'hash_mismatch' },
        ]);
      },
    );
  }, 120_000);
});
