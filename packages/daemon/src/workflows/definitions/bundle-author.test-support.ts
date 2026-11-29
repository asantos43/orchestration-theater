// SPDX-License-Identifier: MPL-2.0
// Shared by the tests of the `bundle-author` workflow (Phase 11c, P15) and of `ot bundle`.
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { RoleRegistry } from '@otheater/core';
import { FakeClock, FakeCodeHost, FakeIssueTracker, InMemoryStore } from '@otheater/core/testing';
import { removeTempFolders, tempFolder } from '../../bundles/bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS } from '../../bundles/config.js';
import { BundleDocsStore, bundleDocsFile } from '../../bundles/docs/store.js';
import { BundlePromptStore, bundlePromptsFile } from '../../bundles/index.js';
import { parseConfig } from '../../config.js';
import { createSilentLogger } from '../../logger.js';
import { installRoleRegistry, uninstallRoleRegistry } from '../../role-registry.js';
import { ScenarioCatalog, scenarioCatalogFile } from '../../scenarios/catalog.js';
import type { PluginAggregator } from '../../plugins/aggregate.js';
import { PluginInstaller } from '../../plugins/install.js';
import { isolatedEnv } from '../../plugins/plugin-fixture.js';
import { PluginRegistry } from '../../plugins/registry.js';
import { composeWorkflows, type ComposedWorkflows } from '../compose.js';
import { FakeAsk } from '../runtime.test-support.js';
import {
  DEFAULT_BUNDLE_AUTHOR_SETTINGS,
  type BundleAuthorSettings,
} from '../steps/bundle-author.js';
import { FakeAgentRunPort } from '../steps/agent/agent.test-support.js';
import { FakePlugins, FakePullRequests } from '../triggers/triggers.test-support.js';
import { installReadyWorkflows } from './ready-workflows.js';

export const AUTHOR_SCENARIO = 'author-1';

const open: {
  composed: ComposedWorkflows;
  plugins: PluginRegistry;
  roleRegistry: RoleRegistry | undefined;
}[] = [];

/** To be registered with `afterEach`: stops the runtimes, closes the registries, deletes the folders. */
export async function closeAuthorRigs(): Promise<void> {
  for (const { composed, plugins, roleRegistry } of open.splice(0)) {
    await composed.triggers.stop();
    await composed.runtime.stop();
    plugins.close();
    if (roleRegistry !== undefined) uninstallRoleRegistry(roleRegistry);
  }
  await removeTempFolders();
}

export interface AuthorRig {
  readonly clock: FakeClock;
  readonly store: InMemoryStore;
  readonly host: FakeCodeHost;
  readonly asks: FakeAsk;
  readonly agents: FakeAgentRunPort;
  readonly composed: ComposedWorkflows;
  readonly plugins: PluginRegistry;
  /** The data directory of the daemon (where the drafts go when `output_dir` is `auto`). */
  readonly dataDir: string;
  /** The folder of the scenario: a real git repository in a temporary folder. */
  readonly repo: string;
}

export interface AuthorRigOptions {
  readonly settings?: Partial<BundleAuthorSettings>;
  /**
   * [proposta] P16: wires every section of the installer as the daemon does (roles, prompts and
   * scenarios besides the others), so a draft can be a complete bundle. Off by default: the tests
   * of P15 keep the small installer they were written against.
   */
  readonly allSections?: boolean;
}

/** `git` with the identity and the config the test gives, so nothing of the machine is read. */
export function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@localhost',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@localhost',
    },
  });
}

/** The names of the entries of a folder, sorted; `[]` when it does not exist. */
export async function namesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).sort();
  } catch {
    return [];
  }
}

/**
 * The real engine as the daemon composes it, with the installer of bundles (docs, workflows and
 * plugins sections) and the settings of `bundle_author`; fakes for everything outside. The scenario
 * is a local git repository in a temporary folder. No client, no network.
 */
export async function makeAuthorRig(options: AuthorRigOptions = {}): Promise<AuthorRig> {
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  const host = new FakeCodeHost({ clock });
  const asks = new FakeAsk();
  const agents = new FakeAgentRunPort();
  const dataDir = await tempFolder('otauthor-data-');
  const work = await tempFolder('otauthor-work-');
  const pluginData = await tempFolder('otauthor-plugins-');
  const repo = await tempFolder('otauthor-repo-');
  gitIn(repo, 'init', '--quiet', '-b', 'main');
  gitIn(repo, 'commit', '--quiet', '--allow-empty', '-m', 'start');
  const plugins = await PluginRegistry.open({
    dataDir: pluginData,
    clock,
    logger: createSilentLogger(),
  });
  const env = isolatedEnv(work);
  const config = parseConfig('workflows:\n  triggers:\n    authors_list: [fake-user]\n');
  const settings: BundleAuthorSettings = { ...DEFAULT_BUNDLE_AUTHOR_SETTINGS, ...options.settings };
  const roleRegistry = options.allSections === true ? installRoleRegistry() : undefined;
  const composed = composeWorkflows({
    ...(roleRegistry === undefined
      ? {}
      : { roleRegistry, scenarioCatalog: new ScenarioCatalog(scenarioCatalogFile(dataDir)) }),
    config: () => config.workflows,
    store,
    clock,
    logger: createSilentLogger(),
    dataDir,
    aggregator: {} as PluginAggregator,
    plugins: new FakePlugins(),
    ask: asks.ask,
    codeHost: host,
    issueTracker: new FakeIssueTracker({ clock }),
    pullRequests: new FakePullRequests(),
    bundleAuthor: () => settings,
    bundleEnv: {
      env,
      cwd: work,
      settings: () => DEFAULT_BUNDLES_SETTINGS,
      docs: { store: new BundleDocsStore(bundleDocsFile(dataDir)) },
      ...(roleRegistry === undefined
        ? {}
        : {
            prompts: {
              store: new BundlePromptStore(bundlePromptsFile(dataDir)),
              allowOfficial: () => false,
            },
          }),
      plugins: {
        registry: plugins,
        installer: new PluginInstaller({
          registry: plugins,
          dataDir: pluginData,
          sources: ['path'],
          timeoutMs: 120_000,
          env,
          cwd: work,
        }),
        projects: () => Promise.resolve([AUTHOR_SCENARIO]),
      },
    },
  });
  open.push({ composed, plugins, roleRegistry });
  composed.agents.bind(agents);
  await installReadyWorkflows(composed.library);
  await store.scenarios.create({
    id: AUTHOR_SCENARIO,
    kind: 'project',
    flowId: 'play',
    name: AUTHOR_SCENARIO,
    folder: repo,
    baseBranch: 'main',
  });
  return { clock, store, host, asks, agents, composed, plugins, dataDir, repo };
}

/** Where a draft of `output_dir: auto` is written, in `folder` mode. */
export function draftsFolder(rig: AuthorRig): string {
  return join(rig.dataDir, 'bundle-drafts');
}
