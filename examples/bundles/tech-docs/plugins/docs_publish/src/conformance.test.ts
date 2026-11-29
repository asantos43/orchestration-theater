// SPDX-License-Identifier: MPL-2.0
import { join, resolve } from 'node:path';
import { describePluginConformance, PluginStdioClient } from '@otheater/sdk';
import { describe, expect, it } from 'vitest';
import { startFakeDocsServer } from './fake-docs-server.test-support.js';

// The suite starts `node src/server.ts` (Node runs TypeScript as it is), the way the daemon starts
// the plugin, with the two secrets of one target in the environment. The SDK has to be built first
// (`pnpm build`), as for the other example.
const PLUGIN_DIR = resolve(import.meta.dirname, '..');
const TOKEN = 'conformance-token-for-tests';

function specFor(url: string, token: string) {
  return {
    command: process.execPath,
    args: ['src/server.ts'],
    cwd: PLUGIN_DIR,
    env: {
      PATH: process.env.PATH ?? '',
      DOCS_SERVER_URL: url,
      DOCS_SERVER_TOKEN: token,
    },
  };
}

describePluginConformance('docs_publish', async () => {
  const server = await startFakeDocsServer(TOKEN);
  return {
    manifest: join(PLUGIN_DIR, 'plugin.yaml'),
    server: specFor(server.url, TOKEN),
    calls: [
      { tool: 'list_pages' },
      { tool: 'check_diagram', arguments: { mermaid: 'flowchart TD\n  A --> B\n' } },
      {
        tool: 'publish_doc',
        arguments: { slug: 'cache', title: 'Cache', markdown: '# Cache\n' },
        emits: ['page_published'],
      },
      { tool: 'unpublish_doc', arguments: { target: 'staging', external_id: 'page-1' } },
      {
        tool: 'unpublish_doc',
        arguments: { target: 'staging', external_id: 'page-99' },
        isError: true,
      },
      {
        tool: 'publish_doc',
        arguments: { slug: '../etc', title: 'x', markdown: 'x' },
        isError: true,
      },
    ],
    dispose: () => server.close(),
  };
});

describe('docs_publish over stdio', () => {
  it('publishes and undoes through the server process, with the secrets of the target', async () => {
    const server = await startFakeDocsServer(TOKEN);
    const client = await PluginStdioClient.start(specFor(server.url, TOKEN));
    try {
      const published = await client.callTool('publish_doc', {
        slug: 'cache',
        title: 'Cache',
        markdown: '# Cache\n',
      });
      expect(JSON.parse(PluginStdioClient.textOf(published))).toMatchObject({
        external_id: 'page-1',
        revision: 1,
      });
      expect(server.pages().map((page) => page.slug)).toEqual(['cache']);
      await client.callTool('unpublish_doc', { target: 'staging', external_id: 'page-1' });
      expect(server.pages()).toEqual([]);
      expect(client.notificationsOf('notifications/otheater/event').map((n) => n.params)).toEqual([
        { name: 'page_published', payload: { slug: 'cache', revision: 1 } },
        { name: 'page_unpublished', payload: { external_id: 'page-1' } },
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('with the token of the other target, nothing is published', async () => {
    const server = await startFakeDocsServer(TOKEN);
    const client = await PluginStdioClient.start(specFor(server.url, 'the-other-token'));
    try {
      const refused = await client.callTool('publish_doc', {
        slug: 'cache',
        title: 'Cache',
        markdown: '# Cache\n',
      });
      expect(refused.isError).toBe(true);
      expect(PluginStdioClient.textOf(refused)).not.toContain('the-other-token');
      expect(server.pages()).toEqual([]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
