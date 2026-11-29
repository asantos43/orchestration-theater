// SPDX-License-Identifier: MPL-2.0
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AdapterUnavailable, Conflict, InvalidInput, NotFound } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORKFLOWS_SETTINGS } from '../workflows/config.js';
import { WorkflowLibrary } from '../workflows/library.js';
import {
  describeWithSshKeygen,
  fileUrl,
  generateTestKey,
  gitCommitAll,
  gitInit,
  removeTempFolders,
  tempFolder,
  workflowYaml,
  writeBundleFolder,
  type TestKey,
} from './bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS, type BundlePackagesSettings } from './config.js';
import {
  BundleInstaller,
  decidePolicy,
  originText,
  type BundleInstallerDeps,
  type BundlePreview,
} from './install.js';
import { BundleRegistry, bundlePaths } from './registry.js';
import { BundleSectionRegistry, type BundleSection } from './sections.js';
import { createWorkflowsSection, type WorkflowsSectionDeps } from './sections/workflows.js';
import { parseTrustedKey, type KeygenRunner, type SignatureCheck } from './sshsig.js';

afterEach(removeTempFolders);

interface World {
  readonly store: InMemoryStore;
  readonly library: WorkflowLibrary;
  readonly registry: BundleRegistry;
  readonly sections: BundleSectionRegistry;
  readonly installer: BundleInstaller;
  readonly staging: string;
  readonly errors: string[];
  settings: BundlePackagesSettings;
}

interface WorldExtra extends Partial<BundleInstallerDeps> {
  readonly validateOptions?: WorkflowsSectionDeps['validateOptions'];
  readonly maxWorkflows?: number;
}

async function world(
  packages: Partial<BundlePackagesSettings> = {},
  extra: WorldExtra = {},
): Promise<World> {
  const { validateOptions, maxWorkflows, ...deps } = extra;
  const store = new InMemoryStore({ clock: new FakeClock() });
  const library = new WorkflowLibrary({ store, settings: () => DEFAULT_WORKFLOWS_SETTINGS });
  const paths = bundlePaths(await tempFolder());
  const registry = new BundleRegistry(paths.file);
  const errors: string[] = [];
  const logger = { error: (_fields: unknown, message: string) => errors.push(message) };
  const sections = new BundleSectionRegistry().register(
    createWorkflowsSection({ library, validateOptions, logger }),
  );
  const state = { packages: { ...DEFAULT_BUNDLES_SETTINGS.packages, ...packages } };
  const installer = new BundleInstaller({
    sections,
    registry,
    settings: () => ({
      packages: state.packages,
      sections: {
        workflows: {
          max_workflows: maxWorkflows ?? DEFAULT_BUNDLES_SETTINGS.sections.workflows.max_workflows,
        },
        roles: DEFAULT_BUNDLES_SETTINGS.sections.roles,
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
    ...deps,
  });
  return {
    store,
    library,
    registry,
    sections,
    installer,
    staging: paths.staging,
    errors,
    get settings() {
      return state.packages;
    },
    set settings(value) {
      state.packages = value;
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

interface MakeBundle {
  readonly id?: string;
  readonly version?: string;
  readonly workflows?: readonly { id: string; version: string; requiresTools?: string[] }[];
  readonly signWith?: TestKey;
  readonly namespace?: string;
  readonly requires?: string;
}

/** A bundle folder with one workflow (or the ones asked for); returns the folder. */
async function makeBundle(options: MakeBundle = {}): Promise<string> {
  const root = await tempFolder();
  const version = options.version ?? '1.0.0';
  const workflows = options.workflows ?? [{ id: 'review', version }];
  await writeBundleFolder(root, {
    id: options.id ?? 'review-kit',
    version,
    description: 'Review workflows',
    files: workflows.map((workflow) => ({
      path: `workflows/${workflow.id}-${workflow.version}.yaml`,
      text: workflowYaml(workflow.id, workflow.version, {
        ...(workflow.requiresTools === undefined ? {} : { requiresTools: workflow.requiresTools }),
      }),
    })),
    ...(options.signWith === undefined ? {} : { signWith: options.signWith }),
    ...(options.namespace === undefined ? {} : { namespace: options.namespace }),
    ...(options.requires === undefined ? {} : { requires: options.requires }),
  });
  return root;
}

const yes = (): boolean => true;
const no = (): boolean => false;

async function versionsOf(w: World, id = 'review'): Promise<string[]> {
  return (await w.library.list({ workflowId: id })).map(
    (record) => `${record.version}:${record.state}`,
  );
}

describe('the signature policy', () => {
  const check = (state: SignatureCheck['state']): SignatureCheck => ({
    state,
    signer: null,
    detail: state,
  });
  const policy = (
    signature: 'verify_if_present' | 'require' | 'off',
    unsigned: 'confirm' | 'reject',
    state: SignatureCheck['state'],
  ) => decidePolicy({ signature, unsigned }, check(state));

  it('lets verified and skipped through without a reason to confirm', () => {
    for (const mode of ['verify_if_present', 'require', 'off'] as const) {
      expect(policy(mode, 'reject', 'verified')).toEqual({ kind: 'ready', confirm: [] });
    }
    expect(policy('off', 'reject', 'skipped')).toEqual({ kind: 'ready', confirm: [] });
  });

  it('always refuses an invalid signature', () => {
    for (const mode of ['verify_if_present', 'require'] as const) {
      expect(policy(mode, 'confirm', 'invalid')).toMatchObject({
        kind: 'refused',
        reason: 'invalid',
      });
    }
  });

  it('asks for what is not verified when unsigned is confirm, refuses it when reject', () => {
    expect(policy('verify_if_present', 'confirm', 'absent')).toEqual({
      kind: 'ready',
      confirm: ['unsigned'],
    });
    expect(policy('verify_if_present', 'confirm', 'unverified')).toEqual({
      kind: 'ready',
      confirm: ['unsigned'],
    });
    expect(policy('verify_if_present', 'reject', 'absent')).toMatchObject({
      kind: 'refused',
      reason: 'not_signed',
    });
    expect(policy('verify_if_present', 'reject', 'unverified')).toMatchObject({
      kind: 'refused',
      reason: 'not_verified',
    });
  });

  it('refuses what is not verified when signature is require, whatever unsigned says', () => {
    expect(policy('require', 'confirm', 'absent')).toMatchObject({ reason: 'not_signed' });
    expect(policy('require', 'confirm', 'unverified')).toMatchObject({ reason: 'not_verified' });
  });
});

describe('originText', () => {
  it('writes an origin the way the Producer would type it', () => {
    expect(originText({ kind: 'file', path: '/work/kit' })).toBe('/work/kit');
    expect(
      originText({
        kind: 'git',
        url: 'https://example.invalid/kit.git',
        ref: 'v1',
        commit: 'a'.repeat(40),
      }),
    ).toBe('git:https://example.invalid/kit.git#v1');
  });
});

describe('installing a folder with no signature', () => {
  it('shows the preview, and installs it once the Producer approves', async () => {
    const w = await world();
    const folder = await makeBundle({ workflows: [{ id: 'review', version: '1.0.0' }] });
    const seen: BundlePreview[] = [];
    const result = await w.installer.install(folder, {
      approve: (preview) => {
        seen.push(preview);
        return true;
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      bundleId: 'review-kit',
      version: '1.0.0',
      description: 'Review workflows',
      requires: null,
      origin: { kind: 'file', path: folder },
      sections: [
        {
          name: 'workflows',
          items: [{ ref: 'review@1.0.0', path: 'workflows/review-1.0.0.yaml' }],
        },
      ],
      previousVersion: null,
      signature: { state: 'absent' },
      outcome: { kind: 'ready', confirm: ['unsigned'] },
    });
    expect(seen[0]?.permissions.publicWrites).toEqual(['comment']);
    expect(seen[0]?.newPermissions).toContain('public_write:comment');
    expect(result.status).toBe('installed');
    expect(result.saved).toEqual([{ section: 'workflows', ref: 'review@1.0.0', active: true }]);
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
    expect((await w.library.get('review', '1.0.0'))?.packageId).toBe('review-kit');
    expect(await w.registry.get('review-kit')).toMatchObject({
      version: '1.0.0',
      signature: 'absent',
      confirmedUnsigned: true,
      enabled: true,
      sections: { workflows: ['review@1.0.0'] },
      origin: { kind: 'file', path: folder },
    });
    expect(await eventsOf(w.store, 'bundle.installed')).toEqual([
      expect.objectContaining({
        bundleId: 'review-kit',
        version: '1.0.0',
        signature: 'absent',
        confirmedUnsigned: true,
        sections: { workflows: ['review@1.0.0'] },
      }),
    ]);
    expect(await eventsOf(w.store, 'bundle.updated')).toEqual([]);
  });

  it('installs nothing when the Producer does not approve', async () => {
    const w = await world();
    await expect(w.installer.install(await makeBundle(), { approve: no })).rejects.toThrow(
      /was not approved/,
    );
    expect(await w.library.list()).toEqual([]);
    expect(await w.registry.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.installed')).toEqual([]);
  });

  it('refuses it with `unsigned: reject`, writes the event and never asks', async () => {
    const w = await world({ unsigned: 'reject' });
    const approve = vi.fn(yes);
    await expect(w.installer.install(await makeBundle(), { approve })).rejects.toThrow(
      InvalidInput,
    );
    expect(approve).not.toHaveBeenCalled();
    expect(await w.library.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.signature_failed')).toEqual([
      expect.objectContaining({
        bundleId: 'review-kit',
        mode: 'verify_if_present',
        unsigned: 'reject',
        reason: 'not_signed',
      }),
    ]);
  });

  it('refuses it with `signature: require`, even with `unsigned: confirm`', async () => {
    const w = await world({ signature: 'require', unsigned: 'confirm' });
    await expect(w.installer.install(await makeBundle(), { approve: yes })).rejects.toThrow(
      /signature is require/,
    );
    expect(await eventsOf(w.store, 'bundle.signature_failed')).toEqual([
      expect.objectContaining({ mode: 'require', reason: 'not_signed' }),
    ]);
  });

  it('does not look at signatures with `signature: off`', async () => {
    const w = await world({ signature: 'off' });
    const folder = await makeBundle();
    await writeFile(join(folder, 'bundle.yaml.sshsig'), 'garbage');
    const approve = vi.fn((preview: BundlePreview) => preview.outcome.kind === 'ready');
    const result = await w.installer.install(folder, { approve });
    expect(result.preview.signature.state).toBe('skipped');
    expect(result.preview.outcome).toEqual({ kind: 'ready', confirm: [] });
    expect(await w.registry.get('review-kit')).toMatchObject({ confirmedUnsigned: false });
  });

  it('previews without saving or writing an event', async () => {
    const w = await world();
    const preview = await w.installer.preview(await makeBundle());
    expect(preview.bundleId).toBe('review-kit');
    expect(await w.library.list()).toEqual([]);
    expect(await w.registry.list()).toEqual([]);
    expect((await w.store.events.readFrom(0, 100)).length).toBe(0);
  });
});

describeWithSshKeygen('acceptance: signatures checked with ssh-keygen -Y verify', () => {
  it('installs a bundle that a trusted key signed, without needing a confirmation', async () => {
    const key = generateTestKey();
    const w = await world({ trusted_keys: [key.publicLine], unsigned: 'reject' });
    const result = await w.installer.install(await makeBundle({ signWith: key }), {
      approve: yes,
    });
    expect(result.preview.signature).toMatchObject({
      state: 'verified',
      signer: parseTrustedKey(key.publicLine).fingerprint,
    });
    expect(result.preview.outcome).toEqual({ kind: 'ready', confirm: [] });
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
    expect(await w.registry.get('review-kit')).toMatchObject({
      signature: 'verified',
      confirmedUnsigned: false,
    });
  });

  it('refuses an invalid signature, even when the Producer would approve', async () => {
    const key = generateTestKey();
    const w = await world({ trusted_keys: [key.publicLine], unsigned: 'confirm' });
    const folder = await makeBundle({ signWith: key });
    // The manifest changes after it was signed: the signature no longer matches it.
    const manifest = join(folder, 'bundle.yaml');
    await writeFile(manifest, `${await readFile(manifest, 'utf8')}# edited\n`);
    const approve = vi.fn(yes);
    await expect(w.installer.install(folder, { approve })).rejects.toThrow(/does not accept/);
    expect(approve).not.toHaveBeenCalled();
    expect(await w.library.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.signature_failed')).toEqual([
      expect.objectContaining({
        reason: 'invalid',
        unsigned: 'confirm',
        mode: 'verify_if_present',
      }),
    ]);
  });

  it('refuses a signature made for another namespace', async () => {
    const key = generateTestKey();
    const w = await world({ trusted_keys: [key.publicLine] });
    const folder = await makeBundle({ signWith: key, namespace: 'otheater-release' });
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(/namespace/);
    expect(await eventsOf(w.store, 'bundle.signature_failed')).toEqual([
      expect.objectContaining({ reason: 'invalid' }),
    ]);
  });

  it('refuses a signature made for the namespace of the old packages', async () => {
    const key = generateTestKey();
    const w = await world({ trusted_keys: [key.publicLine] });
    const folder = await makeBundle({ signWith: key, namespace: 'otheater-workflow-package' });
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(/namespace/);
  });

  it('treats a key that is not trusted as not verified: it asks, or refuses with `reject`', async () => {
    const signer = generateTestKey();
    const other = generateTestKey();
    const folder = await makeBundle({ signWith: signer });

    const asks = await world({ trusted_keys: [other.publicLine], unsigned: 'confirm' });
    const preview = await asks.installer.preview(folder);
    expect(preview.signature.state).toBe('unverified');
    expect(preview.outcome).toEqual({ kind: 'ready', confirm: ['unsigned'] });
    await asks.installer.install(folder, { approve: yes });
    expect(await asks.registry.get('review-kit')).toMatchObject({
      signature: 'unverified',
      confirmedUnsigned: true,
    });

    const rejects = await world({ trusted_keys: [other.publicLine], unsigned: 'reject' });
    await expect(rejects.installer.install(folder, { approve: yes })).rejects.toThrow(InvalidInput);
    expect(await eventsOf(rejects.store, 'bundle.signature_failed')).toEqual([
      expect.objectContaining({ reason: 'not_verified', unsigned: 'reject' }),
    ]);
  });
});

describe('without ssh-keygen', () => {
  const missing: KeygenRunner = () => Promise.reject(new AdapterUnavailable('not found'));

  it('counts a signed bundle as not verified and follows `unsigned`', async () => {
    const key = generateTestKey();
    const folder = await makeBundle({ signWith: key });
    const asks = await world(
      { trusted_keys: [key.publicLine], unsigned: 'confirm' },
      { keygenRunner: missing },
    );
    const preview = await asks.installer.preview(folder);
    expect(preview.signature.state).toBe('unverified');
    expect(preview.signature.detail).toMatch(/ssh-keygen is not available/);
    expect(preview.outcome).toEqual({ kind: 'ready', confirm: ['unsigned'] });
    await asks.installer.install(folder, { approve: yes });
    expect(await versionsOf(asks)).toEqual(['1.0.0:active']);

    const rejects = await world(
      { trusted_keys: [key.publicLine], unsigned: 'reject' },
      { keygenRunner: missing },
    );
    await expect(rejects.installer.install(folder, { approve: yes })).rejects.toThrow(InvalidInput);
    expect(await rejects.library.list()).toEqual([]);

    const requires = await world(
      { trusted_keys: [key.publicLine], signature: 'require' },
      { keygenRunner: missing },
    );
    await expect(requires.installer.install(folder, { approve: yes })).rejects.toThrow(
      /signature is require/,
    );
  });
});

describe('a bundle that is a git repository', () => {
  async function repoWithBundle(): Promise<{ root: string; first: string }> {
    const root = await tempFolder();
    await gitInit(root);
    await writeBundleFolder(root, {
      id: 'review-kit',
      version: '1.0.0',
      files: [{ path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') }],
    });
    return { root, first: await gitCommitAll(root, 'one') };
  }

  it('pins a branch to the commit at the install, and a moved ref changes nothing installed', async () => {
    const { root, first } = await repoWithBundle();
    const w = await world();
    const origin = `git:${fileUrl(root)}#main`;
    const result = await w.installer.install(origin, { approve: yes });
    expect(result.preview.origin).toEqual({
      kind: 'git',
      url: fileUrl(root),
      ref: 'main',
      commit: first,
    });
    expect(await w.registry.get('review-kit')).toMatchObject({
      version: '1.0.0',
      origin: { kind: 'git', ref: 'main', commit: first },
    });

    // The branch moves at the remote: a new version of the bundle is published on `main`.
    await writeBundleFolder(root, {
      id: 'review-kit',
      version: '1.1.0',
      files: [{ path: 'workflows/review.yaml', text: workflowYaml('review', '1.1.0') }],
    });
    const second = await gitCommitAll(root, 'two');
    expect(second).not.toBe(first);

    // Nothing that is installed changed.
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
    expect(await w.registry.get('review-kit')).toMatchObject({
      version: '1.0.0',
      origin: { commit: first },
    });
    // Looking again is what resolves the ref again, and it is a new install that shows the change.
    const next = await w.installer.preview(origin);
    expect(next).toMatchObject({
      version: '1.1.0',
      previousVersion: '1.0.0',
      origin: { commit: second },
    });
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
  });

  it('installs what a commit holds when the ref is the commit', async () => {
    const { root, first } = await repoWithBundle();
    const w = await world();
    const result = await w.installer.install(`git:${fileUrl(root)}#${first}`, { approve: yes });
    expect(result.preview.origin).toMatchObject({ kind: 'git', commit: first });
  });

  it('is refused when `bundles.packages.sources` does not allow git, and for npm', async () => {
    const { root } = await repoWithBundle();
    const w = await world({ sources: ['file'] });
    await expect(w.installer.install(`git:${fileUrl(root)}`, { approve: yes })).rejects.toThrow(
      /does not allow git/,
    );
    const onlyGit = await world({ sources: ['git'] });
    await expect(onlyGit.installer.install(await makeBundle(), { approve: yes })).rejects.toThrow(
      /does not allow file/,
    );
    await expect(
      onlyGit.installer.install('npm:some-package@1.0.0', { approve: yes }),
    ).rejects.toThrow(/not npm/);
    expect(await eventsOf(onlyGit.store, 'bundle.rejected')).toEqual([
      expect.objectContaining({ reason: 'source_not_allowed' }),
      expect.objectContaining({ reason: 'source_not_allowed' }),
    ]);
  });
});

describe('what a bundle is', () => {
  it('is a folder with bundle.yaml: a single workflow file is refused', async () => {
    const folder = await tempFolder();
    const file = join(folder, 'review.yaml');
    await writeFile(file, workflowYaml('review', '1.0.0'));
    const w = await world();
    await expect(w.installer.install(file, { approve: yes })).rejects.toThrow(/not a bundle/);
    expect(await w.library.list()).toEqual([]);
  });

  it('does not read the package.yaml of Phase 11b', async () => {
    const folder = await makeBundle();
    const { rename } = await import('node:fs/promises');
    await rename(join(folder, 'bundle.yaml'), join(folder, 'package.yaml'));
    const w = await world();
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(
      /bundle.yaml does not exist/,
    );
  });
});

describe('what is checked before anything is saved', () => {
  it('refuses the whole bundle when one workflow is not valid', async () => {
    const w = await world();
    const folder = await makeBundle({
      workflows: [
        { id: 'a', version: '1.0.0' },
        { id: 'b', version: '1.0.0' },
      ],
    });
    await writeFile(join(folder, 'workflows/b-1.0.0.yaml'), 'not: a workflow\n');
    // The manifest hash no longer matches: the bundle is refused before it is validated.
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(InvalidInput);
    expect(await w.library.list()).toEqual([]);

    const bad = await tempFolder();
    await writeBundleFolder(bad, {
      id: 'bad-kit',
      version: '1.0.0',
      files: [
        { path: 'a.yaml', text: workflowYaml('a', '1.0.0') },
        { path: 'b.yaml', text: 'id: b\nversion: 1.0.0\n' },
      ],
    });
    await expect(w.installer.install(bad, { approve: yes })).rejects.toThrow(/b\.yaml/);
    expect(await w.library.list()).toEqual([]);
    expect(await w.registry.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.rejected')).toEqual([
      expect.objectContaining({
        bundleId: null,
        reason: 'manifest',
        path: 'workflows/b-1.0.0.yaml',
      }),
      expect.objectContaining({
        bundleId: 'bad-kit',
        version: '1.0.0',
        reason: 'section_invalid',
        path: 'b.yaml',
      }),
    ]);
  });

  it('refuses a workflow that needs a tool that is not installed', async () => {
    const w = await world(
      {},
      { validateOptions: () => ({ installed: { tools: [], plugins: [] } }) },
    );
    const folder = await makeBundle({
      workflows: [{ id: 'review', version: '1.0.0', requiresTools: ['lint'] }],
    });
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(/not valid/);
    expect(await w.library.list()).toEqual([]);
  });

  it('refuses the same workflow version twice in one bundle', async () => {
    const w = await world();
    const root = await tempFolder();
    await writeBundleFolder(root, {
      id: 'dup-kit',
      version: '1.0.0',
      files: [
        { path: 'a.yaml', text: workflowYaml('review', '1.0.0') },
        { path: 'b.yaml', text: workflowYaml('review', '1.0.0') },
      ],
    });
    await expect(w.installer.install(root, { approve: yes })).rejects.toThrow(
      /already in the bundle/,
    );
  });

  it('refuses a section the daemon does not know, with the path, and writes bundle.rejected', async () => {
    const w = await world();
    const root = await tempFolder();
    await writeBundleFolder(root, {
      id: 'wide-kit',
      version: '1.0.0',
      files: [{ path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') }],
      extraSections: [{ name: 'roles', files: [{ path: 'roles/reviewer.yaml', text: 'id: x\n' }] }],
    });
    await expect(w.installer.install(root, { approve: yes })).rejects.toThrow(
      /roles is a section this OTheater does not know/,
    );
    expect(await w.library.list()).toEqual([]);
    expect(await w.registry.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.rejected')).toEqual([
      expect.objectContaining({
        bundleId: null,
        reason: 'unknown_section',
        path: 'bundle.yaml: roles',
        origin: root,
      }),
    ]);
  });

  it('refuses a bundle that needs a newer OTheater than the one that runs', async () => {
    const w = await world({}, { otheaterVersion: '0.4.0' });
    const folder = await makeBundle({ requires: '0.5.0' });
    await expect(w.installer.install(folder, { approve: yes })).rejects.toThrow(
      /needs OTheater 0.5.0 or newer; this is 0.4.0/,
    );
    expect(await eventsOf(w.store, 'bundle.rejected')).toEqual([
      expect.objectContaining({ reason: 'requires', path: 'bundle.yaml: requires' }),
    ]);
    const enough = await world({}, { otheaterVersion: '0.5.0' });
    const preview = await enough.installer.preview(folder);
    expect(preview.requires).toBe('0.5.0');
  });

  it('keeps to the limits of the files, the bytes and the workflows', async () => {
    const folder = await makeBundle({
      workflows: [
        { id: 'a', version: '1.0.0' },
        { id: 'b', version: '1.0.0' },
      ],
    });
    const files = await world({ max_files: 1 });
    await expect(files.installer.preview(folder)).rejects.toThrow(/max_files/);
    const bytes = await world({ max_bytes: 500 });
    await expect(bytes.installer.preview(folder)).rejects.toThrow(/max_bytes/);
    const many = await world({}, { maxWorkflows: 1 });
    await expect(many.installer.preview(folder)).rejects.toThrow(/max_workflows/);
    expect(await eventsOf(many.store, 'bundle.rejected')).toEqual([
      expect.objectContaining({ reason: 'limits' }),
    ]);
  });

  it('shows the permissions, and an update that adds one asks again', async () => {
    const w = await world();
    await w.installer.install(await makeBundle({ version: '1.0.0' }), { approve: yes });
    const update = await makeBundle({
      version: '1.1.0',
      workflows: [{ id: 'review', version: '1.1.0', requiresTools: ['lint'] }],
    });
    const seen: BundlePreview[] = [];
    const result = await w.installer.install(update, {
      approve: (preview) => {
        seen.push(preview);
        return true;
      },
    });
    expect(seen[0]?.previousVersion).toBe('1.0.0');
    expect(seen[0]?.permissions.tools).toEqual(['lint']);
    expect(seen[0]?.newPermissions).toEqual(['tool:lint']);
    expect(seen[0]?.outcome).toEqual({
      kind: 'ready',
      confirm: ['unsigned', 'new_permissions'],
    });
    expect(result.status).toBe('updated');
    expect((await w.registry.get('review-kit'))?.permissions).toContain('tool:lint');
    expect(await eventsOf(w.store, 'bundle.installed')).toHaveLength(1);
    expect(await eventsOf(w.store, 'bundle.updated')).toEqual([
      expect.objectContaining({
        bundleId: 'review-kit',
        version: '1.1.0',
        previousVersion: '1.0.0',
        newPermissions: ['tool:lint'],
      }),
    ]);
    // The same bundle again adds nothing new.
    const again = await w.installer.preview(update);
    expect(again.newPermissions).toEqual([]);
  });
});

describe('versions never change', () => {
  it('installing the same bundle again changes nothing and asks nothing', async () => {
    const w = await world();
    const folder = await makeBundle();
    await w.installer.install(folder, { approve: yes });
    const approve = vi.fn(yes);
    const again = await w.installer.install(folder, { approve });
    expect(again.status).toBe('unchanged');
    expect(again.saved).toEqual([{ section: 'workflows', ref: 'review@1.0.0', active: true }]);
    expect(approve).not.toHaveBeenCalled();
    expect(await eventsOf(w.store, 'bundle.installed')).toHaveLength(1);
    expect(await eventsOf(w.store, 'bundle.updated')).toEqual([]);
  });

  it('refuses the same version with other content, in the bundle and in the workflow', async () => {
    const w = await world();
    await w.installer.install(await makeBundle(), { approve: yes });
    // Same bundle version, other description: other manifest.
    const root = await tempFolder();
    await writeBundleFolder(root, {
      id: 'review-kit',
      version: '1.0.0',
      description: 'Changed',
      files: [{ path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') }],
    });
    await expect(w.installer.install(root, { approve: yes })).rejects.toThrow(Conflict);
    // Another bundle that brings review@1.0.0 with other content.
    const other = await tempFolder();
    await writeBundleFolder(other, {
      id: 'other-kit',
      version: '1.0.0',
      files: [
        { path: 'review.yaml', text: workflowYaml('review', '1.0.0', { description: 'Other' }) },
      ],
    });
    await expect(w.installer.install(other, { approve: yes })).rejects.toThrow(/other content/);
    // Another bundle that brings the very same workflow: it does not belong to it.
    const same = await tempFolder();
    await writeBundleFolder(same, {
      id: 'same-kit',
      version: '1.0.0',
      files: [{ path: 'review.yaml', text: workflowYaml('review', '1.0.0') }],
    });
    await expect(w.installer.install(same, { approve: yes })).rejects.toThrow(
      /does not belong to the bundle same-kit/,
    );
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
    expect(await eventsOf(w.store, 'bundle.rejected')).toEqual([
      expect.objectContaining({ reason: 'conflict', path: 'bundle.yaml' }),
      expect.objectContaining({ reason: 'conflict', path: 'review.yaml' }),
      expect.objectContaining({ reason: 'conflict', path: 'review.yaml' }),
    ]);
  });
});

describe('bundles.packages.activate', () => {
  async function seed(w: World): Promise<void> {
    await w.library.install(JSON.parse(workflowYaml('review', '0.9.0')), { source: 'user' });
  }

  it('`when_none` keeps the version that is active and activates a workflow with none', async () => {
    const w = await world({ activate: 'when_none' });
    await seed(w);
    await w.installer.install(
      await makeBundle({
        workflows: [
          { id: 'review', version: '1.0.0' },
          { id: 'extra', version: '1.0.0' },
        ],
      }),
      { approve: yes },
    );
    expect(await versionsOf(w, 'review')).toEqual(['0.9.0:active', '1.0.0:inactive']);
    expect(await versionsOf(w, 'extra')).toEqual(['1.0.0:active']);
  });

  it('`always` activates the highest version the bundle brought', async () => {
    const w = await world({ activate: 'always' });
    await seed(w);
    await w.installer.install(
      await makeBundle({
        version: '2.0.0',
        workflows: [
          { id: 'review', version: '1.0.0' },
          { id: 'review', version: '1.5.0' },
        ],
      }),
      { approve: yes },
    );
    expect(await versionsOf(w)).toEqual(['0.9.0:inactive', '1.0.0:inactive', '1.5.0:active']);
  });

  it('`never` only saves', async () => {
    const w = await world({ activate: 'never' });
    const result = await w.installer.install(await makeBundle(), { approve: yes });
    expect(await versionsOf(w)).toEqual(['1.0.0:inactive']);
    expect(result.saved).toEqual([{ section: 'workflows', ref: 'review@1.0.0', active: false }]);
    expect((await w.registry.get('review-kit'))?.enabled).toBe(false);
  });
});

describe('a failure while saving', () => {
  it('removes what it created and puts the active version back', async () => {
    const w = await world({ activate: 'always' });
    await w.library.install(JSON.parse(workflowYaml('review', '0.9.0')), { source: 'user' });
    let calls = 0;
    const failing = {
      install: (...args: Parameters<WorkflowLibrary['install']>) => {
        calls += 1;
        if (calls === 2) return Promise.reject(new Error('disk full'));
        return w.library.install(...args);
      },
      get: w.library.get.bind(w.library),
      active: w.library.active.bind(w.library),
      list: w.library.list.bind(w.library),
      activate: w.library.activate.bind(w.library),
      deactivate: w.library.deactivate.bind(w.library),
      remove: w.library.remove.bind(w.library),
    };
    const logger = { error: (_fields: unknown, message: string) => w.errors.push(message) };
    const installer = new BundleInstaller({
      sections: new BundleSectionRegistry().register(
        createWorkflowsSection({ library: failing, logger }),
      ),
      registry: w.registry,
      settings: () => ({ ...DEFAULT_BUNDLES_SETTINGS, packages: w.settings }),
      stagingDir: w.staging,
      events: w.store.events,
      logger,
      clock: new FakeClock(),
      env: { PATH: process.env.PATH },
      cwd: await tempFolder(),
    });
    const folder = await makeBundle({
      workflows: [
        { id: 'review', version: '1.0.0' },
        { id: 'extra', version: '1.0.0' },
      ],
    });
    await expect(installer.install(folder, { approve: yes })).rejects.toThrow(/disk full/);
    expect(await versionsOf(w, 'review')).toEqual(['0.9.0:active']);
    expect(await w.library.list({ workflowId: 'extra' })).toEqual([]);
    expect(await w.registry.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.installed')).toEqual([]);
  });

  it('undoes the sections already saved when a later one fails', async () => {
    const w = await world({ activate: 'always' });
    const undone: string[] = [];
    const first: BundleSection = {
      ...createWorkflowsSection({ library: w.library, logger: { error: () => undefined } }),
      name: 'workflows',
    };
    const failingSecond: BundleSection = {
      name: 'prompts',
      files: () => [],
      prepare: () =>
        Promise.resolve({
          items: [],
          permissions: { tools: [], plugins: [], effects: [], publicWrites: [] },
          commit: () => Promise.reject(new Error('second section failed')),
          states: () => Promise.resolve([]),
        }),
      checkRemovable: () => Promise.resolve(),
      remove: () => Promise.resolve(),
      enable: () => Promise.resolve(),
      disable: () => Promise.resolve(),
    };
    const wrapped: BundleSection = {
      ...first,
      prepare: async (files, context) => {
        const prepared = await first.prepare(files, context);
        return {
          ...prepared,
          commit: async (commitContext) => {
            const done = await prepared.commit(commitContext);
            return {
              saved: done.saved,
              undo: async () => {
                undone.push('workflows');
                await done.undo();
              },
            };
          },
        };
      },
    };
    const sections = new BundleSectionRegistry().register(wrapped).register(failingSecond);
    // `readBundle` only reads sections that `bundle.yaml` lists, so the bundle lists both.
    const folder = await tempFolder();
    await writeBundleFolder(folder, {
      id: 'two-kit',
      version: '1.0.0',
      files: [{ path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') }],
      extraSections: [{ name: 'prompts', files: [] }],
    });
    const installer = new BundleInstaller({
      sections,
      registry: w.registry,
      settings: () => DEFAULT_BUNDLES_SETTINGS,
      stagingDir: w.staging,
      events: w.store.events,
      logger: { error: () => undefined },
      clock: new FakeClock(),
      env: { PATH: process.env.PATH },
      cwd: await tempFolder(),
    });
    await expect(installer.install(folder, { approve: yes })).rejects.toThrow(
      /second section failed/,
    );
    expect(undone).toEqual(['workflows']);
    expect(await w.library.list()).toEqual([]);
    expect(await w.registry.list()).toEqual([]);
  });
});

describe('enabling and disabling', () => {
  it('disable takes the versions out of use and enable puts them back', async () => {
    const w = await world({ activate: 'always' });
    await w.installer.install(await makeBundle(), { approve: yes });
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);

    const disabled = await w.installer.disable('review-kit');
    expect(disabled.enabled).toBe(false);
    expect(await versionsOf(w)).toEqual(['1.0.0:inactive']);
    expect((await w.registry.get('review-kit'))?.enabled).toBe(false);

    const enabled = await w.installer.enable('review-kit');
    expect(enabled.enabled).toBe(true);
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
    expect((await w.installer.get('review-kit'))?.enabled).toBe(true);
  });

  it('says so when the bundle is not installed', async () => {
    const w = await world();
    await expect(w.installer.enable('nothing')).rejects.toThrow(NotFound);
    await expect(w.installer.disable('nothing')).rejects.toThrow(NotFound);
  });
});

describe('removing a bundle', () => {
  it('removes the versions and the entry, and writes the event', async () => {
    const w = await world({ activate: 'never' });
    await w.installer.install(await makeBundle(), { approve: yes });
    await w.installer.remove('review-kit');
    expect(await w.library.list()).toEqual([]);
    expect(await w.installer.list()).toEqual([]);
    expect(await eventsOf(w.store, 'bundle.removed')).toEqual([
      { bundleId: 'review-kit', version: '1.0.0', sections: { workflows: ['review@1.0.0'] } },
    ]);
  });

  it('refuses while a version of it is the active one, and removes nothing', async () => {
    const w = await world({ activate: 'always' });
    await w.installer.install(await makeBundle(), { approve: yes });
    await expect(w.installer.remove('review-kit')).rejects.toThrow(Conflict);
    expect(await versionsOf(w)).toEqual(['1.0.0:active']);
    expect(await w.registry.get('review-kit')).toBeDefined();
    // Another version of the workflow becomes the active one, and then it goes.
    await w.library.install(JSON.parse(workflowYaml('review', '2.0.0')), {
      source: 'user',
      activate: true,
    });
    await w.installer.remove('review-kit');
    expect(await versionsOf(w)).toEqual(['2.0.0:active']);
  });

  it('can be removed after it was disabled', async () => {
    const w = await world({ activate: 'always' });
    await w.installer.install(await makeBundle(), { approve: yes });
    await w.installer.disable('review-kit');
    await w.installer.remove('review-kit');
    expect(await w.library.list()).toEqual([]);
  });

  it('says so when the bundle is not installed', async () => {
    const w = await world();
    await expect(w.installer.remove('nothing')).rejects.toThrow(NotFound);
  });

  it('keeps what it could not remove in the registry when a live run holds a version', async () => {
    const w = await world({ activate: 'never' });
    await w.installer.install(
      await makeBundle({
        version: '2.0.0',
        workflows: [
          { id: 'review', version: '1.0.0' },
          { id: 'review', version: '1.1.0' },
        ],
      }),
      { approve: yes },
    );
    // A live run of the workflow: every version of it is held (the default of the library).
    await w.store.scenarios.create({
      id: 's1',
      kind: 'project',
      flowId: 'review',
      name: 's1',
      folder: '/work/s1',
      baseBranch: 'main',
    });
    await w.store.plays.create({
      id: 'p1',
      scenarioId: 's1',
      need: 'need',
      state: 'PLANNING',
      flowId: 'review',
      flowVersion: 1,
    });
    await expect(w.installer.remove('review-kit')).rejects.toThrow(Conflict);
    expect(await eventsOf(w.store, 'bundle.removed')).toEqual([]);
    expect((await w.registry.get('review-kit'))?.version).toBe('2.0.0');
  });
});

describe('the section registry', () => {
  it('refuses a name that is not a section name and a section registered twice', () => {
    const library = undefined as never;
    const logger = { error: () => undefined };
    const registry = new BundleSectionRegistry().register(
      createWorkflowsSection({ library, logger }),
    );
    expect(registry.names()).toEqual(['workflows']);
    expect(registry.get('roles')).toBeUndefined();
    expect(() => registry.register(createWorkflowsSection({ library, logger }))).toThrow(
      /already registered/,
    );
    const bad = { ...createWorkflowsSection({ library, logger }), name: 'Bad-Name' };
    expect(() => new BundleSectionRegistry().register(bad)).toThrow(/not a section name/);
  });
});

describe('housekeeping', () => {
  it('leaves nothing in the staging folder, after an install and after a refusal', async () => {
    const w = await world({ unsigned: 'reject' });
    await expect(w.installer.install(await makeBundle(), { approve: yes })).rejects.toThrow();
    const accepting = await world();
    await accepting.installer.install(await makeBundle(), { approve: yes });
    for (const place of [w, accepting]) {
      expect(await readdir(place.staging).catch(() => [])).toEqual([]);
    }
  });

  it('runs installs one after the other', async () => {
    const w = await world();
    const a = await makeBundle({ id: 'a-kit', workflows: [{ id: 'alpha', version: '1.0.0' }] });
    const b = await makeBundle({ id: 'b-kit', workflows: [{ id: 'beta', version: '1.0.0' }] });
    await Promise.all([
      w.installer.install(a, { approve: yes }),
      w.installer.install(b, { approve: yes }),
    ]);
    expect((await w.installer.list()).map((entry) => entry.id)).toEqual(['a-kit', 'b-kit']);
  });
});
