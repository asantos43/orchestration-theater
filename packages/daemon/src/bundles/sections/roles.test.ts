// SPDX-License-Identifier: MPL-2.0
import { join } from 'node:path';
import { RoleRegistry } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  removeTempFolders,
  tempFolder,
  writeBundleFolder,
  type BundleFile,
} from '../bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS } from '../config.js';
import { BundleInstaller, type BundlePreview } from '../install.js';
import { BundleRegistry, bundlePaths } from '../registry.js';
import { BundleSectionRegistry } from '../sections.js';
import {
  BundleRolesStore,
  bundleRolesFile,
  createRolesSection,
  restoreBundleRoles,
  roleRef,
  type RolesSectionDeps,
} from './roles.js';

afterEach(removeTempFolders);

interface World {
  readonly roles: RoleRegistry;
  readonly rolesStore: BundleRolesStore;
  readonly registry: BundleRegistry;
  readonly installer: BundleInstaller;
  readonly errors: string[];
  readonly register: RolesSectionDeps['register'];
}

async function world(maxRoles?: number): Promise<World> {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const paths = bundlePaths(await tempFolder());
  const registry = new BundleRegistry(paths.file);
  const roles = new RoleRegistry();
  const rolesStore = new BundleRolesStore(bundleRolesFile(await tempFolder()));
  const errors: string[] = [];
  const logger = { error: (_fields: unknown, message: string) => errors.push(message) };
  const register: RolesSectionDeps['register'] = (input, source, options) =>
    roles.register(input, source, options);
  const sections = new BundleSectionRegistry().register(
    createRolesSection({ registry: roles, register, store: rolesStore, logger }),
  );
  const installer = new BundleInstaller({
    sections,
    registry,
    settings: () => ({
      packages: DEFAULT_BUNDLES_SETTINGS.packages,
      sections: {
        workflows: DEFAULT_BUNDLES_SETTINGS.sections.workflows,
        roles: { max_roles: maxRoles ?? DEFAULT_BUNDLES_SETTINGS.sections.roles.max_roles },
        scenarios: DEFAULT_BUNDLES_SETTINGS.sections.scenarios,
      },
      plugins: DEFAULT_BUNDLES_SETTINGS.plugins,
    }),
    stagingDir: paths.staging,
    events: store.events,
    logger,
    clock: new FakeClock(),
    env: { PATH: process.env.PATH },
    cwd: await tempFolder(),
  });
  return { roles, rolesStore, registry, installer, errors, register };
}

function roleYaml(name: string, extra: string[] = []): string {
  return [`id: ${name}`, `name: ${name}`, `summary: The role ${name}.`, ...extra, ''].join('\n');
}

async function makeBundle(files: readonly BundleFile[], id = 'acme', version = '1.0.0') {
  const root = await tempFolder();
  await writeBundleFolder(root, {
    id,
    version,
    files: [],
    extraSections: [{ name: 'roles', files }],
  });
  return root;
}

const yes = (): boolean => true;

describe('the roles section of a bundle (Phase 11c, P3)', () => {
  it('shows the roles and their ceiling in the preview, then registers them as <bundle>/<role>', async () => {
    const w = await world();
    const folder = await makeBundle([
      {
        path: 'roles/legal.yaml',
        text: roleYaml('legal', ['extends: reviewer', 'tools: [view_diff]']),
      },
      {
        path: 'roles/scribe.yaml',
        text: roleYaml('scribe', ['max_effect: local_write', 'plugins: [notes]']),
      },
    ]);
    const seen: BundlePreview[] = [];
    const result = await w.installer.install(folder, {
      approve: (preview) => {
        seen.push(preview);
        return true;
      },
    });
    expect(result.status).toBe('installed');
    expect(result.saved).toEqual([
      { section: 'roles', ref: 'acme/legal', active: true },
      { section: 'roles', ref: 'acme/scribe', active: true },
    ]);
    expect(seen[0]?.sections).toEqual([
      {
        name: 'roles',
        items: [
          {
            ref: 'acme/legal',
            path: 'roles/legal.yaml',
            description: 'The role legal.',
            maxEffect: 'read',
            extends: 'reviewer',
          },
          {
            ref: 'acme/scribe',
            path: 'roles/scribe.yaml',
            description: 'The role scribe.',
            maxEffect: 'local_write',
            extends: null,
          },
        ],
      },
    ]);
    expect(seen[0]?.permissions).toMatchObject({
      tools: ['view_diff'],
      plugins: ['notes'],
      effects: ['role_local_write'],
    });
    expect(w.roles.get('acme/legal')).toMatchObject({
      origin: 'bundle',
      owner: 'acme',
      extends: 'reviewer',
      max_effect: 'read',
    });
    expect(w.roles.get('acme/scribe')?.max_effect).toBe('local_write');
    expect(await w.rolesStore.get('acme')).toMatchObject({
      legal: { extends: 'reviewer' },
      scribe: { max_effect: 'local_write' },
    });
    expect(await w.registry.get('acme')).toMatchObject({
      sections: { roles: ['acme/legal', 'acme/scribe'] },
    });
  });

  it('puts the ceiling and the extends in every item of the preview, a new role at read too (P17c)', async () => {
    const w = await world();
    const folder = await makeBundle([
      { path: 'roles/doer.yaml', text: roleYaml('doer', ['extends: actor', 'max_effect: read']) },
      { path: 'roles/plain.yaml', text: roleYaml('plain') },
    ]);
    const seen: BundlePreview[] = [];
    // Not approving ends the install with an error: the preview is what this test reads.
    await expect(
      w.installer.install(folder, {
        approve: (preview) => {
          seen.push(preview);
          return false;
        },
      }),
    ).rejects.toThrow('was not approved');
    const items = seen[0]?.sections.find((section) => section.name === 'roles')?.items;
    expect(items).toMatchObject([
      { ref: 'acme/doer', maxEffect: 'read', extends: 'actor' },
      { ref: 'acme/plain', maxEffect: 'read', extends: null },
    ]);
    // a ceiling of `read` brings no permission, as before: `permissions.effects` is unchanged
    expect(seen[0]?.permissions.effects).toEqual([]);
  });

  it('refuses a name that is official, with the whole bundle, and registers nothing', async () => {
    const w = await world();
    const folder = await makeBundle([
      { path: 'roles/ok.yaml', text: roleYaml('ok') },
      { path: 'roles/reviewer.yaml', text: roleYaml('reviewer') },
    ]);
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(
      /roles\/reviewer\.yaml: protected/,
    );
    expect(w.roles.has('acme/ok')).toBe(false);
    expect(await w.rolesStore.get('acme')).toBeUndefined();
  });

  it('refuses an extends that is not official, a file that is not YAML and a repeated name', async () => {
    const w = await world();
    const bad = await makeBundle([
      { path: 'roles/a.yaml', text: roleYaml('a', ['extends: nobody']) },
      { path: 'roles/b.yaml', text: 'id: [unclosed\n' },
    ]);
    await expect(w.installer.install(bad, { approve: yes })).rejects.toThrow(
      /unknown_extends[\s\S]*not valid YAML/,
    );
    const twice = await makeBundle([
      { path: 'roles/a.yaml', text: roleYaml('same') },
      { path: 'roles/b.yaml', text: roleYaml('same') },
    ]);
    await expect(w.installer.install(twice, { approve: yes })).rejects.toThrow(
      /already in the bundle/,
    );
  });

  it('keeps to bundles.sections.roles.max_roles', async () => {
    const w = await world(1);
    const folder = await makeBundle([
      { path: 'roles/a.yaml', text: roleYaml('a') },
      { path: 'roles/b.yaml', text: roleYaml('b') },
    ]);
    await expect(w.installer.preview(folder)).rejects.toThrow(/max_roles/);
  });

  it('takes the roles out on disable, brings them back on enable, deletes them on remove', async () => {
    const w = await world();
    const folder = await makeBundle([{ path: 'roles/a.yaml', text: roleYaml('a') }]);
    await w.installer.install(folder, { approve: yes });
    expect(w.roles.has('acme/a')).toBe(true);
    await w.installer.disable('acme');
    expect(w.roles.has('acme/a')).toBe(false);
    expect(await w.rolesStore.get('acme')).toBeDefined();
    await w.installer.enable('acme');
    expect(w.roles.has('acme/a')).toBe(true);
    await w.installer.remove('acme');
    expect(w.roles.has('acme/a')).toBe(false);
    expect(await w.rolesStore.get('acme')).toBeUndefined();
  });

  it('an update replaces the roles of the bundle, with no collision with its earlier version', async () => {
    const w = await world();
    await w.installer.install(
      await makeBundle([{ path: 'roles/a.yaml', text: roleYaml('a') }], 'acme', '1.0.0'),
      { approve: yes },
    );
    await w.installer.install(
      await makeBundle(
        [{ path: 'roles/a.yaml', text: roleYaml('a', ['max_effect: local_write']) }],
        'acme',
        '1.1.0',
      ),
      { approve: yes },
    );
    expect(w.roles.get('acme/a')?.max_effect).toBe('local_write');
    expect(w.roles.list().filter((role) => role.owner === 'acme')).toHaveLength(1);
  });
});

describe('BundleRolesStore and restoreBundleRoles', () => {
  it('saves, reads, replaces and forgets the contracts of a bundle', async () => {
    const store = new BundleRolesStore(join(await tempFolder(), 'bundles', 'roles.json'));
    expect(await store.get('acme')).toBeUndefined();
    const contract = { id: 'a', name: 'A', summary: 'S.' };
    await store.put('acme', { a: { ...contract, tools: [], plugins: [] } } as never);
    expect(await store.get('acme')).toMatchObject({ a: { name: 'A' } });
    await store.remove('acme');
    await store.remove('acme');
    expect(await store.get('acme')).toBeUndefined();
  });

  it('registers again the roles of the bundles that are enabled, and only those', async () => {
    const w = await world();
    await w.installer.install(await makeBundle([{ path: 'roles/a.yaml', text: roleYaml('a') }]), {
      approve: yes,
    });
    await w.installer.install(
      await makeBundle([{ path: 'roles/b.yaml', text: roleYaml('b') }], 'other'),
      { approve: yes },
    );
    await w.installer.disable('other');

    const fresh = new RoleRegistry();
    const errors: string[] = [];
    const restored = await restoreBundleRoles({
      bundles: { list: () => w.registry.list() },
      store: w.rolesStore,
      register: (input, source, options) => fresh.register(input, source, options),
      logger: { error: (_fields: unknown, message: string) => errors.push(message) },
    });
    expect(restored).toEqual(['acme/a']);
    expect(fresh.has('acme/a')).toBe(true);
    expect(fresh.has('other/b')).toBe(false);
    expect(errors).toEqual([]);
  });

  it('logs and goes on when the contracts of a bundle are gone', async () => {
    const w = await world();
    await w.installer.install(await makeBundle([{ path: 'roles/a.yaml', text: roleYaml('a') }]), {
      approve: yes,
    });
    await w.rolesStore.remove('acme');
    const errors: string[] = [];
    const restored = await restoreBundleRoles({
      bundles: { list: () => w.registry.list() },
      store: w.rolesStore,
      register: w.register,
      logger: { error: (_fields: unknown, message: string) => errors.push(message) },
    });
    expect(restored).toEqual([]);
    expect(errors).toEqual(['the roles of a bundle are not in the store']);
  });

  it('roleRef writes <bundle>/<role>', () => {
    expect(roleRef('acme', 'legal')).toBe('acme/legal');
  });
});
