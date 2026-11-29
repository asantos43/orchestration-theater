// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument -- the answers of the API are read as loose JSON */
import { randomUUID } from 'node:crypto';
import { readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { Secret } from '@otheater/core';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation, testGit } from '@otheater/sdk';
import { parse as parseYaml } from 'yaml';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { removeTempFolders, tempFolder } from '../bundles/bundles.test-support.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  assertFakeAgentBuilt,
  waitFor,
  withPlayDaemon,
  type PlayHarness,
} from '../orchestration/e2e-fixture.js';
import { dataPaths } from '../paths.js';
import { PluginSecrets } from '../plugins/secrets.js';

/**
 * Phase 11c, P16b (owner decision of 2026-11-29, criteria 4a and 4b): the workflow `publish-docs`
 * of the example bundle `tech-docs` delivers by `applied_change`, in a real daemon (the fake agent,
 * the fake code host, an in-memory vault) with the REAL plugin `docs_publish` started by the daemon
 * against fake documentation servers on the loopback:
 *
 * - nothing reaches the server before the Producer approves the delivery;
 * - after the approval the page is on the server of the target the scenario picked, the receipt is
 *   recorded (read through the route of the applied changes) and the events are written;
 * - the undo through the route takes the page back;
 * - two scenarios with two targets (two secrets) reach two servers, each its own, and never the
 *   other.
 *
 * How the plugin runs here. The manifest says `node src/server.ts`, and the plugin imports
 * `@otheater/sdk/plugin` and `zod`, which Node finds only inside the monorepo (the installed copy
 * is in the data folder of the test daemon). The test points the `node_modules` of the installed
 * copy to the one the plugin has in `examples/` (a symbolic link to the folder, which is made of
 * links to the packages of the workspace), so the process the daemon starts is the same one a
 * Producer would run, with the same code and no stand-in. Nothing here needs the network: the
 * servers are the ones started below.
 *
 * The step `agent` of a workflow does not run with the fake agent (it has no output for it), so the
 * run starts from the definition of the example with the node `write` taken out: the page comes in
 * as the inputs of the run, and the node `deliver`, the one this test is about, is the file's own.
 */

const TECH_DOCS_BUNDLE = resolve(import.meta.dirname, '../../../../examples/bundles/tech-docs');
const PLUGIN_MODULES = join(TECH_DOCS_BUNDLE, 'plugins/docs_publish/node_modules');

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);
afterEach(removeTempFolders);

// ---- a make-believe documentation server (the three calls the plugin makes) ----

interface FakePage {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly markdown: string;
  readonly revision: number;
}

interface FakeDocs {
  readonly url: string;
  readonly token: string;
  pages(): readonly FakePage[];
  /** Requests refused for a wrong or missing token. */
  refused(): number;
  /** Every request received, "METHOD path". */
  requests(): readonly string[];
  close(): Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function startDocs(token: string): Promise<FakeDocs> {
  const pages = new Map<string, FakePage>();
  const requests: string[] = [];
  let nextId = 1;
  let refused = 0;
  let base = '';
  const server: Server = createServer((request, response) => {
    const send = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    void (async () => {
      requests.push(`${request.method ?? ''} ${request.url ?? ''}`);
      if (request.headers.authorization !== `Bearer ${token}`) {
        refused += 1;
        send(401, { error: 'wrong token' });
        return;
      }
      const path = (request.url ?? '/').split('?')[0] ?? '/';
      const name = decodeURIComponent(path.slice('/pages/'.length));
      if (request.method === 'GET' && path === '/pages') {
        send(200, {
          pages: [...pages.values()].map((page) => ({ ...page, url: `${base}/p/${page.slug}` })),
        });
      } else if (request.method === 'PUT' && path.startsWith('/pages/')) {
        const body = JSON.parse(await bodyOf(request)) as { title: string; markdown: string };
        const before = [...pages.values()].find((page) => page.slug === name);
        const page: FakePage = {
          id: before?.id ?? `page-${String(nextId++)}`,
          slug: name,
          title: body.title,
          markdown: body.markdown,
          revision: (before?.revision ?? 0) + 1,
        };
        pages.set(page.id, page);
        send(200, {
          id: page.id,
          slug: page.slug,
          url: `${base}/p/${page.slug}`,
          revision: page.revision,
        });
      } else if (request.method === 'DELETE' && path.startsWith('/pages/')) {
        if (pages.delete(name)) send(200, { removed: true });
        else send(404, { error: `no page ${name}` });
      } else {
        send(404, { error: 'not found' });
      }
    })();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return {
    url: base,
    token,
    pages: () => [...pages.values()],
    refused: () => refused,
    requests: () => requests,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => {
          done();
        });
      }),
  };
}

const servers: FakeDocs[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function docs(token: string): Promise<FakeDocs> {
  const server = await startDocs(token);
  servers.push(server);
  return server;
}

// ---- the daemon and the API ----

interface Rig {
  readonly harness: PlayHarness;
  readonly vault: InMemorySecretVault;
}

function withDaemon(body: (rig: Rig) => Promise<void>): Promise<void> {
  const vault = new InMemorySecretVault();
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault,
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    {},
    (harness) => body({ harness, vault }),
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

/** Installs the bundle (the preview, then the approved hash) and gives the plugin its modules. */
async function installTechDocs(harness: PlayHarness): Promise<void> {
  const preview = await call(harness, 'POST', '/v1/bundles/install', { origin: TECH_DOCS_BUNDLE });
  expect(preview.json.status).toBe('preview');
  const done = await call(harness, 'POST', '/v1/bundles/install', {
    origin: TECH_DOCS_BUNDLE,
    approvedHash: preview.json.preview.hash,
  });
  expect(done.json.status).toBe('installed');
  const installed = harness.daemon.plugins.get('docs_publish');
  if (installed === undefined) throw new Error('the bundle did not install the plugin');
  // The installed copy is in the data folder: it finds `@otheater/sdk` and `zod` through the
  // `node_modules` of the plugin of the example (a link to it, not a copy: the folder is made of
  // relative links to the workspace).
  const modules = join(installed.dir, 'node_modules');
  await rm(modules, { recursive: true, force: true });
  await symlink(PLUGIN_MODULES, modules, 'dir');
}

/** A repository with one commit on `main` and a bare `origin`, each project gets its own. */
async function gitRepo(): Promise<string> {
  const root = await realpath(await tempFolder('ottd-repo-'));
  const repo = join(root, 'repo');
  const remote = join(root, 'remote.git');
  await testGit(root, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
  await testGit(root, 'init', '--quiet', '--initial-branch=main', repo);
  await writeFile(join(repo, 'README.md'), 'a module to document\n');
  await testGit(repo, 'add', 'README.md');
  await testGit(repo, 'commit', '--quiet', '-m', 'initial commit');
  await testGit(repo, 'remote', 'add', 'origin', remote);
  await testGit(repo, 'push', '--quiet', 'origin', 'main');
  return repo;
}

/** Opens the scenario from the template of the bundle and turns the plugin on in it. */
async function openScenario(
  harness: PlayHarness,
  repo: string,
  name: string,
  target: string,
): Promise<string> {
  const created = await call(harness, 'POST', '/v1/scenarios', {
    template: 'tech-docs/document-module',
    repo,
    fields: { name, target },
  });
  expect(created.status).toBe(200);
  const scenarioId: string = created.json.scenario.id;
  const enabled = await call(harness, 'POST', '/v1/plugins/docs_publish/enable', {
    project: scenarioId,
  });
  expect(enabled.status).toBe(200);
  return scenarioId;
}

async function setSecrets(
  vault: InMemorySecretVault,
  target: string,
  server: FakeDocs,
): Promise<void> {
  const secrets = new PluginSecrets(vault);
  await secrets.set('docs_publish', 'DOCS_SERVER_URL', new Secret(server.url), target);
  await secrets.set('docs_publish', 'DOCS_SERVER_TOKEN', new Secret(server.token), target);
}

/** The definition of the example with the node `write` out: its three outputs are the inputs. */
async function publishDefinition(): Promise<Record<string, any>> {
  const definition = parseYaml(
    await readFile(join(TECH_DOCS_BUNDLE, 'workflows/publish-docs.yaml'), 'utf8'),
  ) as Record<string, any>;
  expect(Object.keys(definition.nodes)).toEqual(['write', 'deliver']);
  expect(definition.nodes.deliver.params).toMatchObject({
    mode: 'applied_change',
    plugin: 'docs_publish',
    tool: 'publish_doc',
    undo_tool: 'unpublish_doc',
  });
  const text = JSON.stringify(definition).replaceAll('${nodes.write.', '${inputs.');
  const derived = JSON.parse(text) as Record<string, any>;
  delete derived.nodes.write;
  derived.edges = (derived.edges as string[]).filter((edge) => !edge.startsWith('write ->'));
  derived.inputs = {
    slug: { type: 'string' },
    title: { type: 'string' },
    markdown: { type: 'string' },
  };
  return derived;
}

async function startRun(
  harness: PlayHarness,
  scenarioId: string,
  runId: string,
  page: { slug: string; title: string; markdown: string },
): Promise<void> {
  const runtime = harness.daemon.workflowRuntime;
  if (runtime === undefined) throw new Error('the daemon has no workflow runtime');
  const started = await runtime.start({
    runId,
    scenarioId,
    definition: await publishDefinition(),
    inputs: page,
  });
  expect(started).toMatchObject({ ok: true });
}

/** The question of the delivery the Producer has not answered yet. */
function deliveryQuestion(harness: PlayHarness, scenarioId: string) {
  return waitFor('the question of the delivery', async () =>
    (await harness.producer.poll(scenarioId, 0)).asks.find(
      (ask) =>
        ask.kind === 'producer_question' &&
        JSON.stringify(ask.input).includes('Deliver with the tool'),
    ),
  );
}

/** The question the undo asks (the text is about taking the change back). */
function undoQuestion(harness: PlayHarness, scenarioId: string) {
  return waitFor('the question of the undo', async () =>
    (await harness.producer.poll(scenarioId, 0)).asks.find(
      (ask) => ask.kind === 'producer_question',
    ),
  );
}

async function finished(harness: PlayHarness, runId: string): Promise<string> {
  return waitFor('the end of the run', async () => {
    const state = (await harness.daemon.store.plays.get(runId))?.state;
    return state !== undefined && ['done', 'failed', 'cancelled'].includes(state)
      ? state
      : undefined;
  });
}

async function eventsOf(harness: PlayHarness, type: string): Promise<any[]> {
  return (await harness.daemon.store.events.readFrom(0, 100_000))
    .filter((event) => event.type === type)
    .map((event) => event.payload);
}

const PAGE = { slug: 'billing', title: 'Billing', markdown: '# Billing\n\nHow charges work.\n' };

describeWithLauncher(
  'the workflow publish-docs delivers by applied_change (P16b of Phase 11c, criteria 4a and 4b)',
  () => {
    it('publishes only after the approval, records the receipt, and the undo through the route takes the page back', async () => {
      const staging = await docs('tok-staging-0123456789-abcdef');
      const production = await docs('tok-production-9876543210-fedcba');
      await withDaemon(async ({ harness, vault }) => {
        await installTechDocs(harness);
        await setSecrets(vault, 'staging', staging);
        await setSecrets(vault, 'production', production);
        const repo = await gitRepo();
        const scenarioId = await openScenario(harness, repo, 'billing', 'staging');
        const record = await harness.daemon.store.scenarios.get(scenarioId);
        expect(record?.configOverride).toMatchObject({ 'plugins.docs_publish.target': 'staging' });

        await startRun(harness, scenarioId, 'run-publish-1', PAGE);

        // The run waits for the Producer; nothing has left for any server.
        const ask = await deliveryQuestion(harness, scenarioId);
        expect(JSON.stringify(ask.input)).toContain('docs_publish__publish_doc');
        expect(JSON.stringify(ask.input)).toContain('staging');
        expect(staging.requests()).toEqual([]);
        expect(production.requests()).toEqual([]);
        expect(await eventsOf(harness, 'delivery.applied')).toEqual([]);
        expect(
          (await call(harness, 'GET', `/v1/scenarios/${scenarioId}/applied-changes`)).json,
        ).toEqual({ receipts: [] });

        // The yes is the only approval: one answer, one call, one receipt.
        await harness.producer.answer(ask.id, { answers: ['Allow'] });
        expect(await finished(harness, 'run-publish-1')).toBe('done');
        expect(staging.pages()).toEqual([
          expect.objectContaining({ slug: 'billing', title: 'Billing', markdown: PAGE.markdown }),
        ]);
        expect(production.pages()).toEqual([]);
        expect(production.requests()).toEqual([]);
        expect(staging.refused()).toBe(0);

        const listed = await call(harness, 'GET', `/v1/scenarios/${scenarioId}/applied-changes`);
        expect(listed.status).toBe(200);
        expect(listed.json.receipts).toHaveLength(1);
        const receipt = listed.json.receipts[0];
        expect(receipt).toMatchObject({
          scenarioId,
          plugin: 'docs_publish',
          tool: 'publish_doc',
          target: 'staging',
          externalId: staging.pages()[0]?.id,
          undoTool: 'unpublish_doc',
          undoable: true,
          undoneAt: null,
        });
        // The receipt is the one of the run, and the answer holds neither a token nor the address.
        expect(receipt.id).toContain('run-publish-1');
        expect(JSON.stringify(listed.json)).not.toContain(staging.token);
        expect(await harness.producer.poll(scenarioId, 0)).toMatchObject({ asks: [] });

        expect(await eventsOf(harness, 'delivery.applied')).toMatchObject([
          {
            scenarioId,
            playId: 'run-publish-1',
            plugin: 'docs_publish',
            tool: 'publish_doc',
            target: 'staging',
            receiptId: receipt.id,
            externalId: receipt.externalId,
            approval: 'asked',
            undoOffered: true,
          },
        ]);
        expect(await eventsOf(harness, 'delivery.apply_failed')).toEqual([]);

        // The undo goes through the route; it asks the Producer too, and the page goes away.
        const undoing = call(
          harness,
          'POST',
          `/v1/scenarios/${scenarioId}/applied-changes/${encodeURIComponent(receipt.id as string)}/undo`,
          {},
        );
        await harness.producer.answer((await undoQuestion(harness, scenarioId)).id, {
          answers: ['Allow'],
        });
        const undone = await undoing;
        expect(undone.status).toBe(200);
        expect(undone.json).toMatchObject({
          outcome: 'undone',
          receipt: { id: receipt.id, undoable: false },
        });
        expect(staging.pages()).toEqual([]);
        expect(production.requests()).toEqual([]);
        expect(await eventsOf(harness, 'delivery.undone')).toMatchObject([
          { scenarioId, receiptId: receipt.id, plugin: 'docs_publish', target: 'staging' },
        ]);
        const after = await call(harness, 'GET', `/v1/scenarios/${scenarioId}/applied-changes`);
        expect(after.json.receipts[0]).toMatchObject({ undoable: false });
        expect(after.json.receipts[0].undoneAt).not.toBeNull();
      });
    });

    it('a no of the Producer reaches no server and ends the run in failed, with no receipt', async () => {
      const staging = await docs('tok-staging-0123456789-abcdef');
      await withDaemon(async ({ harness, vault }) => {
        await installTechDocs(harness);
        await setSecrets(vault, 'staging', staging);
        const scenarioId = await openScenario(harness, await gitRepo(), 'billing', 'staging');

        await startRun(harness, scenarioId, 'run-publish-no', PAGE);
        const ask = await deliveryQuestion(harness, scenarioId);
        await harness.producer.answer(ask.id, { answers: ['Deny'] });

        expect(await finished(harness, 'run-publish-no')).toBe('failed');
        expect(staging.requests()).toEqual([]);
        expect(
          (await call(harness, 'GET', `/v1/scenarios/${scenarioId}/applied-changes`)).json,
        ).toEqual({ receipts: [] });
        expect(await eventsOf(harness, 'delivery.applied')).toEqual([]);
        expect(await eventsOf(harness, 'delivery.apply_failed')).toMatchObject([
          { scenarioId, plugin: 'docs_publish', tool: 'publish_doc', reason: 'denied' },
        ]);
      });
    });

    it('two scenarios with two targets reach two servers, each with its own secret and never the other (4b)', async () => {
      const staging = await docs('tok-staging-0123456789-abcdef');
      const production = await docs('tok-production-9876543210-fedcba');
      await withDaemon(async ({ harness, vault }) => {
        await installTechDocs(harness);
        await setSecrets(vault, 'staging', staging);
        await setSecrets(vault, 'production', production);
        const onStaging = await openScenario(harness, await gitRepo(), 'billing', 'staging');
        const onProduction = await openScenario(harness, await gitRepo(), 'checkout', 'production');
        expect(onStaging).not.toBe(onProduction);

        await startRun(harness, onStaging, 'run-staging', PAGE);
        await startRun(harness, onProduction, 'run-production', {
          slug: 'checkout',
          title: 'Checkout',
          markdown: '# Checkout\n',
        });
        await harness.producer.answer((await deliveryQuestion(harness, onStaging)).id, {
          answers: ['Allow'],
        });
        await harness.producer.answer((await deliveryQuestion(harness, onProduction)).id, {
          answers: ['Allow'],
        });
        expect(await finished(harness, 'run-staging')).toBe('done');
        expect(await finished(harness, 'run-production')).toBe('done');

        // Each page is on its own server, and the other server never heard of it.
        expect(staging.pages().map((page) => page.slug)).toEqual(['billing']);
        expect(production.pages().map((page) => page.slug)).toEqual(['checkout']);
        expect(staging.requests()).toEqual(['PUT /pages/billing']);
        expect(production.requests()).toEqual(['PUT /pages/checkout']);
        // Both tokens were right: a token of the other target would have been refused (401).
        expect(staging.refused()).toBe(0);
        expect(production.refused()).toBe(0);

        const receiptsOf = async (id: string): Promise<any[]> =>
          (await call(harness, 'GET', `/v1/scenarios/${id}/applied-changes`)).json
            .receipts as any[];
        expect(await receiptsOf(onStaging)).toMatchObject([
          { target: 'staging', externalId: staging.pages()[0]?.id },
        ]);
        expect(await receiptsOf(onProduction)).toMatchObject([
          { target: 'production', externalId: production.pages()[0]?.id },
        ]);
        // The two runs are concurrent, so the events come in either order.
        const applied = await eventsOf(harness, 'delivery.applied');
        expect(applied).toHaveLength(2);
        expect(applied).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ scenarioId: onStaging, target: 'staging' }),
            expect.objectContaining({ scenarioId: onProduction, target: 'production' }),
          ]),
        );

        // The undo of the production receipt takes the page from production only.
        const production1 = (await receiptsOf(onProduction))[0];
        const undoing = call(
          harness,
          'POST',
          `/v1/scenarios/${onProduction}/applied-changes/${encodeURIComponent(production1.id as string)}/undo`,
          {},
        );
        await harness.producer.answer((await undoQuestion(harness, onProduction)).id, {
          answers: ['Allow'],
        });
        expect((await undoing).json).toMatchObject({ outcome: 'undone' });
        expect(production.pages()).toEqual([]);
        expect(staging.pages().map((page) => page.slug)).toEqual(['billing']);
        expect(staging.requests()).toEqual(['PUT /pages/billing']);
      });
    });
  },
);
