// SPDX-License-Identifier: MPL-2.0
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock, Store } from '@otheater/core';
import { InMemoryStore } from '@otheater/core/testing';
import { parseWorkflowYaml, validateWorkflowYaml } from '@otheater/workflows';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { workflowYaml } from '../../bundles/bundles.test-support.js';
import { manifestText } from '../../plugins/plugin-fixture.js';
import { simulateWithFakeAgent, type SimulationEnvironment } from '../simulate-run.js';
import { BUNDLE_AUTHOR_YAML } from './ready-yaml.js';
import {
  AUTHOR_SCENARIO,
  closeAuthorRigs,
  draftsFolder,
  gitIn,
  makeAuthorRig,
  namesIn,
  type AuthorRig,
  type AuthorRigOptions,
} from './bundle-author.test-support.js';

/**
 * Phase 11c, P15 (D13, N351): the ready workflow `bundle-author` end to end, over the real engine as
 * the daemon composes it, with the real validator of the installer. The agents are the
 * `FakeAgentRunPort` (no client), the code host is the fake and the git repository is a temporary
 * folder. What the tests pin down: a request becomes a valid bundle, with the code of a plugin when
 * it is on; an invalid draft ends with `bundle.draft.invalid` and the reason, with nothing
 * delivered; nothing is delivered before the approval; and nothing is installed, ever.
 */

afterEach(closeAuthorRigs);

interface Draft {
  readonly id?: string;
  readonly version?: string;
  readonly plugin?: boolean;
  readonly files?: readonly { path: string; content: string }[];
}

/** The answers of the Director (`gather`) and of the Author (`draft`) for a bundle. */
function drafted(rig: AuthorRig, draft: Draft = {}): void {
  const files = draft.files ?? [
    { path: 'workflows/hello.yaml', content: workflowYaml('hello', '1.0.0') },
    ...(draft.plugin === true
      ? [
          { path: 'plugins/notes/plugin.yaml', content: manifestText({ id: 'notes' }) },
          { path: 'plugins/notes/server.js', content: '// the fake server never runs here\n' },
        ]
      : []),
  ];
  rig.agents.answer('gather', {
    summary: 'A workflow and a plugin of notes.',
    bundle_id: draft.id ?? 'hello-kit',
    version: draft.version ?? '1.0.0',
    description: 'Says hello.',
    needs_plugin: draft.plugin === true,
  });
  rig.agents.answer('draft', { summary: 'Written.', files: [...files] });
}

async function start(rig: AuthorRig, runId = 'run-author'): Promise<void> {
  const record = await rig.composed.library.active('bundle-author');
  const started = await rig.composed.runtime.start({
    runId,
    scenarioId: AUTHOR_SCENARIO,
    definition: record?.definition ?? {},
    inputs: { request: 'A bundle that says hello, with a plugin of notes.' },
  });
  expect(started.ok).toBe(true);
}

async function events(rig: AuthorRig, type: string): Promise<readonly Record<string, unknown>[]> {
  const all = await rig.store.events.readFrom(0, 10_000);
  return all.filter((event) => event.type === type).map((event) => event.payload);
}

async function theRun(rig: AuthorRig) {
  const all = await rig.store.plays.list({ scenarioId: AUTHOR_SCENARIO });
  expect(all).toHaveLength(1);
  const [run] = all;
  if (run === undefined) throw new Error('no run');
  return run;
}

async function askedOnce(rig: AuthorRig): Promise<string> {
  await vi.waitFor(() => {
    expect(rig.asks.opened.length).toBe(1);
  });
  return rig.asks.opened[0]?.question ?? '';
}

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** Nothing was installed: no bundle, no plugin, no workflow of the draft in the library. */
async function expectNothingInstalled(rig: AuthorRig): Promise<void> {
  expect(await rig.composed.bundles?.list()).toEqual([]);
  expect(rig.plugins.get('notes')).toBeUndefined();
  expect(await rig.composed.library.active('hello')).toBeUndefined();
}

describe('bundle-author in folder mode', () => {
  it('generates a valid bundle with a plugin, asks first, and writes the folder only after Allow', async () => {
    const rig = await makeAuthorRig();
    drafted(rig, { plugin: true });
    await start(rig);

    const question = await askedOnce(rig);
    expect(question).toContain('hello-kit 1.0.0');
    expect(question).toContain('plugin code: true');
    expect(rig.agents.requests.map((request) => request.role)).toEqual(['director', 'author']);
    // Nothing was written before the approval.
    expect(await namesIn(draftsFolder(rig))).toEqual([]);
    expect(await events(rig, 'bundle.draft.created')).toEqual([]);

    rig.asks.opened[0]?.answer('Allow');
    await rig.composed.runtime.idle();
    expect((await theRun(rig)).state).toBe('done');

    const target = join(draftsFolder(rig), 'hello-kit-1.0.0');
    expect(await namesIn(draftsFolder(rig))).toEqual(['hello-kit-1.0.0']);
    expect((await namesIn(target)).sort()).toEqual(['bundle.yaml', 'plugins', 'workflows']);
    expect(await readFile(join(target, 'plugins', 'notes', 'server.js'), 'utf8')).toContain(
      'fake server',
    );
    // No signature: a signature is the act of the author, with their key.
    expect(await exists(join(target, 'bundle.yaml.sig'))).toBe(false);

    const [created] = await events(rig, 'bundle.draft.created');
    expect(created).toMatchObject({
      bundleId: 'hello-kit',
      version: '1.0.0',
      delivery: 'folder',
      location: target,
      files: 4,
      plugin: true,
    });
    expect(await events(rig, 'bundle.draft.invalid')).toEqual([]);

    // What was delivered is a valid bundle for the installer, and was never installed.
    const check = await rig.composed.bundles?.validate(target);
    expect(check).toMatchObject({ valid: true, bundleId: 'hello-kit' });
    expect(check?.valid === true ? check.hash : '').toBe(
      (created as { hash: string } | undefined)?.hash,
    );
    await expectNothingInstalled(rig);
  });

  it('a Deny delivers nothing and the run is cancelled', async () => {
    const rig = await makeAuthorRig();
    drafted(rig);
    await start(rig);
    await askedOnce(rig);
    rig.asks.opened[0]?.answer('Deny');
    await rig.composed.runtime.idle();
    expect((await theRun(rig)).state).toBe('cancelled');
    expect(await namesIn(draftsFolder(rig))).toEqual([]);
    expect(await events(rig, 'bundle.draft.created')).toEqual([]);
    await expectNothingInstalled(rig);
  });

  it('writes inside bundle_author.output_dir when it is set', async () => {
    const rig = await makeAuthorRig();
    const out = join(rig.dataDir, 'my-drafts');
    const custom = await makeAuthorRig({ settings: { outputDir: out } });
    drafted(custom);
    await start(custom);
    await askedOnce(custom);
    custom.asks.opened[0]?.answer('Allow');
    await custom.composed.runtime.idle();
    expect(await namesIn(out)).toEqual(['hello-kit-1.0.0']);
    expect(await namesIn(draftsFolder(custom))).toEqual([]);
    expect(rig.dataDir).not.toBe(custom.dataDir);
  });

  it('refuses to overwrite a version already delivered', async () => {
    const rig = await makeAuthorRig();
    for (const runId of ['run-1', 'run-2']) {
      drafted(rig);
      rig.asks.opened.length = 0;
      await start(rig, runId);
      await vi.waitFor(() => {
        expect(rig.asks.opened.length).toBe(1);
      });
      rig.asks.opened[0]?.answer('Allow');
      await rig.composed.runtime.idle();
    }
    const runs = await rig.store.plays.list({ scenarioId: AUTHOR_SCENARIO });
    expect(runs.map((run) => run.state).sort()).toEqual(['done', 'failed']);
    expect(await events(rig, 'bundle.draft.created')).toHaveLength(1);
    expect(await namesIn(draftsFolder(rig))).toEqual(['hello-kit-1.0.0']);
  });
});

describe('bundle-author with a draft that is not valid', () => {
  async function invalid(draft: Draft, options: AuthorRigOptions = {}) {
    const rig = await makeAuthorRig(options);
    drafted(rig, draft);
    await start(rig);
    await rig.composed.runtime.idle();
    return rig;
  }

  it('a section the daemon does not know: bundle.draft.invalid with the reason, no approval, nothing delivered', async () => {
    const rig = await invalid({ files: [{ path: 'gadgets/one.md', content: '# one\n' }] });
    expect(await events(rig, 'bundle.draft.invalid')).toEqual([
      expect.objectContaining({
        bundleId: 'hello-kit',
        version: '1.0.0',
        reason: 'unknown_section',
      }),
    ]);
    expect(rig.asks.opened).toHaveLength(0);
    expect(await events(rig, 'bundle.draft.created')).toEqual([]);
    expect(await namesIn(draftsFolder(rig))).toEqual([]);
    expect((await theRun(rig)).state).toBe('done');
    await expectNothingInstalled(rig);
  });

  it('a section file the validator refuses: section_invalid, with the detail of the validator', async () => {
    const rig = await invalid({
      files: [{ path: 'workflows/broken.yaml', content: 'this: [is not a workflow\n' }],
    });
    const [invalidEvent] = await events(rig, 'bundle.draft.invalid');
    expect(invalidEvent).toMatchObject({ reason: 'section_invalid' });
    expect(String((invalidEvent as { detail?: unknown }).detail).length).toBeGreaterThan(0);
    expect(rig.asks.opened).toHaveLength(0);
  });

  it('a list of files that is not a bundle: draft_files, naming the path', async () => {
    const rig = await invalid({
      files: [{ path: '../outside/x.yaml', content: 'x: 1\n' }],
    });
    expect(await events(rig, 'bundle.draft.invalid')).toEqual([
      expect.objectContaining({ reason: 'draft_files', path: '../outside/x.yaml' }),
    ]);
    expect(await namesIn(draftsFolder(rig))).toEqual([]);
  });

  it('the draft cannot bring bundle.yaml: the daemon writes it', async () => {
    const rig = await invalid({
      files: [
        { path: 'bundle.yaml', content: 'id: mine\n' },
        { path: 'workflows/hello.yaml', content: workflowYaml('hello', '1.0.0') },
      ],
    });
    expect(await events(rig, 'bundle.draft.invalid')).toEqual([
      expect.objectContaining({ reason: 'draft_files', path: 'bundle.yaml' }),
    ]);
  });

  it('bundle_author.generate_plugin_code off: a draft with plugin code is refused', async () => {
    const rig = await invalid({ plugin: true }, { settings: { generatePluginCode: 'off' } });
    expect(await events(rig, 'bundle.draft.invalid')).toEqual([
      expect.objectContaining({ reason: 'draft_files', path: 'plugins/notes/plugin.yaml' }),
    ]);
    expect(rig.asks.opened).toHaveLength(0);
    await expectNothingInstalled(rig);
  });

  it('a draft without plugin code is fine when generate_plugin_code is off', async () => {
    const rig = await makeAuthorRig({ settings: { generatePluginCode: 'off' } });
    drafted(rig);
    await start(rig);
    await askedOnce(rig);
    rig.asks.opened[0]?.answer('Allow');
    await rig.composed.runtime.idle();
    expect(await namesIn(draftsFolder(rig))).toEqual(['hello-kit-1.0.0']);
  });
});

describe('the definition of bundle-author', () => {
  it('is the text the daemon embeds (ready-yaml.ts) and is a valid workflow', async () => {
    const text = await readFile(join(import.meta.dirname, 'bundle-author.yaml'), 'utf8');
    expect(BUNDLE_AUTHOR_YAML).toBe(text);
    const result = validateWorkflowYaml(text);
    expect(result.stage).toBe('definition');
    if (result.stage !== 'definition') return;
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('has the steps of the plan: gather, draft, validate, an approval before the delivery, deliver', () => {
    const parsed = parseWorkflowYaml(BUNDLE_AUTHOR_YAML);
    if (!parsed.ok) throw new Error('does not parse');
    const nodes = (parsed.value as { nodes: Record<string, { step: string }> }).nodes;
    expect(Object.entries(nodes).map(([id, node]) => `${id}:${node.step}`)).toEqual([
      'gather:agent',
      'draft:agent',
      'validate:validate_bundle',
      'ask:approval',
      'deliver:deliver_bundle',
    ]);
    // Nothing installs or signs: no step of the workflow is an install.
    expect(BUNDLE_AUTHOR_YAML).not.toMatch(/step: *(install|sign)/u);
  });
});

class MemoryEnvironment implements SimulationEnvironment {
  open(clock: Clock) {
    const store = new InMemoryStore({ clock }) as Store;
    return Promise.resolve({ store, close: () => Promise.resolve() });
  }
}

describe('bundle-author simulated with the fake agent (no client, nothing written)', () => {
  const parsed = parseWorkflowYaml(BUNDLE_AUTHOR_YAML);
  const definition = parsed.ok ? parsed.value : undefined;
  const validated = {
    valid: true,
    bundle_id: 'hello-kit',
    version: '1.0.0',
    hash: `sha256:${'a'.repeat(64)}`,
    files: 1,
    plugin: false,
    permissions: 'none',
    reason: '',
    detail: '',
  };

  it('walks gather, draft, validate, the approval and the delivery; the approval is a policy answer', async () => {
    const result = await simulateWithFakeAgent(definition, {
      maxSteps: 50,
      onLimit: 'truncate',
      environment: new MemoryEnvironment(),
      inputs: { request: 'A bundle that says hello.' },
      outputs: { validate: validated },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('done');
    expect(result.path.map((step) => step.node)).toEqual([
      'gather',
      'draft',
      'validate',
      'ask',
      'deliver',
    ]);
    expect(result.path[3]).toMatchObject({ source: 'policy', output: { approved: true } });
  });

  it('a Deny stops before the delivery', async () => {
    const result = await simulateWithFakeAgent(definition, {
      maxSteps: 50,
      onLimit: 'truncate',
      environment: new MemoryEnvironment(),
      inputs: { request: 'A bundle that says hello.' },
      outputs: { validate: validated },
      approvals: 'deny_all',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('cancelled');
    expect(result.path.map((step) => step.node)).toEqual(['gather', 'draft', 'validate', 'ask']);
  });

  it('an invalid draft ends the run at validate, with no approval asked', async () => {
    const result = await simulateWithFakeAgent(definition, {
      maxSteps: 50,
      onLimit: 'truncate',
      environment: new MemoryEnvironment(),
      inputs: { request: 'A bundle that says hello.' },
      outputs: { validate: { ...validated, valid: false, reason: 'section_invalid' } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('done');
    expect(result.path.map((step) => step.node)).toEqual(['gather', 'draft', 'validate']);
  });
});

describe('bundle-author in pr mode', () => {
  it('commits on a branch in a worktree, pushes and opens a draft pull request only after Allow; the checkout is untouched', async () => {
    const rig = await makeAuthorRig({ settings: { delivery: 'pr' } });
    const branch = 'bundle-author/hello-kit-1.0.0';
    // The fake code host keeps its own refs: it knows the branches the test tells it about.
    rig.host.seedRemote(rig.repo, 'main');
    rig.host.seedLocalRoot(rig.repo, branch);
    drafted(rig, { plugin: true });
    await start(rig);

    await askedOnce(rig);
    // Nothing left the machine before the approval: no branch, no push, no pull request.
    expect(gitIn(rig.repo, 'branch', '--list', branch).trim()).toBe('');
    expect(rig.host.callCount('pushRef')).toBe(0);
    expect(rig.host.callCount('openPullRequest')).toBe(0);

    rig.asks.opened[0]?.answer('Allow');
    await rig.composed.runtime.idle();
    expect((await theRun(rig)).state).toBe('done');

    expect(gitIn(rig.repo, 'branch', '--list', '--format=%(refname:short)', branch).trim()).toBe(
      branch,
    );
    const tree = gitIn(rig.repo, 'ls-tree', '-r', '--name-only', branch)
      .split('\n')
      .filter((line) => line !== '');
    expect(tree).toEqual([
      'bundles/hello-kit-1.0.0/bundle.yaml',
      'bundles/hello-kit-1.0.0/plugins/notes/plugin.yaml',
      'bundles/hello-kit-1.0.0/plugins/notes/server.js',
      'bundles/hello-kit-1.0.0/workflows/hello.yaml',
    ]);
    expect(rig.host.callCount('pushRef')).toBe(1);
    const [pull] = rig.host.pullRequests();
    expect(pull).toMatchObject({ headBranch: branch, baseBranch: 'main', draft: true });
    expect(pull?.title).toContain('hello-kit 1.0.0');

    // The checkout of the user: still on main, clean, with no file of the draft and no worktree left.
    expect(gitIn(rig.repo, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main');
    expect(gitIn(rig.repo, 'status', '--porcelain').trim()).toBe('');
    expect(await exists(join(rig.repo, 'bundles'))).toBe(false);
    expect(gitIn(rig.repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(
      1,
    );

    const [created] = await events(rig, 'bundle.draft.created');
    expect(created).toMatchObject({ delivery: 'pr', bundleId: 'hello-kit', plugin: true });
    await expectNothingInstalled(rig);
  });

  it('a Deny opens nothing: no branch, no push, no pull request', async () => {
    const rig = await makeAuthorRig({ settings: { delivery: 'pr' } });
    drafted(rig);
    await start(rig);
    await askedOnce(rig);
    rig.asks.opened[0]?.answer('Deny');
    await rig.composed.runtime.idle();
    expect((await theRun(rig)).state).toBe('cancelled');
    expect(gitIn(rig.repo, 'branch', '--list', '--format=%(refname:short)').trim()).toBe('main');
    expect(rig.host.callCount('pushRef')).toBe(0);
    expect(rig.host.pullRequests()).toEqual([]);
  });

  it('the output_dir of pr mode is a folder of the repository', async () => {
    const rig = await makeAuthorRig({ settings: { delivery: 'pr', outputDir: 'extras/bundles' } });
    rig.host.seedRemote(rig.repo, 'main');
    rig.host.seedLocalRoot(rig.repo, 'bundle-author/hello-kit-1.0.0');
    drafted(rig);
    await start(rig);
    await askedOnce(rig);
    rig.asks.opened[0]?.answer('Allow');
    await rig.composed.runtime.idle();
    expect(
      gitIn(rig.repo, 'ls-tree', '-r', '--name-only', 'bundle-author/hello-kit-1.0.0'),
    ).toContain('extras/bundles/hello-kit-1.0.0/bundle.yaml');
  });
});
