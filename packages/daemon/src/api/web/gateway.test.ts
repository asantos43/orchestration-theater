// SPDX-License-Identifier: MPL-2.0
import { request } from 'node:http';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import type { DaemonId } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../config.js';
import { createEventHub } from '../../events/event-hub.js';
import { createSilentLogger } from '../../logger.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { generateApiToken } from '../files.js';
import { registerEventRoutes } from '../routes/events.js';
import { ApiServer } from '../server.js';
import { SseReader } from '../sse-reader-fixture.js';
import { WebGateway } from './index.js';
import { resolveWebDist } from './dist.js';

const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11' as DaemonId;
const WINDOWS = process.platform === 'win32';
const CODE_TTL = 60_000;
const SESSION_TTL = 3_600_000;
const SECRET_FILE = 'do not serve this';

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly text: string;
  readonly json: () => { readonly code?: string; readonly expiresInMs?: number };
}

/** A raw HTTP call: `fetch` would fold `..` and would not let a test send a strange path or `Origin`. */
function call(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; path?: string } = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = request(
      {
        host: target.hostname,
        port: target.port,
        path: init.path ?? target.pathname + target.search,
        method: init.method ?? 'GET',
        headers: init.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text,
            json: () => JSON.parse(text) as { code?: string; expiresInMs?: number },
          });
        });
      },
    );
    req.on('error', reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

describe('the web interface of the daemon (P4)', () => {
  let dir: string;
  let dist: string;
  let dispose: () => Promise<void>;
  let token: string;
  let situations: RecordingSituations;
  let clock: number;
  const servers: ApiServer[] = [];

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    dir = tmp.dir;
    dispose = tmp.dispose;
    token = generateApiToken();
    situations = new RecordingSituations();
    clock = 1_000_000;
    // A build of the interface as the daemon will find it: the page, a script, and a secret beside it.
    await mkdir(join(dir, 'web', 'assets'), { recursive: true });
    await writeFile(join(dir, 'web', 'index.html'), '<!doctype html><title>OTheater</title>');
    await writeFile(join(dir, 'web', 'assets', 'app.js'), 'console.log(1);');
    await writeFile(join(dir, 'secret.txt'), SECRET_FILE);
    const found = await resolveWebDist({ configured: join(dir, 'web'), home: dir });
    if (found === undefined) throw new Error('the test build must be found');
    dist = found;
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) await server.stop();
    await dispose();
  });

  /** `null` is a gateway with no build folder (an explicit `undefined` would take the default). */
  function gateway(
    distDir: string | null = dist,
    own: { sessionTtlMs?: number; maxSessions?: number; now?: () => number } = {},
  ): WebGateway {
    return new WebGateway({
      sessionTtlMs: own.sessionTtlMs ?? SESSION_TTL,
      codeTtlMs: CODE_TTL,
      maxSessions: own.maxSessions ?? 8,
      distDir: distDir ?? undefined,
      rejectionWindowMs: 10_000,
      now: own.now ?? (() => clock),
      logger: createSilentLogger(),
      situations,
    });
  }

  /** `null` is a daemon with `web.serve: off`: no gateway at all. */
  async function start(web: WebGateway | null = gateway()): Promise<ApiServer> {
    const server = await ApiServer.start({
      port: 'auto',
      token,
      tokenMode: 'persistent',
      tokenFile: join(dir, 'api-token'),
      discoveryFile: join(dir, 'api.json'),
      daemonId: DAEMON_ID,
      maxBodyBytes: 1024,
      rejectionWindowMs: 10_000,
      now: () => clock,
      logger: createSilentLogger(),
      situations,
      ...(web === null ? {} : { web }),
    });
    servers.push(server);
    server.handlers.register('getStatus', () => ({
      pid: 1,
      startedAt: 0,
      version: '1.0.0',
      dataDir: dir,
      state: 'running' as const,
      daemonId: DAEMON_ID,
      apiVersion: 1,
    }));
    return server;
  }

  const bearer = (value = token): Record<string, string> => ({ authorization: `Bearer ${value}` });
  const JSON_BODY = { 'content-type': 'application/json' };

  async function mintCode(api: ApiServer): Promise<string> {
    const answer = await call(`${api.url}/v1/web/codes`, { method: 'POST', headers: bearer() });
    expect(answer.status).toBe(200);
    return answer.json().code ?? '';
  }

  function signIn(
    api: ApiServer,
    code: string,
    headers: Record<string, string> = { origin: api.url },
  ): Promise<Answer> {
    return call(`${api.url}/v1/web/session`, {
      method: 'POST',
      headers: { ...JSON_BODY, ...headers },
      body: JSON.stringify({ code }),
    });
  }

  /** The `name=value` of the session cookie in an answer (what a browser sends back). */
  function cookieOf(answer: Answer): string {
    const header = [answer.headers['set-cookie']].flat()[0];
    if (header === undefined) throw new Error('no Set-Cookie in the answer');
    return header.split(';')[0] ?? '';
  }

  async function signedIn(api: ApiServer): Promise<string> {
    const answer = await signIn(api, await mintCode(api));
    expect(answer.status).toBe(200);
    return cookieOf(answer);
  }

  describe('the files', () => {
    it('serves the page on `/` with no credential, with the security headers', async () => {
      const api = await start();
      const answer = await call(`${api.url}/`, {
        headers: { host: `127.0.0.1:${String(api.port)}` },
      });
      expect(answer.status).toBe(200);
      expect(answer.text).toContain('<title>OTheater</title>');
      expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
      const policy = String(answer.headers['content-security-policy']);
      expect(policy).toContain("default-src 'self'");
      expect(policy).toContain("frame-ancestors 'none'");
      expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(answer.headers['x-content-type-options']).toBe('nosniff');
      expect(answer.headers['referrer-policy']).toBe('no-referrer');
      // A page and a script with no secret in them need no cookie, but never leave without the headers.
      const script = await call(`${api.url}/assets/app.js`);
      expect(script.status).toBe(200);
      expect(script.text).toBe('console.log(1);');
      expect(script.headers['content-security-policy']).toBe(policy);
      expect(script.headers['x-content-type-options']).toBe('nosniff');
    });

    it('answers `index.html` to a route of the app and 404 to a file that is not there', async () => {
      const api = await start();
      const route = await call(`${api.url}/plays/3`);
      expect(route.status).toBe(200);
      expect(route.text).toContain('<title>OTheater</title>');
      const missing = await call(`${api.url}/assets/none.js`);
      expect(missing.status).toBe(404);
      expect(missing.headers['content-security-policy']).toBeDefined();
      const head = await call(`${api.url}/`, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(head.text).toBe('');
    });

    it('keeps `/v1` behind the token: the files are the only thing served without one', async () => {
      const api = await start();
      expect((await call(`${api.url}/v1/status`)).status).toBe(401);
      expect((await call(`${api.url}/v1/nothing`)).status).toBe(401);
      expect((await call(`${api.url}/`, { method: 'POST' })).status).toBe(401);
      expect((await call(`${api.url}/v1/status`, { headers: bearer() })).status).toBe(200);
    });

    it('refuses a `Host` that is not the daemon, for the files too (DNS rebinding)', async () => {
      const api = await start();
      const answer = await call(`${api.url}/`, { headers: { host: 'evil.example:80' } });
      expect(answer.status).toBe(403);
      expect(answer.text).not.toContain('OTheater</title>');
    });

    it('does not leave the build with `..`, `%2e%2e`, `%2f` or a symlink', async () => {
      const api = await start();
      const paths = [
        '/../secret.txt',
        '/%2e%2e/secret.txt',
        '/%2E%2E/secret.txt',
        '/assets/../../secret.txt',
        '/assets/%2e%2e/%2e%2e/secret.txt',
        '/..%2fsecret.txt',
        '/%2e%2e%2fsecret.txt',
        '/..%5csecret.txt',
        '/web/../secret.txt',
      ];
      for (const path of paths) {
        const answer = await call(api.url, { path });
        expect(answer.text, path).not.toContain(SECRET_FILE);
        // Either the daemon says 404 or the page of the app: never the file.
        expect([200, 400, 404], path).toContain(answer.status);
      }
      if (!WINDOWS) {
        await symlink(join(dir, 'secret.txt'), join(dir, 'web', 'assets', 'leak.txt'));
        const linked = await call(`${api.url}/assets/leak.txt`);
        expect(linked.status).toBe(404);
        expect(linked.text).not.toContain(SECRET_FILE);
      }
    });

    it('says the web is not built when there is no folder, with the headers', async () => {
      const api = await start(gateway(null));
      const answer = await call(`${api.url}/`);
      expect(answer.status).toBe(503);
      expect(answer.text).toContain('not built');
      expect(answer.headers['content-security-policy']).toBeDefined();
      // The API is not touched by it.
      expect((await call(`${api.url}/v1/status`, { headers: bearer() })).status).toBe(200);
    });

    it('is the API and nothing else with no gateway (`web.serve: off`)', async () => {
      const api = await start(null);
      // Without a credential `/` is the guard's 401, like any path; the routes of `/v1/web` do not exist.
      expect((await call(`${api.url}/`)).status).toBe(401);
      expect((await call(`${api.url}/`, { headers: bearer() })).status).toBe(404);
      for (const [method, path] of [
        ['POST', '/v1/web/codes'],
        ['POST', '/v1/web/session'],
        ['DELETE', '/v1/web/session'],
      ] as const) {
        const answer = await call(`${api.url}${path}`, {
          method,
          headers: { ...bearer(), ...JSON_BODY },
          ...(method === 'POST' ? { body: JSON.stringify({ code: 'x'.repeat(24) }) } : {}),
        });
        expect(answer.status, path).toBe(404);
      }
      expect((await call(`${api.url}/v1/status`, { headers: bearer() })).status).toBe(200);
    });
  });

  describe('the code and the cookie', () => {
    it('trades a one-use code for a cookie that is the credential of the API', async () => {
      const api = await start();
      const minted = await call(`${api.url}/v1/web/codes`, { method: 'POST', headers: bearer() });
      expect(minted.status).toBe(200);
      expect(minted.json().expiresInMs).toBe(CODE_TTL);
      const code = minted.json().code ?? '';
      const answer = await signIn(api, code);
      expect(answer.status).toBe(200);
      expect(answer.json()).toEqual({ created: true, expiresInMs: SESSION_TTL });
      const setCookie = String([answer.headers['set-cookie']].flat()[0]);
      expect(setCookie).toMatch(/^ot_session=[\w-]{20,}; /);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Strict');
      expect(setCookie).toContain('Path=/');
      expect(setCookie).toContain(`Max-Age=${String(SESSION_TTL / 1000)}`);
      const cookie = cookieOf(answer);
      // The cookie alone opens the API (a read needs no `Origin`: the page's own GET carries it anyway).
      const status = await call(`${api.url}/v1/status`, { headers: { cookie, origin: api.url } });
      expect(status.status).toBe(200);
      expect((await call(`${api.url}/v1/status`, { headers: { cookie } })).status).toBe(200);
      expect(situations.of('web.session.opened')).toEqual([{ ttlMs: SESSION_TTL, active: 1 }]);
      // Neither the code nor the cookie is in any event.
      const all = JSON.stringify(situations.recorded);
      expect(all).not.toContain(code);
      expect(all).not.toContain(cookie.split('=')[1] ?? 'missing');
    });

    it('accepts the sign-in from `localhost` as well as from `127.0.0.1`', async () => {
      const api = await start();
      const answer = await signIn(api, await mintCode(api), {
        origin: `http://localhost:${String(api.port)}`,
        host: `localhost:${String(api.port)}`,
      });
      expect(answer.status).toBe(200);
    });

    it('refuses a code that has expired, and says why', async () => {
      const api = await start();
      const code = await mintCode(api);
      clock += CODE_TTL;
      const answer = await signIn(api, code);
      expect(answer.status).toBe(401);
      expect(answer.headers['set-cookie']).toBeUndefined();
      expect(JSON.stringify(answer.json())).toContain('code_expired');
      expect(situations.of('web.session.rejected')).toEqual([
        { reason: 'code_expired', suppressed: 0 },
      ]);
      expect(situations.of('web.session.opened')).toEqual([]);
    });

    it('refuses a code that is used twice, and a code the daemon never issued', async () => {
      const api = await start();
      const code = await mintCode(api);
      expect((await signIn(api, code)).status).toBe(200);
      const again = await signIn(api, code);
      expect(again.status).toBe(401);
      expect(again.headers['set-cookie']).toBeUndefined();
      expect(JSON.stringify(again.json())).toContain('code_reused');
      const unknown = await signIn(api, 'a'.repeat(43));
      expect(unknown.status).toBe(401);
      expect(JSON.stringify(unknown.json())).toContain('code_unknown');
      expect(situations.of('web.session.rejected')).toEqual([
        { reason: 'code_reused', suppressed: 0 },
        { reason: 'code_unknown', suppressed: 0 },
      ]);
      expect(JSON.stringify(situations.recorded)).not.toContain(code);
    });

    it('refuses the sign-in from a foreign `Origin` and keeps the code for its owner', async () => {
      const api = await start();
      const code = await mintCode(api);
      const foreign = await signIn(api, code, { origin: 'http://evil.example' });
      expect(foreign.status).toBe(403);
      expect(foreign.headers['set-cookie']).toBeUndefined();
      expect(situations.of('web.session.rejected')).toEqual([
        { reason: 'bad_origin', suppressed: 0 },
      ]);
      // The page of another port of the same host is a foreign origin too.
      const sibling = await signIn(api, code, {
        origin: `http://127.0.0.1:${String(api.port + 1)}`,
      });
      expect(sibling.status).toBe(403);
      // The guard stopped both before the code was looked at: it still works for the real page.
      expect((await signIn(api, code)).status).toBe(200);
    });

    it('does not take the code without a body that has one', async () => {
      const api = await start();
      const answer = await call(`${api.url}/v1/web/session`, {
        method: 'POST',
        headers: { ...JSON_BODY, origin: api.url },
        body: JSON.stringify({}),
      });
      expect(answer.status).toBe(400);
    });
  });

  describe('the cookie as a credential', () => {
    it('refuses a cookie that holds no session, and a header that is wrong even with a good cookie', async () => {
      const api = await start();
      const forged = await call(`${api.url}/v1/status`, {
        headers: { cookie: 'ot_session=never-issued-by-the-daemon', origin: api.url },
      });
      expect(forged.status).toBe(401);
      const cookie = await signedIn(api);
      // The header decides when there is one: a wrong token does not borrow the cookie.
      const mixed = await call(`${api.url}/v1/status`, {
        headers: { ...bearer('not-the-token'), cookie, origin: api.url },
      });
      expect(mixed.status).toBe(401);
    });

    it('refuses a foreign `Origin` with a good cookie, and a change with no `Origin` at all', async () => {
      const api = await start();
      const cookie = await signedIn(api);
      const foreignRead = await call(`${api.url}/v1/status`, {
        headers: { cookie, origin: 'http://evil.example' },
      });
      expect(foreignRead.status).toBe(403);
      const foreignChange = await call(`${api.url}/v1/web/codes`, {
        method: 'POST',
        headers: { cookie, origin: 'http://evil.example' },
      });
      expect(foreignChange.status).toBe(403);
      // A form post from another site may leave the `Origin` out or send `null`: refused as well.
      const noOrigin = await call(`${api.url}/v1/web/codes`, {
        method: 'POST',
        headers: { cookie },
      });
      expect(noOrigin.status).toBe(403);
      const nullOrigin = await call(`${api.url}/v1/web/codes`, {
        method: 'POST',
        headers: { cookie, origin: 'null' },
      });
      expect(nullOrigin.status).toBe(403);
      // The page itself, from its own origin, may change things.
      const own = await call(`${api.url}/v1/web/codes`, {
        method: 'POST',
        headers: { cookie, origin: api.url },
      });
      expect(own.status).toBe(200);
      expect(situations.of('web.session.rejected')).toContainEqual({
        reason: 'bad_origin',
        suppressed: expect.any(Number) as number,
      });
    });

    it('ends on `DELETE`: the cookie is no good afterwards and the answer clears it', async () => {
      const api = await start();
      const cookie = await signedIn(api);
      const ended = await call(`${api.url}/v1/web/session`, {
        method: 'DELETE',
        headers: { cookie, origin: api.url },
      });
      expect(ended.status).toBe(200);
      expect(ended.json()).toEqual({ ended: true });
      expect(String([ended.headers['set-cookie']].flat()[0])).toContain('Max-Age=0');
      const after = await call(`${api.url}/v1/status`, { headers: { cookie, origin: api.url } });
      expect(after.status).toBe(401);
      expect(situations.of('web.session.closed')).toEqual([{ reason: 'logout', count: 1 }]);
    });

    it('ends only its own session on `DELETE` with the cookie, and every one with the token alone', async () => {
      const api = await start();
      const first = await signedIn(api);
      const second = await signedIn(api);
      await call(`${api.url}/v1/web/session`, {
        method: 'DELETE',
        headers: { cookie: first, origin: api.url },
      });
      const stillThere = await call(`${api.url}/v1/status`, { headers: { cookie: second } });
      expect(stillThere.status).toBe(200);
      const all = await call(`${api.url}/v1/web/session`, { method: 'DELETE', headers: bearer() });
      expect(all.status).toBe(200);
      expect((await call(`${api.url}/v1/status`, { headers: { cookie: second } })).status).toBe(
        401,
      );
    });

    it('expires with `session.ttl`', async () => {
      const api = await start();
      const cookie = await signedIn(api);
      clock += SESSION_TTL - 1;
      expect((await call(`${api.url}/v1/status`, { headers: { cookie } })).status).toBe(200);
      clock += 1;
      expect((await call(`${api.url}/v1/status`, { headers: { cookie } })).status).toBe(401);
      expect(situations.of('web.session.closed')).toEqual([{ reason: 'expired', count: 1 }]);
    });

    it('is cut by a new token: the old cookies stop working', async () => {
      const api = await start();
      const cookie = await signedIn(api);
      const rotated = await call(`${api.url}/v1/api-token/rotate`, {
        method: 'POST',
        headers: bearer(),
      });
      expect(rotated.status).toBe(200);
      expect((await call(`${api.url}/v1/status`, { headers: { cookie } })).status).toBe(401);
      expect(situations.of('web.session.closed')).toEqual([{ reason: 'rotated', count: 1 }]);
    });

    it('leaves the token as it was: Bearer works with or without a session and with no `Origin`', async () => {
      const api = await start();
      expect((await call(`${api.url}/v1/status`, { headers: bearer() })).status).toBe(200);
      await signedIn(api);
      expect((await call(`${api.url}/v1/status`, { headers: bearer() })).status).toBe(200);
      const change = await call(`${api.url}/v1/web/codes`, { method: 'POST', headers: bearer() });
      expect(change.status).toBe(200);
      // Both together: the header is the credential, the cookie is ignored.
      const both = await call(`${api.url}/v1/web/codes`, {
        method: 'POST',
        headers: { ...bearer(), cookie: 'ot_session=whatever' },
      });
      expect(both.status).toBe(200);
    });
  });

  describe('an event stream opened with the cookie hangs from its session', () => {
    /** The daemon with the real `streamEvents` over an in-memory log. */
    async function startWithEvents(web: WebGateway): Promise<ApiServer> {
      const api = await start(web);
      const memory = new InMemoryStore({ clock: new FakeClock() });
      const config = parseConfig('backup:\n  when: manual\n').api.sse;
      const hub = createEventHub(memory, {
        bufferEvents: config.buffer_events,
        logger: createSilentLogger(),
      });
      registerEventRoutes({
        handlers: api.handlers,
        onTokenRotated: (listener) => api.onTokenRotated(listener),
        daemonId: DAEMON_ID,
        hub,
        lastId: () => hub.store.events.lastId(),
        clock: new FakeClock(),
        config,
        logger: createSilentLogger(),
      });
      return api;
    }

    const readers: SseReader[] = [];
    afterEach(async () => {
      for (const reader of readers.splice(0)) await reader.close();
    });

    /** `GET /v1/events` with `headers`; the two first frames (`retry`, then the cursor) have been read. */
    async function stream(api: ApiServer, headers: Record<string, string>): Promise<SseReader> {
      const answer = await fetch(`${api.url}/v1/events`, { headers });
      expect(answer.status).toBe(200);
      const reader = new SseReader(answer.body ?? new ReadableStream());
      readers.push(reader);
      expect((await reader.next())?.retry).toBeGreaterThan(0);
      // A stream with no `Last-Event-ID` says where the log is: a frame with an `id` and nothing else.
      expect((await reader.next())?.id).toBeDefined();
      return reader;
    }

    /** A stream that nothing closes says nothing: no frame comes (no event, and the heartbeat is the fake clock's). */
    async function staysOpen(reader: SseReader): Promise<boolean> {
      try {
        await reader.next(150);
        return false;
      } catch (error) {
        return error instanceof Error && error.message.startsWith('no frame');
      }
    }

    it('closes at the `DELETE` of its session, and leaves the others alone', async () => {
      const api = await startWithEvents(gateway());
      const mine = await signedIn(api);
      const other = await signedIn(api);
      const viaMine = await stream(api, { cookie: mine });
      const viaOther = await stream(api, { cookie: other });
      const viaToken = await stream(api, bearer());

      const ended = await call(`${api.url}/v1/web/session`, {
        method: 'DELETE',
        headers: { cookie: mine, origin: api.url },
      });
      expect(ended.status).toBe(200);

      expect(await viaMine.endsWithin()).toBe(true);
      expect(await staysOpen(viaOther)).toBe(true);
      expect(await staysOpen(viaToken)).toBe(true);
      // And the cookie opens no new stream.
      const again = await fetch(`${api.url}/v1/events`, { headers: { cookie: mine } });
      expect(again.status).toBe(401);
      await again.body?.cancel();
    });

    it('closes when a new session replaces it (`web.session.max`)', async () => {
      const api = await startWithEvents(gateway(dist, { maxSessions: 1 }));
      const first = await signedIn(api);
      const viaFirst = await stream(api, { cookie: first });
      const viaToken = await stream(api, bearer());

      const second = await signedIn(api);
      expect(second).not.toBe(first);

      expect(await viaFirst.endsWithin()).toBe(true);
      expect(await staysOpen(viaToken)).toBe(true);
      // The new session streams.
      const viaSecond = await stream(api, { cookie: second });
      expect(await staysOpen(viaSecond)).toBe(true);
      expect(situations.of('web.session.closed')).toEqual([{ reason: 'replaced', count: 1 }]);
    });

    it('closes when the session expires (`web.session.ttl`), with nobody asking for it', async () => {
      // The expiry is the real time here (the timer of the sessions is a real one).
      const api = await startWithEvents(gateway(dist, { sessionTtlMs: 300, now: Date.now }));
      const cookie = await signedIn(api);
      const viaCookie = await stream(api, { cookie });
      const viaToken = await stream(api, bearer());

      expect(await viaCookie.endsWithin(5000)).toBe(true);
      expect(situations.of('web.session.closed')).toEqual([{ reason: 'expired', count: 1 }]);
      expect(await staysOpen(viaToken)).toBe(true);
    });

    it('closes when the token is rotated, as before', async () => {
      const api = await startWithEvents(gateway());
      const viaCookie = await stream(api, { cookie: await signedIn(api) });
      const rotated = await call(`${api.url}/v1/api-token/rotate`, {
        method: 'POST',
        headers: bearer(),
      });
      expect(rotated.status).toBe(200);
      expect(await viaCookie.endsWithin()).toBe(true);
    });
  });
});
