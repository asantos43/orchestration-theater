// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishDiscovery, writePrivateFile } from '../api/files.js';
import type { ApiFetch } from '../commands-api.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from '../commands.js';
import { createTranslator } from '../i18n.js';
import { dataPaths } from '../paths.js';
import { FakeServiceManager } from '../service/service-fixture.js';
import { makeTempDataDir } from '../test-helpers.js';
import { RUN_FIRE_ROUTE, runRunCommand, type RunCommandDeps } from './run.js';

const PID = 4242;
const URL_BASE = 'http://127.0.0.1:9';
const SELF = { command: '/n/node', args: ['/ot/dist/cli.js'] };

let dir: string;
let dispose: () => Promise<void>;
beforeEach(async () => {
  ({ dir, dispose } = await makeTempDataDir());
});
afterEach(async () => {
  await dispose();
});

const publish = (): Promise<void> =>
  publishDiscovery(dataPaths(dir).apiDiscovery, {
    url: URL_BASE,
    daemonId: randomUUID(),
    pid: PID,
    apiVersion: 1,
  });

const writeToken = (): Promise<void> => writePrivateFile(dataPaths(dir).apiToken, 'secret-token\n');

interface Seen {
  readonly url: string;
  readonly method: string | undefined;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

function fakeFetch(answer: () => Response | Promise<Response>, seen: Seen[] = []): ApiFetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      method: init?.method,
      authorization: headers.get('authorization') ?? undefined,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return await answer();
  }) satisfies ApiFetch;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function run(
  options: { task?: string },
  over: Partial<RunCommandDeps> = {},
  language: 'en' | 'pt-BR' = 'en',
): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const context: CommandContext = {
    dataDir: dir,
    t: await createTranslator(language),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  let time = 0;
  const deps: RunCommandDeps = {
    env: {},
    service: undefined,
    self: SELF,
    spawnDaemon: () => Promise.resolve({ ok: true }),
    alive: (pid) => pid === PID,
    // A clock that moves 100 ms per sleep, so a timeout takes no real time.
    sleep: (ms) => {
      time += ms;
      return Promise.resolve();
    },
    now: () => time,
    ...over,
  };
  const code = await runRunCommand(context, deps, { task: options.task });
  return { code, out, err };
}

describe('ot run', () => {
  it('asks the running daemon to fire what is due, with the token, and says how many', async () => {
    await publish();
    await writeToken();
    const seen: Seen[] = [];
    const result = await run({}, { fetch: fakeFetch(() => json(200, { fired: 2 }), seen) });
    expect(result).toEqual({ code: EXIT_OK, out: ['Schedules fired: 2.'], err: [] });
    expect(seen).toEqual([
      {
        url: `${URL_BASE}${RUN_FIRE_ROUTE.path}`,
        method: RUN_FIRE_ROUTE.method,
        authorization: 'Bearer secret-token',
        body: {},
      },
    ]);
  });

  it('sends the task when there is one', async () => {
    await publish();
    await writeToken();
    const seen: Seen[] = [];
    const result = await run(
      { task: 'SCH3' },
      { fetch: fakeFetch(() => json(200, { fired: 1 }), seen) },
    );
    expect(result.code).toBe(EXIT_OK);
    expect(seen[0]?.body).toEqual({ task: 'SCH3' });
  });

  it('speaks Portuguese when asked to', async () => {
    await publish();
    await writeToken();
    const result = await run({}, { fetch: fakeFetch(() => json(200, { fired: 0 })) }, 'pt-BR');
    expect(result.out).toEqual(['Nada estava vencido.']);
  });

  it('says nothing was due for fired 0 and for a body that is not the answer', async () => {
    await publish();
    await writeToken();
    for (const answer of [
      () => json(200, { fired: 0 }),
      () => json(200, { fired: 'many' }),
      () => json(200, null),
      () => new Response('not json', { status: 200 }),
    ]) {
      const result = await run({}, { fetch: fakeFetch(answer) });
      expect(result).toEqual({ code: EXIT_OK, out: ['Nothing was due.'], err: [] });
    }
  });

  it('exits 1 with a message when the daemon has no route (404), and tells the task case apart', async () => {
    await publish();
    await writeToken();
    const fetch = fakeFetch(() => json(404, { error: 'not_found' }));
    const plain = await run({}, { fetch });
    expect(plain.code).toBe(EXIT_FAILED);
    expect(plain.err[0]).toContain('no route to fire schedules');
    const withTask = await run({ task: 'SCH9' }, { fetch });
    expect(withTask.code).toBe(EXIT_FAILED);
    expect(withTask.err[0]).toContain('does not know that task');
  });

  it('exits 1 when the daemon refuses the token (401 and 403)', async () => {
    await publish();
    await writeToken();
    for (const status of [401, 403]) {
      const result = await run({}, { fetch: fakeFetch(() => json(status, {})) });
      expect(result.code).toBe(EXIT_FAILED);
      expect(result.err[0]).toContain(`HTTP ${String(status)}`);
    }
  });

  it('exits 1 on any other error status, and when the API cannot be reached', async () => {
    await publish();
    await writeToken();
    const failed = await run({}, { fetch: fakeFetch(() => json(500, {})) });
    expect(failed).toMatchObject({ code: EXIT_FAILED });
    expect(failed.err[0]).toContain('HTTP 500');

    const down = await run(
      {},
      {
        fetch: fakeFetch(() => {
          throw new TypeError('fetch failed');
        }),
      },
    );
    expect(down.code).toBe(EXIT_FAILED);
    expect(down.err[0]).toContain(URL_BASE);
  });

  it('exits 1 when there is no api-token file, without calling the daemon', async () => {
    await publish();
    const seen: Seen[] = [];
    const result = await run({}, { fetch: fakeFetch(() => json(200, { fired: 1 }), seen) });
    expect(result.code).toBe(EXIT_FAILED);
    expect(result.err[0]).toContain('api-token');
    expect(seen).toEqual([]);
  });

  it('starts the service when no daemon is running, and then asks it', async () => {
    await writeToken();
    const service = new FakeServiceManager();
    service.installed = true;
    service.onStart = publish;
    const seen: Seen[] = [];
    const result = await run(
      {},
      { service, fetch: fakeFetch(() => json(200, { fired: 1 }), seen) },
    );
    expect(service.calls).toEqual(['start']);
    expect(result).toEqual({ code: EXIT_OK, out: ['Schedules fired: 1.'], err: [] });
    expect(seen).toHaveLength(1);
  });

  it('with no service installed it starts a detached child, with the daemon command, and says so', async () => {
    await writeToken();
    const spawned: string[] = [];
    const result = await run(
      {},
      {
        service: new FakeServiceManager(),
        spawnDaemon: async (command) => {
          spawned.push([command.command, ...command.args].join(' '));
          await publish();
          return { ok: true };
        },
        fetch: fakeFetch(() => json(200, { fired: 1 })),
      },
    );
    expect(result.code).toBe(EXIT_OK);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toContain('/ot/dist/cli.js daemon');
    expect(spawned[0]).toContain(dir);
  });

  it('exits 1 when the daemon cannot be started, and never asks it', async () => {
    const seen: Seen[] = [];
    const noEntry = await run({}, { self: undefined, fetch: fakeFetch(() => json(200, {}), seen) });
    expect(noEntry.code).toBe(EXIT_FAILED);
    expect(noEntry.err[0]).toContain('entry of "ot" is unknown');

    const spawnFails = await run(
      {},
      {
        spawnDaemon: () => Promise.resolve({ ok: false, detail: 'ENOENT' }),
        fetch: fakeFetch(() => json(200, {}), seen),
      },
    );
    expect(spawnFails.code).toBe(EXIT_FAILED);
    expect(spawnFails.err[0]).toContain('ENOENT');

    // Spawned, but it never publishes its API: the (virtual) timeout ends it.
    const silent = await run({}, { fetch: fakeFetch(() => json(200, {}), seen) });
    expect(silent.code).toBe(EXIT_FAILED);
    expect(silent.err[0]).toContain('did not publish its API');
    expect(seen).toEqual([]);
  });
});
