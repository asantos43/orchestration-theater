// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A fake of the LocalAPI of Tailscale for the tests of the autodiscovery (Phase 12, P19): an HTTP
 * server on a Unix socket in a temporary folder, with no real Tailscale and no network. It imitates
 * what the spike of P6 saw: `Peer` is a map, an untagged node has no `Tags`, the `Host` must be
 * `local-tailscaled.sock` with no `Origin`, and `whois` of an address outside the tailnet is a 404
 * with a body that is not JSON. The profiles carry a login name on purpose: a test then checks that
 * it never reaches a log or an event.
 */

/** The login name the profiles carry; a test looks for it in everything the daemon says. */
export const FAKE_LOGIN_NAME = 'someone-private@example.invalid';

export interface FakeNode {
  readonly hostName: string;
  readonly addresses: readonly string[];
  readonly userId?: number;
  readonly online?: boolean;
  readonly tags?: readonly string[];
}

export interface FakeTailnet {
  readonly backendState?: string;
  readonly self: FakeNode;
  readonly peers: readonly FakeNode[];
  /** Peers left out of `UserID` in the status, so the daemon has to ask `whois`. */
  readonly whoisUsers?: Readonly<Record<string, number>>;
}

function nodeJson(node: FakeNode): Record<string, unknown> {
  return {
    ID: `n-${node.hostName}`,
    HostName: node.hostName,
    DNSName: `${node.hostName}.example.ts.net.`,
    TailscaleIPs: node.addresses,
    ...(node.userId === undefined ? {} : { UserID: node.userId }),
    Online: node.online ?? true,
    // An untagged node has no `Tags` at all.
    ...(node.tags === undefined || node.tags.length === 0 ? {} : { Tags: node.tags }),
  };
}

export class FakeLocalApi {
  readonly #dir: string;
  readonly #server: Server;
  readonly socketPath: string;
  tailnet: FakeTailnet;
  /** What the status answers instead of the tailnet (a test sets it to break the answer). */
  statusOverride: { status: number; body: string } | undefined;
  readonly requests: string[] = [];

  private constructor(dir: string, server: Server, tailnet: FakeTailnet) {
    this.#dir = dir;
    this.#server = server;
    this.socketPath = join(dir, 'ts.sock');
    this.tailnet = tailnet;
  }

  static async start(tailnet: FakeTailnet): Promise<FakeLocalApi> {
    const dir = await mkdtemp(join(tmpdir(), 'ot-lapi-'));
    const server = createServer();
    const fake = new FakeLocalApi(dir, server, tailnet);
    server.on('request', (request, response) => {
      fake.requests.push(request.url ?? '');
      const host = request.headers.host;
      if (host !== 'local-tailscaled.sock' || request.headers.origin !== undefined) {
        response.writeHead(403, { 'content-type': 'text/plain' }).end('forbidden');
        return;
      }
      const url = new URL(request.url ?? '/', 'http://local-tailscaled.sock');
      if (url.pathname === '/localapi/v0/status') {
        const { statusOverride } = fake;
        if (statusOverride !== undefined) {
          response.writeHead(statusOverride.status).end(statusOverride.body);
          return;
        }
        const t = fake.tailnet;
        const peers: Record<string, unknown> = {};
        for (const peer of t.peers) peers[`nodekey:${peer.hostName}`] = nodeJson(peer);
        const body = {
          Version: '1.0.0-test',
          BackendState: t.backendState ?? 'Running',
          Self: nodeJson(t.self),
          // Null on a tailnet of one node, a map otherwise.
          Peer: t.peers.length === 0 ? null : peers,
          User: {
            [String(t.self.userId ?? 0)]: { ID: t.self.userId ?? 0, LoginName: FAKE_LOGIN_NAME },
          },
        };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        return;
      }
      if (url.pathname === '/localapi/v0/whois') {
        const address = (url.searchParams.get('addr') ?? '').replace(/:\d+$/, '');
        const known = [fake.tailnet.self, ...fake.tailnet.peers].find((node) =>
          node.addresses.includes(address),
        );
        if (known === undefined) {
          // Outside the tailnet: a 404 whose body is not JSON.
          response.writeHead(404, { 'content-type': 'text/plain' }).end('no match for ' + address);
          return;
        }
        const user = fake.tailnet.whoisUsers?.[address] ?? known.userId;
        const body = {
          Node: {
            Name: `${known.hostName}.example.ts.net.`,
            ...(user === undefined ? {} : { User: user }),
            ...(known.tags === undefined || known.tags.length === 0 ? {} : { Tags: known.tags }),
          },
          UserProfile: { ID: user ?? 0, LoginName: FAKE_LOGIN_NAME },
        };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        return;
      }
      response.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(fake.socketPath, resolve);
    });
    return fake;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server.close(() => {
        resolve();
      });
      this.#server.closeAllConnections();
    });
    await rm(this.#dir, { recursive: true, force: true });
  }
}

/** Where a test with no Tailscale points the adapter: a path with nothing behind it. */
export function missingSocket(): string {
  return join(tmpdir(), 'ot-lapi-missing', 'nothing.sock');
}

/** A server that accepts the connection and never answers, for the timeout. */
export async function silentServer(): Promise<{ socketPath: string; close: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-lapi-'));
  const server = createServer(() => undefined);
  const socketPath = join(dir, 'silent.sock');
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  return {
    socketPath,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      });
      await rm(dir, { recursive: true, force: true });
    },
  };
}
