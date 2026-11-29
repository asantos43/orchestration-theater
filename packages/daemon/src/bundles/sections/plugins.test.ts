// SPDX-License-Identifier: MPL-2.0
import { access, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  clearActiveRoleRegistry,
  Conflict,
  InvalidInput,
  RoleRegistry,
  setActiveRoleRegistry,
} from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { PluginAggregator } from '../../plugins/aggregate.js';
import { PluginInstaller } from '../../plugins/install.js';
import {
  commitAll,
  isolatedEnv,
  makeGitRepo,
  manifestText,
  writePluginFolder,
  type GitFixture,
} from '../../plugins/plugin-fixture.js';
import { PluginProcessPool } from '../../plugins/process-pool.js';
import { PluginRegistry, pluginPaths } from '../../plugins/registry.js';
import { DEFAULT_PLUGIN_RUNTIME } from '../../plugins/runtime-config.js';
import { execRunner, type CommandRun, type CommandRunner } from '../../plugins/sources.js';
import { FIXTURE_SERVER_PATH } from '../../plugins/test-plugin-fixture.js';
import { createSilentLogger } from '../../logger.js';
import { recordRegistryNotice } from '../../plugins/events.js';
import { captureLogger } from '../../test-helpers.js';
import {
  removeTempFolders,
  tempFolder,
  writeBundleFolder,
  type BundleFile,
} from '../bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS, type BundlesSettings } from '../config.js';
import { BundleInstaller, type BundlePreview } from '../install.js';
import { BundleRegistry, bundlePaths } from '../registry.js';
import { BundleSectionRegistry } from '../sections.js';
import { createPluginsSection } from './plugins.js';

const PROJECTS = ['scn-1', 'scn-2'] as const;

const registries: PluginRegistry[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  clearActiveRoleRegistry();
  await Promise.all(stops.splice(0).map((stop) => stop()));
  for (const registry of registries.splice(0)) registry.close();
  await removeTempFolders();
});

interface World {
  readonly store: InMemoryStore;
  readonly plugins: PluginRegistry;
  readonly pluginInstaller: PluginInstaller;
  readonly installer: BundleInstaller;
  readonly dataDir: string;
  readonly work: string;
  readonly runs: CommandRun[];
  readonly errors: string[];
  /** What the registry told, as the daemon records it (`recordRegistryNotice`). */
  readonly recorded: { type: string; payload: unknown }[];
  plugin: BundlesSettings['plugins'];
}

interface WorldOptions {
  readonly plugin?: Partial<BundlesSettings['plugins']>;
  readonly runner?: CommandRunner;
  readonly projects?: () => Promise<readonly string[]>;
}

async function world(options: WorldOptions = {}): Promise<World> {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const dataDir = await tempFolder('otplug-data-');
  const work = await tempFolder('otplug-work-');
  const bundleData = await tempFolder('otplug-bundles-');
  const clock = new FakeClock();
  const plugins = await PluginRegistry.open({ dataDir, clock, logger: createSilentLogger() });
  registries.push(plugins);
  const runs: CommandRun[] = [];
  const base = options.runner ?? execRunner;
  const runner: CommandRunner = async (run) => {
    runs.push(run);
    return await base(run);
  };
  const pluginInstaller = new PluginInstaller({
    registry: plugins,
    dataDir,
    sources: ['path', 'npm', 'git'],
    timeoutMs: 120_000,
    env: isolatedEnv(work),
    cwd: work,
    runner,
  });
  const errors: string[] = [];
  const logger = { error: (_fields: unknown, message: string) => errors.push(message) };
  const state = { plugin: { ...DEFAULT_BUNDLES_SETTINGS.plugins, ...options.plugin } };
  const recorded: { type: string; payload: unknown }[] = [];
  plugins.onNotice((notice) => {
    recordRegistryNotice({ record: (type, payload) => recorded.push({ type, payload }) }, notice);
  });
  const section = createPluginsSection({
    registry: plugins,
    installer: pluginInstaller,
    projects: options.projects ?? (() => Promise.resolve(PROJECTS)),
    settings: () => state.plugin,
    events: store.events,
    logger,
  });
  const paths = bundlePaths(bundleData);
  const installer = new BundleInstaller({
    sections: new BundleSectionRegistry().register(section),
    registry: new BundleRegistry(paths.file),
    settings: () => ({ ...DEFAULT_BUNDLES_SETTINGS, plugins: state.plugin }),
    stagingDir: paths.staging,
    events: store.events,
    logger,
    clock,
    env: isolatedEnv(work),
    cwd: work,
  });
  return {
    store,
    plugins,
    pluginInstaller,
    installer,
    dataDir,
    work,
    runs,
    errors,
    recorded,
    get plugin() {
      return state.plugin;
    },
    set plugin(value) {
      state.plugin = value;
    },
  };
}

async function eventsOf(
  store: InMemoryStore,
  type: string,
): Promise<readonly Record<string, unknown>[]> {
  const all = await store.events.readFrom(0, 1000);
  return all
    .filter((event) => event.type === type)
    .map((event) => event.payload as Record<string, unknown>);
}

const yes = (): boolean => true;

/** The files of an embedded plugin, under `plugins/<folder>/`. */
function embedded(folder: string, files: Record<string, string>): BundleFile[] {
  return Object.entries(files).map(([name, text]) => ({
    path: `plugins/${folder}/${name}`,
    text,
  }));
}

interface MakeBundle {
  readonly id?: string;
  readonly version?: string;
  readonly files?: readonly BundleFile[];
  readonly refs?: readonly string[];
}

/** A bundle folder with a `plugins` section only. */
async function makeBundle(options: MakeBundle = {}): Promise<string> {
  const root = await tempFolder('otplug-bundle-');
  await writeBundleFolder(root, {
    id: options.id ?? 'review-kit',
    version: options.version ?? '1.0.0',
    files: [],
    extraSections: [
      {
        name: 'plugins',
        files: options.files ?? [],
        ...(options.refs === undefined ? {} : { refs: options.refs }),
      },
    ],
  });
  return root;
}

const notesFiles = (extra: Record<string, string> = {}): BundleFile[] =>
  embedded('notes', {
    'plugin.yaml': manifestText({ id: 'notes' }),
    'server.js': '// the fixture server never runs in this test\n',
    ...extra,
  });

async function gitPlugin(w: World, id = 'cited-db'): Promise<GitFixture> {
  return await makeGitRepo(w.work, `repo-${id}`, { id, marker: join(w.work, 'MARKER') });
}

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

describe('a bundle with an embedded and a cited plugin', () => {
  it('installs both with one approval, off by default, recording the hash of each manifest', async () => {
    const w = await world();
    const repo = await gitPlugin(w);
    const ref = `git:${repo.url}#${repo.commit}`;
    const folder = await makeBundle({ files: notesFiles(), refs: [ref] });
    const previews: BundlePreview[] = [];
    const result = await w.installer.install(folder, {
      approve: (preview) => {
        previews.push(preview);
        return true;
      },
    });
    expect(previews).toHaveLength(1);
    expect(result.status).toBe('installed');
    const preview = previews[0];
    // The preview carries the hash of the manifest of each plugin, embedded or cited (P16c): the
    // one `plugins.json` records, and `bundle.plugin.installed` tells.
    const shown = preview?.sections[0]?.items.map((item) => item.manifestHash);
    expect(shown).toEqual([
      w.plugins.get('notes')?.manifestHash,
      w.plugins.get('cited-db')?.manifestHash,
    ]);
    expect(shown?.every((hash) => /^[0-9a-f]{64}$/.test(hash ?? ''))).toBe(true);
    expect(preview?.sections).toEqual([
      {
        name: 'plugins',
        items: [
          {
            ref: 'notes@1.0.0',
            path: 'plugins/notes',
            description: 'A fixture plugin',
            manifestHash: shown?.[0],
          },
          {
            ref: 'cited-db@1.0.0',
            path: ref,
            description: 'A fixture plugin',
            manifestHash: shown?.[1],
          },
        ],
      },
    ]);
    // What the plugins ask for is in the preview of the bundle.
    expect(preview?.permissions).toMatchObject({
      plugins: ['cited-db', 'notes'],
      tools: ['cited-db__query_sql', 'notes__query_sql'],
      effects: ['plugin_server_stdio'],
    });

    for (const [id, source] of [
      ['notes', 'bundle'],
      ['cited-db', 'git'],
    ] as const) {
      const view = w.plugins.get(id);
      expect(view?.origin.kind).toBe(source);
      expect(view?.bundle).toEqual({ id: 'review-kit', approvedManifestHash: view?.manifestHash });
      // bundles.plugins.enable is ask: nothing is on.
      expect(view?.projects).toEqual([]);
      expect(await exists(join(view?.dir ?? '', 'plugin.yaml'))).toBe(true);
    }
    expect(w.plugins.get('cited-db')?.origin).toMatchObject({ kind: 'git', commit: repo.commit });
    expect(w.plugins.get('notes')?.origin).toEqual({
      kind: 'bundle',
      bundleId: 'review-kit',
      path: 'plugins/notes',
    });

    const installed = await eventsOf(w.store, 'bundle.plugin.installed');
    expect(installed).toEqual([
      expect.objectContaining({
        bundleId: 'review-kit',
        plugin: 'notes',
        version: '1.0.0',
        source: 'embedded',
        reference: null,
        manifestHash: shown?.[0],
        enabledProjects: [],
        update: false,
      }),
      expect.objectContaining({
        plugin: 'cited-db',
        source: 'git',
        reference: ref,
        manifestHash: shown?.[1],
        enabledProjects: [],
        update: false,
      }),
    ]);
    expect(result.saved.map((item) => [item.ref, item.active])).toEqual([
      ['notes@1.0.0', false],
      ['cited-db@1.0.0', false],
    ]);
  });

  it('bundles.plugins.enable on_install turns them on in every scenario, with the approved hash', async () => {
    const w = await world({ plugin: { enable: 'on_install' } });
    const folder = await makeBundle({ files: notesFiles() });
    await w.installer.install(folder, { approve: yes });
    expect(w.plugins.activeFor('scn-1').map((plugin) => plugin.id)).toEqual(['notes']);
    expect(w.plugins.activeFor('scn-2').map((plugin) => plugin.id)).toEqual(['notes']);
    expect(await eventsOf(w.store, 'bundle.plugin.installed')).toEqual([
      expect.objectContaining({ plugin: 'notes', enabledProjects: ['scn-1', 'scn-2'] }),
    ]);
  });

  it('shows the tool only to the roles the manifest declares, a role of a bundle included', async () => {
    // P3 registers the roles of a bundle; here the role goes straight into the P2 registry.
    const roles = new RoleRegistry();
    setActiveRoleRegistry(roles);
    expect(
      roles.register(
        { id: 'auditor', name: 'Auditor', summary: 'Reads what changed.' },
        { origin: 'bundle', owner: 'review-kit' },
      ).ok,
    ).toBe(true);
    const manifest = {
      manifest_version: 1,
      id: 'audit-notes',
      version: '1.0.0',
      server: { type: 'stdio', command: [process.execPath, FIXTURE_SERVER_PATH] },
      tools: [{ name: 'echo', roles: ['review-kit/auditor', 'reviewer'], effects: 'read' }],
    };
    const w = await world({ plugin: { enable: 'on_install' } });
    const folder = await makeBundle({
      files: embedded('audit-notes', { 'plugin.yaml': JSON.stringify(manifest) }),
    });
    await w.installer.install(folder, { approve: yes });

    const { logger } = captureLogger();
    const pool = new PluginProcessPool({
      clock: new FakeClock(),
      logger,
      runtime: () => ({ ...DEFAULT_PLUGIN_RUNTIME, startTimeoutMs: 20_000 }),
      homeRoot: await tempFolder('otplug-home-'),
      onNotice: () => undefined,
    });
    const aggregator = new PluginAggregator({
      source: w.plugins,
      pool,
      logger,
      reservedNames: () => [],
    });
    stops.push(() => aggregator.stop());
    const snapshot = aggregator.snapshot('scn-1');
    const namesOf = async (role: string): Promise<string[]> =>
      (await aggregator.tools(snapshot, role)).map((tool) => tool.name);
    expect(await namesOf('review-kit/auditor')).toEqual(['audit-notes__echo']);
    expect(await namesOf('reviewer')).toEqual(['audit-notes__echo']);
    expect(await namesOf('actor')).toEqual([]);
    expect(await namesOf('critic')).toEqual([]);
  }, 60_000);

  it('turns the plugin off, and says so, when its manifest no longer has the approved hash', async () => {
    const w = await world({ plugin: { enable: 'on_install' } });
    await w.installer.install(await makeBundle({ files: notesFiles() }), { approve: yes });
    const view = w.plugins.get('notes');
    const approved = view?.manifestHash;
    expect(w.plugins.activeFor('scn-1')).toHaveLength(1);
    w.recorded.length = 0;

    // Someone edits the manifest on disk (one more tool): the hash is not the one the bundle approved.
    await writeFile(
      join(view?.dir ?? '', 'plugin.yaml'),
      manifestText({ id: 'notes', variant: 'changed' }),
    );
    await w.plugins.refresh();

    expect(w.plugins.activeFor('scn-1')).toEqual([]);
    expect(w.plugins.activeFor('scn-2')).toEqual([]);
    expect(w.plugins.get('notes')?.bundle?.approvedManifestHash).toBe(approved);
    const changed = w.recorded.filter((entry) => entry.type === 'bundle.plugin.hash_changed');
    expect(changed).toHaveLength(1);
    expect(changed[0]?.payload).toMatchObject({
      bundleId: 'review-kit',
      plugin: 'notes',
      approvedHash: approved,
      currentHash: w.plugins.get('notes')?.currentManifestHash,
      projects: ['scn-1', 'scn-2'],
    });
  });

  it('updates a plugin of the same bundle and keeps the activation as bundles.plugins.enable says', async () => {
    const w = await world({ plugin: { enable: 'on_install' } });
    await w.installer.install(await makeBundle({ files: notesFiles() }), { approve: yes });
    const second = await makeBundle({
      version: '1.1.0',
      files: embedded('notes', {
        'plugin.yaml': manifestText({ id: 'notes', version: '1.1.0' }),
        'server.js': '// version 1.1.0\n',
      }),
    });
    const result = await w.installer.install(second, { approve: yes });
    expect(result.status).toBe('updated');
    expect(w.plugins.get('notes')?.version).toBe('1.1.0');
    expect(w.plugins.activeFor('scn-1').map((plugin) => plugin.version)).toEqual(['1.1.0']);
    expect(await eventsOf(w.store, 'bundle.plugin.installed')).toEqual([
      expect.objectContaining({ version: '1.0.0', update: false }),
      expect.objectContaining({ version: '1.1.0', update: true }),
    ]);
  });
});

describe('the refs of a cited plugin', () => {
  const sha = 'a'.repeat(40);
  const refused: readonly [string, string, RegExp][] = [
    ['a branch', 'git:file:///repo.git#main', /full commit/],
    ['a tag', 'git:file:///repo.git#v1.0.0', /full commit/],
    ['a short hash', 'git:file:///repo.git#abc1234', /full commit/],
    ['no ref at all', 'git:file:///repo.git', /full commit/],
    ['an npm range', 'npm:left-pad@^1.0.0', /exact version/],
    ['an npm tag', 'npm:left-pad@latest', /exact version/],
    ['an npm name with no version', 'npm:left-pad', /exact version/],
    ['a folder', 'path:/some/folder', /git:<url>#<commit> or npm/],
    ['a bare folder', '/some/folder', /git:<url>#<commit> or npm/],
    ['an unsafe git url', `git:ext::sh -c id#${sha}`, /git URL/],
  ];

  it.each(refused)('refuses %s', async (_name, ref, message) => {
    const w = await world();
    const folder = await makeBundle({ refs: [ref] });
    await expect(w.installer.preview(folder)).rejects.toThrow(InvalidInput);
    await expect(w.installer.preview(folder)).rejects.toThrow(message);
    expect(w.runs).toEqual([]);
  });

  it('refuses a ref listed twice', async () => {
    const w = await world();
    const ref = `git:file:///repo.git#${sha}`;
    await expect(w.installer.preview(await makeBundle({ refs: [ref, ref] }))).rejects.toThrow(
      /listed twice/,
    );
  });

  it('bundles.plugins.references off accepts only the plugins embedded in the bundle', async () => {
    const w = await world({ plugin: { references: 'off' } });
    const repo = await gitPlugin(w);
    const cited = await makeBundle({ refs: [`git:${repo.url}#${repo.commit}`] });
    await expect(w.installer.preview(cited)).rejects.toThrow(/references is off/);
    expect(w.runs).toEqual([]);
    const own = await makeBundle({ files: notesFiles() });
    await expect(w.installer.install(own, { approve: yes })).resolves.toMatchObject({
      status: 'installed',
    });
  });

  it('refuses a cited commit the repository does not have, and installs nothing', async () => {
    const w = await world();
    const repo = await gitPlugin(w);
    const ref = `git:${repo.url}#${'b'.repeat(40)}`;
    const folder = await makeBundle({ files: notesFiles(), refs: [ref] });
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow();
    expect(w.plugins.list()).toEqual([]);
    expect(await exists(join(w.dataDir, 'plugins', 'notes'))).toBe(false);
  });

  it('installs an npm ref through the runner, with no network (the runner is a fake)', async () => {
    const fake: CommandRunner = async (run) => {
      const dir = join(run.cwd, 'node_modules', 'notes-kit');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'plugin.yaml'), manifestText({ id: 'npm-db', version: '1.2.3' }));
      await writeFile(
        join(run.cwd, 'package-lock.json'),
        JSON.stringify({
          packages: { 'node_modules/notes-kit': { version: '1.2.3', integrity: 'sha512-fake' } },
        }),
      );
      return { stdout: '' };
    };
    const w = await world({ runner: fake });
    const folder = await makeBundle({ refs: ['npm:notes-kit@1.2.3'] });
    await w.installer.install(folder, { approve: yes });
    expect(w.runs).toHaveLength(1);
    expect(w.runs[0]?.args).toContain('--ignore-scripts');
    expect(w.runs[0]?.args).toContain('notes-kit@1.2.3');
    expect(w.plugins.get('npm-db')?.origin).toMatchObject({ kind: 'npm', name: 'notes-kit' });
    expect(await eventsOf(w.store, 'bundle.plugin.installed')).toEqual([
      expect.objectContaining({ source: 'npm', reference: 'npm:notes-kit@1.2.3' }),
    ]);
  });
});

describe('an embedded plugin', () => {
  it('needs its plugin.yaml, at the root of its folder', async () => {
    const w = await world();
    const folder = await makeBundle({
      files: embedded('notes', { 'server.js': '// nothing else\n' }),
    });
    await expect(w.installer.preview(folder)).rejects.toThrow(/plugin\.yaml/);
  });

  it('is a folder: a file straight under plugins/ is refused', async () => {
    const w = await world();
    const folder = await makeBundle({ files: [{ path: 'plugins/plugin.yaml', text: 'id: x\n' }] });
    await expect(w.installer.preview(folder)).rejects.toThrow(/plugins\/<folder>\/<file>/);
  });

  it('is covered by the hashes of the manifest: a changed file is refused', async () => {
    const w = await world();
    const folder = await makeBundle({ files: notesFiles() });
    await writeFile(join(folder, 'plugins', 'notes', 'server.js'), '// changed after signing\n');
    await expect(w.installer.preview(folder)).rejects.toThrow();
    expect(w.plugins.list()).toEqual([]);
  });

  it('is refused when its manifest is not valid, naming the folder', async () => {
    const w = await world();
    const folder = await makeBundle({ files: embedded('notes', { 'plugin.yaml': 'id: nope\n' }) });
    await expect(w.installer.preview(folder)).rejects.toThrow(/plugins\/notes/);
  });

  it('is refused when a role of a tool does not exist', async () => {
    // As in the daemon, a registry is in place: with none, any well-formed <owner>/<role> passes.
    setActiveRoleRegistry(new RoleRegistry());
    const w = await world();
    const manifest = manifestText({ id: 'notes' }).replace('[actor, critic]', '[nobody/ghost]');
    const folder = await makeBundle({ files: embedded('notes', { 'plugin.yaml': manifest }) });
    await expect(w.installer.preview(folder)).rejects.toThrow(InvalidInput);
  });

  it('is refused when two plugins of the bundle have the same id', async () => {
    const w = await world();
    const folder = await makeBundle({
      files: [
        ...embedded('one', { 'plugin.yaml': manifestText({ id: 'twin' }) }),
        ...embedded('two', { 'plugin.yaml': manifestText({ id: 'twin' }) }),
      ],
    });
    await expect(w.installer.preview(folder)).rejects.toThrow(/also in/);
  });
});

describe('who owns a plugin', () => {
  it('a plugin installed with ot plugin install is not taken over by a bundle', async () => {
    const w = await world();
    const folder = await writePluginFolder(join(w.work, 'mine'), { id: 'notes' });
    await w.pluginInstaller.install(folder);
    const bundle = await makeBundle({ files: notesFiles() });
    await expect(w.installer.install(bundle, { approve: yes })).rejects.toThrow(Conflict);
    expect(w.plugins.get('notes')?.bundle).toBeUndefined();
  });

  it('a plugin of one bundle is not taken over by another bundle', async () => {
    const w = await world();
    await w.installer.install(await makeBundle({ files: notesFiles() }), { approve: yes });
    const other = await makeBundle({ id: 'other-kit', files: notesFiles() });
    await expect(w.installer.install(other, { approve: yes })).rejects.toThrow(Conflict);
    expect(w.plugins.get('notes')?.bundle?.id).toBe('review-kit');
  });

  it('ot plugin update and remove refuse a plugin that belongs to a bundle', async () => {
    const w = await world();
    await w.installer.install(await makeBundle({ files: notesFiles() }), { approve: yes });
    await expect(w.pluginInstaller.remove('notes')).rejects.toThrow(Conflict);
    await expect(w.pluginInstaller.update('notes')).rejects.toThrow(Conflict);
    expect(w.plugins.get('notes')).toBeDefined();
  });
});

describe('removing, disabling and enabling the bundle', () => {
  it('cannot be removed while a plugin is on; after disable it removes plugin and folder', async () => {
    const w = await world({ plugin: { enable: 'on_install' } });
    await w.installer.install(await makeBundle({ files: notesFiles() }), { approve: yes });
    const dir = w.plugins.get('notes')?.dir ?? '';
    await expect(w.installer.remove('review-kit')).rejects.toThrow(Conflict);
    expect(w.plugins.get('notes')).toBeDefined();

    await w.installer.disable('review-kit');
    expect(w.plugins.activeFor('scn-1')).toEqual([]);
    expect(w.plugins.activeFor('scn-2')).toEqual([]);

    await w.installer.remove('review-kit');
    expect(w.plugins.get('notes')).toBeUndefined();
    expect(await exists(dir)).toBe(false);
  });

  it('enable turns the plugins on again only when bundles.plugins.enable is on_install', async () => {
    const w = await world({ plugin: { enable: 'on_install' } });
    await w.installer.install(await makeBundle({ files: notesFiles() }), { approve: yes });
    await w.installer.disable('review-kit');
    w.plugin = { ...w.plugin, enable: 'ask' };
    await w.installer.enable('review-kit');
    expect(w.plugins.activeFor('scn-1')).toEqual([]);
    await w.installer.disable('review-kit');
    w.plugin = { ...w.plugin, enable: 'on_install' };
    await w.installer.enable('review-kit');
    expect(w.plugins.activeFor('scn-1').map((plugin) => plugin.id)).toEqual(['notes']);
  });
});

describe('a failure while installing', () => {
  it('undoes the plugins that were put in place and leaves no folder', async () => {
    const w = await world({
      plugin: { enable: 'on_install' },
      projects: () => Promise.reject(new Error('the scenarios could not be listed')),
    });
    const repo = await gitPlugin(w);
    const folder = await makeBundle({
      files: notesFiles(),
      refs: [`git:${repo.url}#${repo.commit}`],
    });
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(/scenarios/);
    expect(w.plugins.list()).toEqual([]);
    expect(await exists(join(w.dataDir, 'plugins', 'notes'))).toBe(false);
    expect(await exists(join(w.dataDir, 'plugins', 'cited-db'))).toBe(false);
    expect(await eventsOf(w.store, 'bundle.plugin.installed')).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it('a preview leaves nothing behind: no plugin, no folder, no staging', async () => {
    const w = await world();
    const repo = await gitPlugin(w);
    const folder = await makeBundle({
      files: notesFiles(),
      refs: [`git:${repo.url}#${repo.commit}`],
    });
    const preview = await w.installer.preview(folder);
    expect(preview.sections[0]?.items).toHaveLength(2);
    expect(preview.sections[0]?.items.every((item) => item.manifestHash?.length === 64)).toBe(true);
    expect(w.plugins.list()).toEqual([]);
    expect(await exists(join(w.dataDir, 'plugins', 'notes'))).toBe(false);
    expect(await readdir(pluginPaths(w.dataDir).staging).catch(() => [])).toEqual([]);
  });

  it('updates a cited plugin when a new version of the bundle names another commit', async () => {
    const w = await world();
    const repo = await gitPlugin(w);
    const first = await makeBundle({ refs: [`git:${repo.url}#${repo.commit}`] });
    await w.installer.install(first, { approve: yes });
    await writeFile(join(repo.dir, 'server.js'), '// changed\n');
    const next = await commitAll(repo, w.work, 'second');
    const second = await makeBundle({ version: '1.1.0', refs: [`git:${repo.url}#${next}`] });
    const result = await w.installer.install(second, { approve: yes });
    expect(result.status).toBe('updated');
    expect(w.plugins.get('cited-db')?.origin).toMatchObject({ kind: 'git', commit: next });
  });
});
