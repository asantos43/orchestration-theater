// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BUNDLES_SETTINGS } from './bundles/config.js';
import {
  removeTempFolders,
  tempFolder,
  workflowYaml,
  writeBundleFolder,
} from './bundles/bundles.test-support.js';
import { BundleInstaller } from './bundles/install.js';
import { BundleRegistry, bundlePaths } from './bundles/registry.js';
import { BundleSectionRegistry } from './bundles/sections.js';
import { createWorkflowsSection } from './bundles/sections/workflows.js';
import type { Edition, EditionLoad } from './edition.js';
import { editionStatePath, preinstallEdition } from './edition-preinstall.js';
import { captureLogger } from './test-helpers.js';
import { WorkflowLibrary } from './workflows/library.js';
import { DEFAULT_WORKFLOWS_SETTINGS } from './workflows/config.js';

afterEach(removeTempFolders);

async function world() {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const library = new WorkflowLibrary({ store, settings: () => DEFAULT_WORKFLOWS_SETTINGS });
  const paths = bundlePaths(await tempFolder());
  const registry = new BundleRegistry(paths.file);
  const captured = captureLogger();
  const sections = new BundleSectionRegistry().register(
    createWorkflowsSection({ library, logger: captured.logger }),
  );
  const installer = new BundleInstaller({
    sections,
    registry,
    settings: () => DEFAULT_BUNDLES_SETTINGS,
    stagingDir: paths.staging,
    events: store.events,
    logger: captured.logger,
    clock: new FakeClock(),
    env: { PATH: process.env.PATH },
    cwd: await tempFolder(),
  });
  const dataDir = await tempFolder('otedition-data-');
  const events = async (type: string) =>
    (await store.events.readFrom(0, 200))
      .filter((event) => event.type === type)
      .map((event) => event.payload as Record<string, unknown>);
  return { store, registry, installer, dataDir, events, captured };
}

async function makeBundle(id = 'review-kit', version = '1.0.0'): Promise<string> {
  const root = await tempFolder();
  await writeBundleFolder(root, {
    id,
    version,
    description: 'Review workflows',
    files: [{ path: `workflows/review-${version}.yaml`, text: workflowYaml('review', version) }],
  });
  return root;
}

function loaded(bundles: Edition['bundles']): EditionLoad {
  return {
    status: 'loaded',
    file: '/edition/edition.yaml',
    source: 'data',
    edition: {
      id: 'acme',
      name: 'Acme',
      shortName: 'acme',
      colors: {},
      bundles,
      config: {},
    },
  };
}

describe('the pre-installation of the bundles of an edition', () => {
  it('installs the bundle disabled, tells it, and leaves it waiting for the user', async () => {
    const w = await world();
    const origin = await makeBundle();
    const hash = (await w.installer.preview(origin)).hash;

    const report = await preinstallEdition({
      load: loaded([{ origin, hash }]),
      mode: 'ask',
      dataDir: w.dataDir,
      installer: w.installer,
      events: w.store.events,
      logger: w.captured.logger,
    });

    expect(report).toEqual({ installed: ['review-kit'], failed: 0, skipped: 0 });
    const entry = await w.registry.get('review-kit');
    expect(entry).toBeDefined();
    expect(entry?.enabled).toBe(false);
    expect(await w.events('edition.preinstalled')).toEqual([
      {
        editionId: 'acme',
        bundleId: 'review-kit',
        version: '1.0.0',
        origin,
        hash,
        enabled: false,
      },
    ]);
    expect(await w.events('bundle.installed')).toHaveLength(1);
    expect(await w.events('edition.preinstall_failed')).toHaveLength(0);
    const state = JSON.parse(await readFile(editionStatePath(w.dataDir), 'utf8')) as unknown;
    expect(state).toMatchObject({
      version: 1,
      done: [{ editionId: 'acme', bundleId: 'review-kit' }],
    });
  });

  it('does not install it again at the next start, even after the user removed it', async () => {
    const w = await world();
    const origin = await makeBundle();
    const hash = (await w.installer.preview(origin)).hash;
    const deps = {
      load: loaded([{ origin, hash }]),
      mode: 'ask' as const,
      dataDir: w.dataDir,
      installer: w.installer,
      events: w.store.events,
      logger: w.captured.logger,
    };
    await preinstallEdition(deps);
    await w.installer.remove('review-kit');
    const second = await preinstallEdition(deps);
    expect(second).toEqual({ installed: [], failed: 0, skipped: 1 });
    expect(await w.registry.get('review-kit')).toBeUndefined();
    expect(await w.events('edition.preinstalled')).toHaveLength(1);
  });

  it('refuses a bundle that does not have the hash the edition pins, and tries it again at the next start', async () => {
    const w = await world();
    const origin = await makeBundle();
    const wrong = `sha256:${'0'.repeat(64)}`;
    const deps = {
      mode: 'ask' as const,
      dataDir: w.dataDir,
      installer: w.installer,
      events: w.store.events,
      logger: w.captured.logger,
    };
    const report = await preinstallEdition({ ...deps, load: loaded([{ origin, hash: wrong }]) });
    expect(report).toEqual({ installed: [], failed: 1, skipped: 0 });
    expect(await w.registry.list()).toEqual([]);
    const failed = await w.events('edition.preinstall_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ editionId: 'acme', origin, reason: 'hash_mismatch' });
    expect(
      w.captured.lines.some((line) => line.level === 'warn' && line.msg.includes('pre-installed')),
    ).toBe(true);

    const right = (await w.installer.preview(origin)).hash;
    const retry = await preinstallEdition({ ...deps, load: loaded([{ origin, hash: right }]) });
    expect(retry.installed).toEqual(['review-kit']);
  });

  it('says so when a bundle cannot be read, and goes on with the next one', async () => {
    const w = await world();
    const good = await makeBundle('good-kit');
    const hash = (await w.installer.preview(good)).hash;
    const missing = join(await tempFolder(), 'nothing-here');
    const report = await preinstallEdition({
      load: loaded([
        { origin: missing, hash },
        { origin: good, hash },
      ]),
      mode: 'ask',
      dataDir: w.dataDir,
      installer: w.installer,
      events: w.store.events,
      logger: w.captured.logger,
    });
    expect(report).toEqual({ installed: ['good-kit'], failed: 1, skipped: 0 });
    expect((await w.events('edition.preinstall_failed'))[0]).toMatchObject({
      origin: missing,
      reason: 'install_failed',
    });
  });

  it('leaves a bundle that is already installed alone', async () => {
    const w = await world();
    const origin = await makeBundle();
    await w.installer.install(origin, { approve: () => true });
    const hash = (await w.installer.preview(origin)).hash;
    const report = await preinstallEdition({
      load: loaded([{ origin, hash }]),
      mode: 'ask',
      dataDir: w.dataDir,
      installer: w.installer,
      events: w.store.events,
      logger: w.captured.logger,
    });
    expect(report.installed).toEqual([]);
    expect(await w.events('edition.preinstalled')).toHaveLength(0);
  });

  it('says there is no installer when the daemon has none', async () => {
    const w = await world();
    const report = await preinstallEdition({
      load: loaded([{ origin: '/somewhere', hash: `sha256:${'a'.repeat(64)}` }]),
      mode: 'ask',
      dataDir: w.dataDir,
      installer: undefined,
      events: w.store.events,
      logger: w.captured.logger,
    });
    expect(report.failed).toBe(1);
    expect((await w.events('edition.preinstall_failed'))[0]).toMatchObject({
      reason: 'no_installer',
    });
  });

  it('installs nothing with edition.preinstalled.enable: off, with no edition, with an invalid one or with no bundles', async () => {
    const w = await world();
    const origin = await makeBundle();
    const hash = (await w.installer.preview(origin)).hash;
    const base = {
      dataDir: w.dataDir,
      installer: w.installer,
      events: w.store.events,
      logger: w.captured.logger,
    };
    const none = { installed: [], failed: 0, skipped: 0 };
    expect(
      await preinstallEdition({ ...base, mode: 'off', load: loaded([{ origin, hash }]) }),
    ).toEqual(none);
    expect(await preinstallEdition({ ...base, mode: 'ask', load: { status: 'none' } })).toEqual(
      none,
    );
    expect(
      await preinstallEdition({
        ...base,
        mode: 'ask',
        load: {
          status: 'invalid',
          file: '/x',
          source: 'data',
          reason: 'schema',
          detail: 'bad',
        },
      }),
    ).toEqual(none);
    expect(await preinstallEdition({ ...base, mode: 'ask', load: loaded([]) })).toEqual(none);
    expect(await w.registry.list()).toEqual([]);
  });
});
