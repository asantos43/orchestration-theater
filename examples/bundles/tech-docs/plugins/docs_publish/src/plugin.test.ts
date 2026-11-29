// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeManifestProblems, parsePluginManifestText } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { isLoopbackHost } from './docs-client.js';
import { startFakeDocsServer, type FakeDocsServer } from './fake-docs-server.test-support.js';
import { checkDiagram, docsPublishPlugin, MANIFEST_URL } from './plugin.js';

const MANIFEST_TEXT = readFileSync(MANIFEST_URL, 'utf8');

function manifestOf() {
  const result = parsePluginManifestText(MANIFEST_TEXT, parseYaml);
  if (!result.ok) throw new Error(describeManifestProblems(result.problems));
  return result.manifest;
}

/** What the daemon does for a call: parses the arguments with the schema of the tool, then runs it. */
async function call(
  plugin: ReturnType<typeof docsPublishPlugin>,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ result: unknown; events: { name: string; payload: unknown }[] }> {
  const tool = plugin.tools.get(name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  const events: { name: string; payload: unknown }[] = [];
  const parsed = tool.input === undefined ? {} : tool.input.parse(args);
  const result = await tool.handler(parsed, {
    tool: name,
    emit: (event, payload) => {
      events.push({ name: event, payload });
      return Promise.resolve();
    },
  });
  return { result, events };
}

describe('plugin.yaml of the docs_publish plugin (Phase 11c, P16)', () => {
  it('is valid for the manifest validator of the core (the one the bundle install runs)', () => {
    const manifest = manifestOf();
    expect(manifest.id).toBe('docs_publish');
    expect(manifest.server).toEqual({ type: 'stdio', command: ['node', 'src/server.ts'] });
  });

  it('has two targets that keep the same two secrets apart (P7)', () => {
    const manifest = manifestOf();
    expect(manifest.targets?.map((target) => target.name)).toEqual(['staging', 'production']);
    expect(manifest.secrets).toEqual(['DOCS_SERVER_URL', 'DOCS_SERVER_TOKEN']);
  });

  it('marks the publish as the apply and the unpublish as the undo of the applied change (P9)', () => {
    const tools = Object.fromEntries(manifestOf().tools.map((tool) => [tool.name, tool]));
    expect(tools.publish_doc).toMatchObject({
      effects: 'external_write',
      delivery: 'apply',
      requires_producer_approval: true,
      roles: [],
    });
    expect(tools.unpublish_doc).toMatchObject({
      effects: 'external_write',
      delivery: 'undo',
      requires_producer_approval: true,
      roles: [],
    });
    expect(tools.list_pages).toMatchObject({ effects: 'read' });
    expect(tools.check_diagram).toMatchObject({ effects: 'read' });
  });

  it('has the same i18n keys in en and pt-BR', () => {
    const i18n: Record<string, Record<string, string> | undefined> = manifestOf().i18n ?? {};
    const en = Object.keys(i18n.en ?? {});
    expect(en.length).toBeGreaterThan(0);
    expect(Object.keys(i18n['pt-BR'] ?? {}).sort()).toEqual(en.sort());
  });

  it('is shipped with its sources and its manifest', () => {
    const pkg = JSON.parse(
      readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
    ) as { files: string[] };
    expect(pkg.files).toEqual(expect.arrayContaining(['src', 'plugin.yaml']));
  });
});

describe('docsPublishPlugin: publish and undo on the fake server (Phase 11c, P16)', () => {
  let staging: FakeDocsServer;
  let production: FakeDocsServer;
  const envOf = (server: FakeDocsServer) => ({
    DOCS_SERVER_URL: server.url,
    DOCS_SERVER_TOKEN: server.token,
  });

  beforeEach(async () => {
    // Two targets: two servers, and a token each, as the two sets of secrets of the vault.
    staging = await startFakeDocsServer('staging-token-for-tests');
    production = await startFakeDocsServer('production-token-for-tests');
  });
  afterEach(async () => {
    await staging.close();
    await production.close();
  });

  it('has code for every tool of the manifest', () => {
    expect([...docsPublishPlugin({ env: envOf(staging) }).tools.keys()].sort()).toEqual(
      ['check_diagram', 'list_pages', 'publish_doc', 'unpublish_doc'].sort(),
    );
  });

  it('publishes to the target whose secrets it was started with, and to no other', async () => {
    const plugin = docsPublishPlugin({ env: envOf(staging) });
    const { result, events } = await call(plugin, 'publish_doc', {
      slug: 'cache',
      title: 'The cache module',
      markdown: '# The cache module\n\nWhat it is for.\n',
    });
    expect(result).toEqual({
      external_id: 'page-1',
      slug: 'cache',
      url: `${staging.url}/p/cache`,
      revision: 1,
    });
    expect(events).toEqual([{ name: 'page_published', payload: { slug: 'cache', revision: 1 } }]);
    expect(staging.pages().map((page) => page.slug)).toEqual(['cache']);
    expect(production.pages()).toEqual([]);
  });

  it('publishes to the other target when the process gets the other secrets', async () => {
    const plugin = docsPublishPlugin({ env: envOf(production) });
    await call(plugin, 'publish_doc', { slug: 'cache', title: 'Cache', markdown: '# Cache\n' });
    expect(production.pages().map((page) => page.slug)).toEqual(['cache']);
    expect(staging.pages()).toEqual([]);
  });

  it('undoes with the target and the external_id that the publish answered', async () => {
    const plugin = docsPublishPlugin({ env: envOf(staging) });
    const applied = (await call(plugin, 'publish_doc', {
      slug: 'cache',
      title: 'Cache',
      markdown: '# Cache\n',
    })) as { result: { external_id: string } };
    expect(staging.pages()).toHaveLength(1);

    const undone = await call(plugin, 'unpublish_doc', {
      target: 'staging',
      external_id: applied.result.external_id,
    });
    expect(undone.result).toEqual({
      target: 'staging',
      external_id: 'page-1',
      removed: true,
    });
    expect(undone.events).toEqual([
      { name: 'page_unpublished', payload: { external_id: 'page-1' } },
    ]);
    expect(staging.pages()).toEqual([]);
  });

  it('publishing the same slug again is a new revision of the same page, and one undo takes it back', async () => {
    const plugin = docsPublishPlugin({ env: envOf(staging) });
    await call(plugin, 'publish_doc', { slug: 'cache', title: 'Cache', markdown: 'one' });
    const second = await call(plugin, 'publish_doc', {
      slug: 'cache',
      title: 'Cache',
      markdown: 'two',
    });
    expect(second.result).toMatchObject({ external_id: 'page-1', revision: 2 });
    expect(staging.pages()).toHaveLength(1);
    await call(plugin, 'unpublish_doc', { target: 'staging', external_id: 'page-1' });
    expect(staging.pages()).toEqual([]);
  });

  it('lists the pages of the server of the target (the table of the panel)', async () => {
    const plugin = docsPublishPlugin({ env: envOf(staging) });
    await call(plugin, 'publish_doc', { slug: 'cache', title: 'Cache', markdown: 'x' });
    const listed = (await call(plugin, 'list_pages')).result as { slug: string; id: string }[];
    expect(listed.map((page) => [page.id, page.slug])).toEqual([['page-1', 'cache']]);
  });

  it('is an error, not a silent success, to undo a page the server does not have', async () => {
    const plugin = docsPublishPlugin({ env: envOf(staging) });
    await expect(
      call(plugin, 'unpublish_doc', { target: 'staging', external_id: 'page-99' }),
    ).rejects.toThrow(/404/);
  });

  it('is an error to use the secrets of one target with the token of the other, and the token is never in the message', async () => {
    const plugin = docsPublishPlugin({
      env: { DOCS_SERVER_URL: staging.url, DOCS_SERVER_TOKEN: production.token },
    });
    const failure = call(plugin, 'publish_doc', { slug: 'cache', title: 'Cache', markdown: 'x' });
    await expect(failure).rejects.toThrow(/401/);
    await expect(failure).rejects.not.toThrow(production.token);
    expect(staging.pages()).toEqual([]);
    expect(staging.refused()).toBe(1);
  });

  it('names the missing secret in the error, never a value', async () => {
    const plugin = docsPublishPlugin({ env: { DOCS_SERVER_URL: staging.url } });
    await expect(
      call(plugin, 'publish_doc', { slug: 'cache', title: 'Cache', markdown: 'x' }),
    ).rejects.toThrow(/DOCS_SERVER_TOKEN is not set/);
    const none = docsPublishPlugin({ env: {} });
    await expect(call(none, 'list_pages')).rejects.toThrow(/DOCS_SERVER_URL is not set/);
  });

  it('refuses an address that is not on the loopback: the example never reaches the network', async () => {
    const plugin = docsPublishPlugin({
      env: { DOCS_SERVER_URL: 'http://docs.example.org', DOCS_SERVER_TOKEN: 'x' },
    });
    await expect(call(plugin, 'list_pages')).rejects.toThrow(/loopback/);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('docs.example.org')).toBe(false);
    expect(isLoopbackHost('10.0.0.1')).toBe(false);
  });

  it('refuses a slug that is not a slug, before any call', async () => {
    const plugin = docsPublishPlugin({ env: envOf(staging) });
    await expect(
      call(plugin, 'publish_doc', { slug: '../etc', title: 'Cache', markdown: 'x' }),
    ).rejects.toThrow();
    expect(staging.pages()).toEqual([]);
  });
});

describe('check_diagram', () => {
  it('accepts a small flowchart', () => {
    expect(
      checkDiagram('flowchart TD\n  A[Request] --> B{Cached?}\n  B -->|yes| C[Return]\n'),
    ).toEqual({
      ok: true,
      nodes: 3,
      problems: [],
    });
  });

  it('says what is wrong with a diagram that has no header or too many nodes', () => {
    expect(checkDiagram('A --> B').problems).toEqual([
      'the diagram starts with "flowchart TD" (or graph LR, TB, BT, RL)',
    ]);
    const many = [
      'flowchart LR',
      ...Array.from({ length: 13 }, (_, i) => `  n${String(i)} --> n${String(i + 1)}`),
    ];
    const check = checkDiagram(many.join('\n'));
    expect(check.ok).toBe(false);
    expect(check.nodes).toBe(14);
    expect(check.problems).toEqual(['the diagram has 14 nodes, and the limit is 12']);
  });
});
