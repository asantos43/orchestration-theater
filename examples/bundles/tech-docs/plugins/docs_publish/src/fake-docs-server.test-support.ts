// SPDX-License-Identifier: MPL-2.0
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A make-believe documentation server for the tests of the plugin (Phase 11c, P16): the three calls
 * of `docs-client.ts` in memory, on the loopback, with the token the test gives. It is the only
 * "server" the example talks to in a test: nothing leaves the machine.
 */

export interface FakePage {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly markdown: string;
  readonly revision: number;
}

export interface FakeDocsServer {
  /** The address (`http://127.0.0.1:<port>`), what DOCS_SERVER_URL holds. */
  readonly url: string;
  readonly token: string;
  /** The pages now on the server, oldest first. */
  pages(): readonly FakePage[];
  /** How many requests were refused for a wrong or missing token. */
  readonly refused: () => number;
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startFakeDocsServer(token: string): Promise<FakeDocsServer> {
  const pages = new Map<string, FakePage>();
  let nextId = 1;
  let refused = 0;
  let base = '';

  const server: Server = createServer((request, response) => {
    const send = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    void (async () => {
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
        const body = JSON.parse(await readBody(request)) as { title: string; markdown: string };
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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  return {
    url: base,
    token,
    pages: () => [...pages.values()],
    refused: () => refused,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
