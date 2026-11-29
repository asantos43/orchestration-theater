// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- the answers of the API are read as loose JSON */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  removeTempFolders,
  tempFolder,
  writeBundleFolder,
} from '../bundles/bundles.test-support.js';
import {
  assertFakeAgentBuilt,
  withPlayDaemon,
  type PlayHarness,
} from '../orchestration/e2e-fixture.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import { dataPaths } from '../paths.js';

/**
 * Phase 11c, P8: a template of a bundle opens a scenario through the real API of a real daemon
 * (the fake agent, the fake code host): install with the hash of the preview, list the templates,
 * open the scenario with `template` and `fields`, read the event; and a template over a type that
 * does not exist is refused when the bundle is installed.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);
afterEach(removeTempFolders);

function withDaemon(body: (harness: PlayHarness) => Promise<void>): Promise<void> {
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    {},
    body,
  );
}

interface Call {
  readonly status: number;
  readonly json: any;
}

async function call(
  harness: PlayHarness,
  method: string,
  path: string,
  body?: unknown,
): Promise<Call> {
  const token = (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();
  const response = await fetch(`${harness.daemon.api.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined
        ? {}
        : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() };
}

const CHAT_TEMPLATE = [
  'kind: scenario_template',
  'template_version: 1',
  'id: brainstorm',
  'title: Brainstorm',
  'description: A conversation that starts with a name',
  'base: chat',
  'roles: [consultant]',
  'config_override:',
  '  chat.topic: ideas',
  'fields:',
  '  - id: title',
  '    label: Title',
  '    required: true',
  '    into: name',
  '',
].join('\n');

const PROJECT_TEMPLATE = [
  'kind: scenario_template',
  'template_version: 1',
  'id: docs-site',
  'title: Documentation site',
  'base: project',
  'roles: [author, reviewer]',
  'delivery: pr',
  '',
].join('\n');

async function bundleOf(
  id: string,
  files: readonly { readonly path: string; readonly text: string }[],
): Promise<string> {
  const root = await tempFolder('otscn-bundle-');
  await writeBundleFolder(root, {
    id,
    version: '1.0.0',
    files: [],
    extraSections: [{ name: 'scenarios', files }],
  });
  return root;
}

async function installed(harness: PlayHarness, origin: string): Promise<Call> {
  const preview = await call(harness, 'POST', '/v1/bundles/install', { origin });
  expect(preview.status).toBe(200);
  expect(preview.json.status).toBe('preview');
  return call(harness, 'POST', '/v1/bundles/install', {
    origin,
    approvedHash: preview.json.preview.hash,
  });
}

async function appliedEvents(harness: PlayHarness): Promise<any[]> {
  return (await harness.daemon.store.events.readFrom(0, 100_000)).filter(
    (event) => event.type === 'scenario.template.applied',
  );
}

describeWithLauncher('opening a scenario from the template of a bundle (P8 of Phase 11c)', () => {
  it('lists the templates, opens a chat and a project from them and writes the event', async () => {
    await withDaemon(async (harness) => {
      expect((await call(harness, 'GET', '/v1/scenario-templates')).json.items).toEqual([]);
      const origin = await bundleOf('docs-kit', [
        { path: 'scenarios/brainstorm.yaml', text: CHAT_TEMPLATE },
        { path: 'scenarios/docs-site.yaml', text: PROJECT_TEMPLATE },
      ]);
      const done = await installed(harness, origin);
      expect(done.status).toBe(200);
      expect(done.json.status).toBe('installed');

      const listed = await call(harness, 'GET', '/v1/scenario-templates');
      expect(listed.status).toBe(200);
      expect(listed.json.items.map((item: any) => item.name)).toEqual([
        'docs-kit/brainstorm',
        'docs-kit/docs-site',
      ]);
      expect(listed.json.items[0]).toMatchObject({
        bundleId: 'docs-kit',
        base: 'chat',
        creatable: true,
        fields: [{ id: 'title', required: true, into: 'name' }],
      });

      // A chat: the field fills the name, the template's override goes to the scenario.
      const chat = await call(harness, 'POST', '/v1/scenarios', {
        template: 'docs-kit/brainstorm',
        fields: { title: 'Naming ideas' },
      });
      expect(chat.status).toBe(200);
      expect(chat.json.scenario).toMatchObject({ kind: 'chat', name: 'Naming ideas' });
      const chatId = chat.json.scenario.id as string;
      const chatRecord = await harness.daemon.store.scenarios.get(chatId);
      expect(chatRecord?.configOverride).toMatchObject({ 'chat.topic': 'ideas' });

      // A project: the repository comes in the request, the delivery in the override.
      const project = await call(harness, 'POST', '/v1/scenarios', {
        template: 'docs-kit/docs-site',
        repo: harness.rig.repo,
      });
      expect(project.status).toBe(200);
      expect(project.json.scenario.kind).toBe('project');
      const projectId = project.json.scenario.id as string;
      const projectRecord = await harness.daemon.store.scenarios.get(projectId);
      expect(projectRecord?.configOverride).toMatchObject({ 'delivery.mode': 'pr' });

      const events = await appliedEvents(harness);
      expect(events.map((event) => event.payload)).toMatchObject([
        {
          scenarioId: chatId,
          template: 'docs-kit/brainstorm',
          bundleId: 'docs-kit',
          base: 'chat',
          roles: ['consultant'],
        },
        {
          scenarioId: projectId,
          template: 'docs-kit/docs-site',
          bundleId: 'docs-kit',
          base: 'project',
          delivery: 'pr',
        },
      ]);
    });
  });

  it('refuses what the template does not allow, creating nothing', async () => {
    await withDaemon(async (harness) => {
      const origin = await bundleOf('docs-kit', [
        { path: 'scenarios/brainstorm.yaml', text: CHAT_TEMPLATE },
      ]);
      await installed(harness, origin);
      const before = (await call(harness, 'GET', '/v1/scenarios')).json.items.length;

      const missingField = await call(harness, 'POST', '/v1/scenarios', {
        template: 'docs-kit/brainstorm',
      });
      expect(missingField.status).toBe(400);
      const unknown = await call(harness, 'POST', '/v1/scenarios', { template: 'docs-kit/nope' });
      expect(unknown.status).toBe(404);
      const otherType = await call(harness, 'POST', '/v1/scenarios', {
        template: 'docs-kit/brainstorm',
        type: 'project',
        fields: { title: 'x' },
      });
      expect(otherType.status).toBe(400);

      expect((await call(harness, 'GET', '/v1/scenarios')).json.items).toHaveLength(before);
      expect(await appliedEvents(harness)).toEqual([]);
    });
  });

  it('refuses a bundle with a template over a type that does not exist', async () => {
    await withDaemon(async (harness) => {
      const origin = await bundleOf('epic-kit', [
        {
          path: 'scenarios/epic.yaml',
          text: PROJECT_TEMPLATE.replace('base: project', 'base: epic'),
        },
      ]);
      const preview = await call(harness, 'POST', '/v1/bundles/install', { origin });
      const refused =
        preview.status === 200
          ? await call(harness, 'POST', '/v1/bundles/install', {
              origin,
              approvedHash: preview.json.preview.hash,
            })
          : preview;
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(refused.json)).toMatch(/base type epic does not exist/);
      expect((await call(harness, 'GET', '/v1/scenario-templates')).json.items).toEqual([]);
    });
  });
});
