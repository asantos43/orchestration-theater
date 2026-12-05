// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { API_VERSION } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishDiscovery, writePrivateFile } from './api/files.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import { runExtensionCommand, type ExtensionAction } from './commands-extension.js';
import { createTranslator } from './i18n.js';
import { dataPaths } from './paths.js';
import { makeTempDataDir } from './test-helpers.js';

const TOKEN = 'o'.repeat(48);
const URL_OF_API = 'http://127.0.0.1:4242';

interface Asked {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
}

describe('ot extension', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
  let out: string[];
  let err: string[];
  let context: CommandContext;
  let asked: Asked[];

  beforeEach(async () => {
    tmp = await makeTempDataDir();
    out = [];
    err = [];
    asked = [];
    context = {
      dataDir: tmp.dir,
      t: await createTranslator('en'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    };
  });
  afterEach(async () => {
    await tmp.dispose();
  });

  /** A daemon on this machine: `api.json` naming this very process, and the owner token. */
  async function liveDaemon(): Promise<void> {
    const paths = dataPaths(tmp.dir);
    await publishDiscovery(paths.apiDiscovery, {
      url: URL_OF_API,
      daemonId: randomUUID(),
      pid: process.pid,
      apiVersion: API_VERSION,
    });
    await writePrivateFile(paths.apiToken, `${TOKEN}\n`);
  }

  /** A `fetch` that notes the request and answers with `reply`. */
  const answering =
    (reply: () => Response | Promise<Response>): typeof fetch =>
    (input, init) => {
      asked.push({
        url: input instanceof Request ? input.url : String(input),
        method: init?.method ?? 'GET',
        authorization: new Headers(init?.headers).get('authorization'),
      });
      return Promise.resolve(reply());
    };

  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  const run = (action: ExtensionAction, id: string | undefined, fetchImpl: typeof fetch) =>
    runExtensionCommand(context, action, id, fetchImpl);

  it('pair-code asks with the owner token and shows the code, how long it lasts and the address', async () => {
    await liveDaemon();
    const fetchImpl = answering(() =>
      json({ code: '042042', expiresInMs: 120_000, url: URL_OF_API }),
    );
    expect(await run('pair-code', undefined, fetchImpl)).toBe(EXIT_OK);
    expect(asked).toEqual([
      {
        url: `${URL_OF_API}/v1/extension/pair-codes`,
        method: 'POST',
        authorization: `Bearer ${TOKEN}`,
      },
    ]);
    const text = out.join('\n');
    expect(text).toContain('Pairing code: 042042');
    expect(text).toContain('expires in 120 s');
    expect(text).toContain(`Address for the popup: ${URL_OF_API}`);
    expect(err).toEqual([]);
  });

  it('list shows each extension with its state, and says so when there is none', async () => {
    await liveDaemon();
    expect(
      await run(
        'list',
        undefined,
        answering(() => json({ devices: [], connected: 0 })),
      ),
    ).toBe(EXIT_OK);
    expect(out).toEqual(['No paired extensions.']);
    out.length = 0;
    const device = (id: string, name: string, connected: boolean, stopped: boolean) => ({
      id,
      name,
      createdAt: 0,
      lastSeenAt: id === 'a' ? null : 1000,
      connected,
      stopped,
    });
    const fetchImpl = answering(() =>
      json({
        devices: [
          device('a', 'Opera', true, false),
          device('b', 'Edge', true, true),
          device('c', 'Brave', false, false),
        ],
        connected: 2,
      }),
    );
    expect(await run('list', undefined, fetchImpl)).toBe(EXIT_OK);
    expect(asked.at(-1)).toMatchObject({
      method: 'GET',
      url: `${URL_OF_API}/v1/extension/devices`,
    });
    expect(out).toHaveLength(3);
    expect(out[0]).toContain('a  Opera  connected');
    expect(out[0]).toContain('last seen never');
    expect(out[1]).toContain('b  Edge  stopped by the Producer');
    expect(out[2]).toContain('c  Brave  not connected');
    expect(out[2]).toContain('last seen 1970-01-01T00:00:01.000Z');
  });

  it('revoke deletes the device by its id, escaped in the path', async () => {
    await liveDaemon();
    const fetchImpl = answering(() => json({ revoked: true }));
    expect(await run('revoke', 'a/b c', fetchImpl)).toBe(EXIT_OK);
    expect(asked).toEqual([
      {
        url: `${URL_OF_API}/v1/extension/devices/a%2Fb%20c`,
        method: 'DELETE',
        authorization: `Bearer ${TOKEN}`,
      },
    ]);
    expect(out.join('\n')).toContain('Extension revoked');
  });

  it('fails with a reason when there is no daemon, no token or no way to reach it', async () => {
    const never = answering(() => json({}));
    expect(await run('list', undefined, never)).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain('No daemon is running');
    await liveDaemon();
    await writePrivateFile(dataPaths(tmp.dir).apiToken, '');
    expect(await run('list', undefined, never)).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain('api-token');
    await writePrivateFile(dataPaths(tmp.dir).apiToken, `${TOKEN}\n`);
    const unreachable: typeof fetch = () => Promise.reject(new Error('refused'));
    expect(await run('list', undefined, unreachable)).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain(`Could not reach the daemon API at ${URL_OF_API}`);
    expect(asked).toEqual([]);
  });

  it('tells apart an extension that is off, a missing device, a refused token and a failure', async () => {
    await liveDaemon();
    const status = (code: number) => answering(() => new Response(null, { status: code }));
    expect(await run('pair-code', undefined, status(404))).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain('browser.extension.mode');
    expect(await run('revoke', 'zzz', status(404))).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain('There is no such extension');
    expect(await run('list', undefined, status(401))).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain('HTTP 401');
    expect(await run('list', undefined, status(500))).toBe(EXIT_FAILED);
    expect(err.at(-1)).toContain('HTTP 500');
  });

  it('refuses an answer that does not fit the contract, and never prints it', async () => {
    await liveDaemon();
    const odd = answering(() => json({ code: 'abc', expiresInMs: 'soon', url: 1 }));
    expect(await run('pair-code', undefined, odd)).toBe(EXIT_FAILED);
    expect(await run('list', undefined, odd)).toBe(EXIT_FAILED);
    expect(out).toEqual([]);
    expect(err).toHaveLength(2);
  });
});
