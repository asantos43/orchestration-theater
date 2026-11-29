// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ScenarioCatalog, scenarioCatalogFile } from '../../scenarios/catalog.js';
import {
  removeTempFolders,
  tempFolder,
  writeBundleFolder,
  type BundleFile,
} from '../bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS, type BundlesSettings } from '../config.js';
import { BundleInstaller } from '../install.js';
import { BundleRegistry, bundlePaths } from '../registry.js';
import { BundleSectionRegistry } from '../sections.js';
import { createScenariosSection } from './scenarios.js';

afterEach(removeTempFolders);

const BASE_TYPES = ['project', 'task', 'chat'];

interface World {
  readonly installer: BundleInstaller;
  readonly catalog: ScenarioCatalog;
}

async function world(settings: BundlesSettings = DEFAULT_BUNDLES_SETTINGS): Promise<World> {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const paths = bundlePaths(await tempFolder());
  const catalog = new ScenarioCatalog(scenarioCatalogFile(await tempFolder()));
  const sections = new BundleSectionRegistry().register(
    createScenariosSection({ catalog, baseTypes: () => BASE_TYPES }),
  );
  const installer = new BundleInstaller({
    sections,
    registry: new BundleRegistry(paths.file),
    settings: () => settings,
    stagingDir: paths.staging,
    events: store.events,
    logger: { error: () => undefined },
    clock: new FakeClock(),
    env: { PATH: process.env.PATH },
    cwd: await tempFolder(),
  });
  return { installer, catalog };
}

const TEMPLATE = [
  'kind: scenario_template',
  'template_version: 1',
  'id: docs-site',
  'title: Documentation site',
  'description: A project that ends in a changelog entry',
  'base: project',
  'roles: [author, reviewer]',
  'delivery: pr',
  'config_override:',
  '  delivery.changelog: required',
  'fields:',
  '  - id: repo',
  '    label: Repository',
  '    required: true',
  '    into: repo',
  '',
].join('\n');

const PROFILE = [
  'kind: project_profile',
  'id: docs',
  'version: 1',
  'title: Docs profile',
  'files:',
  '  - path: README.md',
  '    content: "# {{ot:name}}"',
  '',
].join('\n');

async function bundleWith(files: readonly BundleFile[], id = 'docs-kit'): Promise<string> {
  const root = await tempFolder();
  await writeBundleFolder(root, {
    id,
    version: '1.0.0',
    files: [],
    extraSections: [{ name: 'scenarios', files }],
  });
  return root;
}

const approve = (): boolean => true;

describe('the scenarios section of a bundle (P8 of Phase 11c)', () => {
  it('installs a template and a profile under the name <bundle>/<id>', async () => {
    const w = await world();
    const folder = await bundleWith([
      { path: 'scenarios/docs-site.yaml', text: TEMPLATE },
      { path: 'scenarios/docs.yaml', text: PROFILE },
    ]);
    const result = await w.installer.install(folder, { approve });
    expect(result.status).toBe('installed');
    expect(result.saved.map((item) => item.ref).sort()).toEqual([
      'profile:docs',
      'template:docs-site',
    ]);
    const entry = await w.catalog.template('docs-kit/docs-site');
    expect(entry?.template).toMatchObject({
      base: 'project',
      delivery: 'pr',
      roles: ['author', 'reviewer'],
    });
    expect((await w.catalog.profile('docs-kit/docs'))?.profile.version).toBe(1);
  });

  it('refuses a template over a type that does not exist', async () => {
    const w = await world();
    const folder = await bundleWith([
      { path: 'scenarios/epic.yaml', text: TEMPLATE.replace('base: project', 'base: epic') },
    ]);
    await expect(w.installer.install(folder, { approve })).rejects.toThrow(
      /base type epic does not exist/,
    );
    expect(await w.catalog.templates()).toEqual([]);
  });

  it('refuses a role that is not known, and accepts the roles of the bundle itself', async () => {
    const w = await world();
    const unknown = await bundleWith([
      {
        path: 'scenarios/docs-site.yaml',
        text: TEMPLATE.replace('[author, reviewer]', '[author, ghost]'),
      },
    ]);
    await expect(w.installer.install(unknown, { approve })).rejects.toThrow(
      /the role ghost is not known/,
    );
    const own = await bundleWith([
      {
        path: 'scenarios/docs-site.yaml',
        text: TEMPLATE.replace('[author, reviewer]', '[author, docs-kit/writer]'),
      },
    ]);
    await w.installer.install(own, { approve });
    expect((await w.catalog.template('docs-kit/docs-site'))?.template.roles).toEqual([
      'author',
      'docs-kit/writer',
    ]);
  });

  it('refuses a profile that is not software, of the bundle or installed', async () => {
    const w = await world();
    const folder = await bundleWith([
      {
        path: 'scenarios/docs-site.yaml',
        text: `${TEMPLATE}profile: nowhere\n`,
      },
    ]);
    await expect(w.installer.install(folder, { approve })).rejects.toThrow(
      /the profile nowhere is neither software/,
    );
  });

  it('accepts the profile of the same bundle, by its bare id', async () => {
    const w = await world();
    const folder = await bundleWith([
      { path: 'scenarios/docs-site.yaml', text: `${TEMPLATE}profile: docs\n` },
      { path: 'scenarios/docs.yaml', text: PROFILE },
    ]);
    await w.installer.install(folder, { approve });
    expect((await w.catalog.template('docs-kit/docs-site'))?.template.profile).toBe('docs');
  });

  it('refuses a file that is neither a template nor a profile', async () => {
    const w = await world();
    const folder = await bundleWith([{ path: 'scenarios/x.yaml', text: 'kind: other\nid: x\n' }]);
    await expect(w.installer.install(folder, { approve })).rejects.toThrow(/scenarios/);
  });

  it('refuses a bundle with more templates than bundles.sections.scenarios.max_templates', async () => {
    const w = await world({
      ...DEFAULT_BUNDLES_SETTINGS,
      sections: {
        ...DEFAULT_BUNDLES_SETTINGS.sections,
        scenarios: { max_templates: 1, max_profiles: 20 },
      },
    });
    const folder = await bundleWith([
      { path: 'scenarios/a.yaml', text: TEMPLATE },
      { path: 'scenarios/b.yaml', text: TEMPLATE.replace('id: docs-site', 'id: other') },
    ]);
    await expect(w.installer.install(folder, { approve })).rejects.toThrow(/max_templates/);
  });

  it('turns the templates off with the bundle, and removes them with it', async () => {
    const w = await world();
    const folder = await bundleWith([{ path: 'scenarios/docs-site.yaml', text: TEMPLATE }]);
    await w.installer.install(folder, { approve });
    await w.installer.disable('docs-kit');
    expect(await w.catalog.templates()).toEqual([]);
    await w.installer.enable('docs-kit');
    expect(await w.catalog.template('docs-kit/docs-site')).toBeDefined();
    await w.installer.remove('docs-kit');
    expect(await w.catalog.bundle('docs-kit')).toBeUndefined();
  });
});
