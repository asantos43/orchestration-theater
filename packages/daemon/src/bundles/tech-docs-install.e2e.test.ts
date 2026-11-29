// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment -- the answers of the API are read as loose JSON */
import { readFile } from 'node:fs/promises';
import { ApiClient } from '@otheater/client';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { EXIT_OK } from '../commands.js';
import { runBundleCommand, type BundleAction, type BundleOptions } from '../commands/bundle.js';
import { createTranslator } from '../i18n.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  assertFakeAgentBuilt,
  withPlayDaemon,
  type PlayHarness,
} from '../orchestration/e2e-fixture.js';
import { dataPaths } from '../paths.js';
import {
  describeWithSshKeygen,
  generateTestKey,
  removeTempFolders,
} from './bundles.test-support.js';
import {
  BundleDocsStore,
  BundlePromptStore,
  PresetStore,
  bundleDocsFile,
  bundlePromptsFile,
  presetStorePath,
} from './index.js';
import {
  TECH_DOCS_ROLES,
  apiCall,
  installThroughApi,
  techDocsInGit,
  trustedKeyYaml,
} from './tech-docs.test-support.js';

/**
 * Phase 11c, P17a, acceptance 1a and 1e: the example bundle `tech-docs` installed whole, signed, from
 * a local git repository pinned to a commit, with one approval, through the API and through the CLI
 * (`ot bundle`), in a daemon that is not restarted; and, after `disable` and `remove`, nothing of
 * it left in any registry. Real daemon, the fake agent, the fake code host and an in-memory vault;
 * a key made in the test; no network (the `file://` repository is on this machine).
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);
afterEach(removeTempFolders);

function withDaemon(extra: string, body: (harness: PlayHarness) => Promise<void>): Promise<void> {
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    { extra },
    body,
  );
}

const SECTIONS = ['workflows', 'roles', 'prompts', 'docs', 'plugins', 'scenarios', 'presets'];

/** What `tech-docs` put in each registry, read the way each registry is read. */
async function brought(harness: PlayHarness): Promise<{
  readonly roles: readonly string[];
  readonly prompts: readonly string[];
  readonly docs: readonly string[];
  readonly templates: readonly string[];
  readonly presets: readonly string[];
  readonly workflows: readonly string[];
  readonly plugins: readonly string[];
}> {
  const { dataDir, daemon } = harness;
  const prompts = await new BundlePromptStore(bundlePromptsFile(dataDir)).list();
  const docs = await new BundleDocsStore(bundleDocsFile(dataDir)).list();
  const presets = await new PresetStore(presetStorePath(dataDir)).read();
  const templates = await apiCall(harness, 'GET', '/v1/scenario-templates');
  const workflows = await apiCall(harness, 'GET', '/v1/workflows?source=package&limit=200');
  const plugins = await apiCall(harness, 'GET', '/v1/plugins');
  return {
    roles: daemon.roleRegistry
      .list()
      .filter((role) => role.origin === 'bundle' && role.owner === 'tech-docs')
      .map((role) => role.id),
    prompts: prompts.filter((entry) => entry.bundle === 'tech-docs').map((entry) => entry.bundle),
    docs: docs.filter((entry) => entry.bundle === 'tech-docs').map((entry) => entry.bundle),
    templates: templates.json.items
      .filter((item: { bundleId: string }) => item.bundleId === 'tech-docs')
      .map((item: { name: string }) => item.name),
    presets: Object.keys(presets).filter((id) => id === 'tech-docs'),
    workflows: workflows.json.items
      .filter((item: { packageId: string | null }) => item.packageId === 'tech-docs')
      .map((item: { workflowId: string }) => item.workflowId),
    plugins: plugins.json.plugins
      .map((plugin: { id: string }) => plugin.id)
      .filter((id: string) => id === 'docs_publish'),
  };
}

describeWithLauncher('the tech-docs bundle installed whole (P17a of Phase 11c)', () => {
  describeWithSshKeygen('signed, from a git repository pinned to a commit', () => {
    it('installs through the API with one approval, and the roles are there with no restart (1a)', async () => {
      const key = generateTestKey();
      const source = await techDocsInGit(key);
      await withDaemon(trustedKeyYaml(key), async (harness) => {
        const before = harness.daemon.roleRegistry.has('tech-docs/writer');
        expect(before).toBe(false);

        const preview = await apiCall(harness, 'POST', '/v1/bundles/install', {
          origin: source.origin,
        });
        expect(preview.status).toBe(200);
        expect(preview.json.status).toBe('preview');
        expect(preview.json.saved).toEqual([]);
        expect(preview.json.preview).toMatchObject({
          bundleId: 'tech-docs',
          version: '1.0.0',
          hash: source.hash,
          signature: { state: 'verified' },
          outcome: { kind: 'ready', confirm: [] },
          origin: { kind: 'git', commit: source.commit },
        });
        expect(preview.json.preview.signature.signer).not.toBeNull();
        expect(
          preview.json.preview.sections.map((section: { name: string }) => section.name),
        ).toEqual(SECTIONS);
        // Nothing was written by the preview.
        expect(harness.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);
        expect((await apiCall(harness, 'GET', '/v1/bundles')).json.items).toEqual([]);

        // A hash that is not the one of the preview is not an approval.
        const wrong = await apiCall(harness, 'POST', '/v1/bundles/install', {
          origin: source.origin,
          approvedHash: `sha256:${'0'.repeat(64)}`,
        });
        expect(wrong.status).toBe(409);
        expect(harness.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);

        // The one approval: the hash of the preview.
        const done = await apiCall(harness, 'POST', '/v1/bundles/install', {
          origin: source.origin,
          approvedHash: preview.json.preview.hash,
        });
        expect(done.status).toBe(200);
        expect(done.json.status).toBe('installed');
        expect([
          ...new Set(done.json.saved.map((item: { section: string }) => item.section)),
        ]).toEqual(SECTIONS);

        const bundle = await apiCall(harness, 'GET', '/v1/bundles/tech-docs');
        expect(bundle.json.bundle).toMatchObject({
          id: 'tech-docs',
          version: '1.0.0',
          hash: source.hash,
          enabled: true,
          signature: 'verified',
          origin: { kind: 'git', commit: source.commit },
        });
        expect(Object.keys(bundle.json.bundle.sections)).toEqual(SECTIONS);

        // The same daemon, no restart: the roles are in the registry and in the list of the roles.
        for (const role of TECH_DOCS_ROLES) {
          expect(harness.daemon.roleRegistry.get(role)).toMatchObject({
            origin: 'bundle',
            owner: 'tech-docs',
          });
        }
        const roles = await apiCall(harness, 'GET', '/v1/roles');
        expect(
          roles.json.roles
            .filter((role: { origin: string }) => role.origin === 'bundle')
            .map((role: { role: string }) => role.role),
        ).toEqual(expect.arrayContaining([...TECH_DOCS_ROLES]));

        const found = await brought(harness);
        expect(found.roles).toEqual([...TECH_DOCS_ROLES]);
        expect(found.prompts).toEqual(['tech-docs']);
        expect(found.docs).toEqual(['tech-docs']);
        expect(found.templates).toEqual(['tech-docs/document-module']);
        expect(found.presets).toEqual(['tech-docs']);
        expect(found.workflows).toEqual(['publish-docs']);
        expect(found.plugins).toEqual(['docs_publish']);
      });
    });

    it('installs through the CLI (ot bundle) with the same one approval (1a)', async () => {
      const key = generateTestKey();
      const source = await techDocsInGit(key);
      await withDaemon(trustedKeyYaml(key), async (harness) => {
        const token = (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();
        const client = new ApiClient({ url: harness.daemon.api.url, token });
        const t = await createTranslator('en');
        const run = async (
          action: BundleAction,
          args: readonly string[],
          options: Partial<BundleOptions> = {},
        ): Promise<{ code: number; out: string[]; err: string[] }> => {
          const out: string[] = [];
          const err: string[] = [];
          const code = await runBundleCommand(
            {
              dataDir: harness.dataDir,
              t,
              out: (line) => out.push(line),
              err: (line) => err.push(line),
            },
            { client },
            action,
            args,
            { json: false, ...options },
          );
          return { code, out, err };
        };

        const preview = await run('install', [source.origin]);
        expect(preview.code, preview.err.join('\n')).toBe(EXIT_OK);
        const text = preview.out.join('\n');
        expect(text).toContain('Bundle tech-docs 1.0.0');
        expect(text).toContain('Signature: verified');
        expect(text).toContain(`--approve ${source.hash}`);
        expect(harness.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);

        const installed = await run('install', [source.origin], { approve: source.hash });
        expect(installed.code, installed.err.join('\n')).toBe(EXIT_OK);
        expect(installed.out.join('\n')).toContain('Bundle tech-docs 1.0.0: installed.');
        for (const role of TECH_DOCS_ROLES) {
          expect(installed.out.join('\n')).toContain(`roles: ${role} (`);
          expect(harness.daemon.roleRegistry.has(role)).toBe(true);
        }

        const shown = await run('show', ['tech-docs']);
        expect(shown.code).toBe(EXIT_OK);
        expect(shown.out.join('\n')).toContain('tech-docs 1.0.0 [enabled]');
        expect(shown.out.join('\n')).toContain(`#${source.commit}`);
        expect(shown.out.join('\n')).toContain(`Hash: ${source.hash}`);

        const listed = await run('list', []);
        expect(listed.out.join('\n')).toContain('tech-docs 1.0.0 [enabled]');
        expect(listed.out.join('\n')).toContain('signature: verified');
      });
    });

    it('the preview through the API shows the scenario template and the two roles with their ceiling (1b)', async () => {
      const key = generateTestKey();
      const source = await techDocsInGit(key);
      await withDaemon(trustedKeyYaml(key), async (harness) => {
        const preview = await apiCall(harness, 'POST', '/v1/bundles/install', {
          origin: source.origin,
        });
        expect(preview.json.status).toBe('preview');
        const sections = preview.json.preview.sections as {
          name: string;
          items: {
            ref: string;
            path: string;
            description: string | null;
            maxEffect?: string;
            extends?: string | null;
          }[];
        }[];
        const itemsOf = (name: string) => sections.find((section) => section.name === name)?.items;

        // The scenarios: the one template of the bundle, by its ref, with the words of its description.
        expect(itemsOf('scenarios')).toEqual([
          {
            ref: 'template:document-module',
            path: 'scenarios/document-module.yaml',
            description: expect.stringContaining('publishes it to the documentation server'),
          },
        ]);
        // The roles: both, qualified, in the order of the manifest, each with its summary, its
        // ceiling and the official role it extends (P17c): the writer inherits the one of the Actor,
        // the diagrammer is a new role that reads.
        const actorCeiling = harness.daemon.roleRegistry.get('actor')?.max_effect;
        expect(actorCeiling).toBeDefined();
        expect(actorCeiling).not.toBe('read');
        expect(itemsOf('roles')).toEqual([
          {
            ref: 'tech-docs/writer',
            path: 'roles/writer.yaml',
            description: expect.stringContaining('documentation of a module'),
            maxEffect: actorCeiling,
            extends: 'actor',
          },
          {
            ref: 'tech-docs/diagrammer',
            path: 'roles/diagrammer.yaml',
            description: expect.stringContaining('diagrams'),
            maxEffect: 'read',
            extends: null,
          },
        ]);

        // The ceilings the Producer approves, as the registry resolves them: the writer inherits the
        // one of the Actor, so the preview lists that effect; the diagrammer reads, which is not
        // listed (only what goes above `read` is). The preview adds up the effects of the roles; it
        // has no row for each role.
        const roleEffects = (preview.json.preview.permissions.effects as string[]).filter(
          (effect) => effect.startsWith('role_'),
        );
        expect(roleEffects).toEqual([`role_${String(actorCeiling)}`]);
        expect(preview.json.preview.permissions.plugins).toContain('docs_publish');
        // Nothing was written by the preview.
        expect(harness.daemon.roleRegistry.has('tech-docs/diagrammer')).toBe(false);
      });
    });

    it('the preview of the CLI (ot bundle install, no --approve) has the lines of the roles, the ceiling and the scenarios (1b)', async () => {
      const key = generateTestKey();
      const source = await techDocsInGit(key);
      await withDaemon(trustedKeyYaml(key), async (harness) => {
        const token = (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();
        const client = new ApiClient({ url: harness.daemon.api.url, token });
        const out: string[] = [];
        const err: string[] = [];
        const code = await runBundleCommand(
          {
            dataDir: harness.dataDir,
            t: await createTranslator('en'),
            out: (line) => out.push(line),
            err: (line) => err.push(line),
          },
          { client },
          'install',
          [source.origin],
          { json: false },
        );
        expect(code, err.join('\n')).toBe(EXIT_OK);
        const lines = out;

        // The ceiling of the writer (the one of the Actor) is in its line (P17c) and in the
        // permissions line.
        const actorCeiling = String(harness.daemon.roleRegistry.get('actor')?.max_effect);
        expect(lines).toContain(
          `  roles: tech-docs/writer (ceiling ${actorCeiling}, extends actor), tech-docs/diagrammer (ceiling read, new role)`,
        );
        expect(lines).toContain('  scenarios: template:document-module');
        const permissions = lines.find((line) => line.startsWith('Permissions: ')) ?? '';
        expect(permissions.slice('Permissions: '.length).split(', ')).toContain(
          `role_${actorCeiling}`,
        );
        expect(permissions).toContain('docs_publish');
        expect(lines).toContain(
          `To install it as shown, run the command again with --approve ${source.hash}`,
        );
        // A preview installs nothing.
        expect(harness.daemon.roleRegistry.has('tech-docs/writer')).toBe(false);
      });
    });

    it('after disable and remove, no registry holds what the bundle brought (1e)', async () => {
      const key = generateTestKey();
      const source = await techDocsInGit(key);
      await withDaemon(trustedKeyYaml(key), async (harness) => {
        const done = await installThroughApi(harness, source.origin);
        expect(done.status).toBe(200);
        const full = await brought(harness);
        expect(full.roles).toHaveLength(2);
        expect(full.prompts).toHaveLength(1);
        expect(full.docs).toHaveLength(1);
        expect(full.templates).toHaveLength(1);
        expect(full.presets).toHaveLength(1);
        expect(full.workflows).toHaveLength(1);
        expect(full.plugins).toHaveLength(1);

        const disabled = await apiCall(harness, 'POST', '/v1/bundles/tech-docs/disable');
        expect(disabled.status).toBe(200);
        expect(disabled.json.bundle.enabled).toBe(false);

        const removed = await apiCall(harness, 'DELETE', '/v1/bundles/tech-docs');
        expect(removed.status).toBe(200);
        expect(removed.json).toEqual({ removed: 'tech-docs' });

        expect(await brought(harness)).toEqual({
          roles: [],
          prompts: [],
          docs: [],
          templates: [],
          presets: [],
          workflows: [],
          plugins: [],
        });
        expect((await apiCall(harness, 'GET', '/v1/bundles')).json.items).toEqual([]);
        expect((await apiCall(harness, 'GET', '/v1/bundles/tech-docs')).status).toBe(404);
        for (const role of TECH_DOCS_ROLES) {
          expect(harness.daemon.roleRegistry.has(role)).toBe(false);
        }
        // The roles that are the framework's are still there.
        expect(harness.daemon.roleRegistry.has('actor')).toBe(true);
      });
    });
  });
});
