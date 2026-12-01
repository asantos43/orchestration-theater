// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeWithLauncher } from '../../launcher-fixture.js';
import {
  assertFakeAgentBuilt,
  waitFor,
  withPlayDaemon,
  type PlayHarness,
  type PlayHarnessOptions,
} from '../../orchestration/e2e-fixture.js';
import { dataPaths } from '../../paths.js';

/**
 * The chat WebSocket and the web session (Phase 12, P4): a socket whose ticket the cookie asked for
 * hangs from the session that asked, and closes when the session ends, by `DELETE`, by expiry and by
 * replacement (`web.session.max`). The ticket dies with the session too. A socket of a ticket that
 * the token asked for is not touched by any of it.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);

function withWebDaemon(
  options: PlayHarnessOptions & { readonly session?: string },
  body: (harness: PlayHarness, clock: FakeClock) => Promise<void>,
): Promise<void> {
  const clock = new FakeClock();
  const session = options.session === undefined ? '' : `web:\n  session:\n${options.session}`;
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock,
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    {
      ...options,
      extra: `api:\n  chat:\n    resume_window: 50ms\n    heartbeat: 30s\n${session}${options.extra ?? ''}`,
    },
    (harness) => body(harness, clock),
  );
}

const tokenOf = async (harness: PlayHarness): Promise<string> =>
  (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly json: () => Record<string, unknown>;
}

/** A raw HTTP call: `fetch` does not promise to send the `Origin` header a page would. */
function call(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        path: target.pathname + target.search,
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
            json: () => JSON.parse(text) as Record<string, unknown>,
          });
        });
      },
    );
    req.on('error', reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

const JSON_BODY = { 'content-type': 'application/json' };

/** The `name=value` of a session the way a browser holds it: code from the token, traded with the page's `Origin`. */
async function signIn(harness: PlayHarness): Promise<string> {
  const url = harness.daemon.api.url;
  const minted = await call(`${url}/v1/web/codes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await tokenOf(harness)}` },
  });
  expect(minted.status).toBe(200);
  const answer = await call(`${url}/v1/web/session`, {
    method: 'POST',
    headers: { ...JSON_BODY, origin: url },
    body: JSON.stringify({ code: minted.json().code }),
  });
  expect(answer.status).toBe(200);
  const header = [answer.headers['set-cookie']].flat()[0];
  return (header ?? '').split(';')[0] ?? '';
}

/** `POST /v1/chat-tickets` with the cookie (no token). */
async function ticketWithCookie(
  harness: PlayHarness,
  cookie: string,
  scenarioId: string,
): Promise<Answer> {
  const url = harness.daemon.api.url;
  return call(`${url}/v1/chat-tickets`, {
    method: 'POST',
    headers: { ...JSON_BODY, cookie, origin: url },
    body: JSON.stringify({ scenarioId }),
  });
}

async function ticketWithToken(harness: PlayHarness, scenarioId: string): Promise<string> {
  const answer = await call(`${harness.daemon.api.url}/v1/chat-tickets`, {
    method: 'POST',
    headers: { ...JSON_BODY, authorization: `Bearer ${await tokenOf(harness)}` },
    body: JSON.stringify({ scenarioId }),
  });
  expect(answer.status).toBe(200);
  return String(answer.json().ticket);
}

const socketUrl = (harness: PlayHarness, scenarioId: string, ticket: string): string =>
  `${harness.daemon.api.url.replace('http', 'ws')}/v1/scenarios/${scenarioId}/chat?ticket=${ticket}`;

/** An open chat socket: when it closed, and with what code. */
interface OpenSocket {
  readonly socket: WebSocket;
  readonly closed: Promise<number>;
}

async function openSocket(url: string): Promise<OpenSocket> {
  const socket = new WebSocket(url);
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener('close', (event) => {
      resolve(event.code);
    });
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => {
      resolve();
    });
    socket.addEventListener('error', () => {
      reject(new Error('the chat socket did not open'));
    });
  });
  return { socket, closed };
}

/** The status of a WebSocket handshake, without opening a client (a refusal has no socket to read). */
function handshakeStatus(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const attempt = httpRequest({
      host: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
      },
    });
    attempt.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    attempt.on('response', (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    attempt.on('error', reject);
    attempt.end();
  });
}

/** The `api.chat_closed` events of the log, oldest first. */
async function chatClosed(
  harness: PlayHarness,
): Promise<{ reason: string; code: number | null }[]> {
  const events = await harness.daemon.store.events.readFrom(0, 100_000);
  return events
    .filter((event) => event.type === 'api.chat_closed')
    .map((event) => event.payload as { reason: string; code: number | null });
}

async function ticketFor(
  harness: PlayHarness,
  cookie: string,
  scenarioId: string,
): Promise<string> {
  const answer = await ticketWithCookie(harness, cookie, scenarioId);
  expect(answer.status).toBe(200);
  return String(answer.json().ticket);
}

describeWithLauncher(
  'the chat socket hangs from the web session (P4)',
  { timeout: 120_000 },
  () => {
    it('closes at the `DELETE` of its session, and leaves the other sockets alone', async () => {
      await withWebDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const url = harness.daemon.api.url;
        const mine = await signIn(harness);
        const other = await signIn(harness);
        const viaCookie = await openSocket(
          socketUrl(harness, scenarioId, await ticketFor(harness, mine, scenarioId)),
        );
        const viaOther = await openSocket(
          socketUrl(harness, scenarioId, await ticketFor(harness, other, scenarioId)),
        );
        const viaToken = await openSocket(
          socketUrl(harness, scenarioId, await ticketWithToken(harness, scenarioId)),
        );

        const ended = await call(`${url}/v1/web/session`, {
          method: 'DELETE',
          headers: { cookie: mine, origin: url },
        });
        expect(ended.status).toBe(200);

        expect(await viaCookie.closed).toBe(1008);
        const event = await waitFor('the close event', async () =>
          (await chatClosed(harness)).at(0),
        );
        expect(event).toEqual({ reason: 'session_ended', code: 1008 });
        // The session of another cookie and a socket of the token go on.
        expect(viaOther.socket.readyState).toBe(WebSocket.OPEN);
        expect(viaToken.socket.readyState).toBe(WebSocket.OPEN);
        viaOther.socket.close(1000);
        viaToken.socket.close(1000);
        await Promise.all([viaOther.closed, viaToken.closed]);
      });
    });

    it('a ticket that the cookie asked for is no good once the session ended', async () => {
      await withWebDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const url = harness.daemon.api.url;
        const cookie = await signIn(harness);
        const ticket = await ticketFor(harness, cookie, scenarioId);
        await call(`${url}/v1/web/session`, {
          method: 'DELETE',
          headers: { cookie, origin: url },
        });
        expect(await handshakeStatus(socketUrl(harness, scenarioId, ticket))).toBe(401);
        // And the cookie asks for no new one.
        expect((await ticketWithCookie(harness, cookie, scenarioId)).status).toBe(401);
        // A ticket of the token does not depend on any web session.
        const free = await ticketWithToken(harness, scenarioId);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, free))).toBe(101);
      });
    });

    it('closes when a new session replaces it (`web.session.max`)', async () => {
      await withWebDaemon({ session: '    max: 1\n' }, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const first = await signIn(harness);
        const ticket = await ticketFor(harness, first, scenarioId);
        const socket = await openSocket(socketUrl(harness, scenarioId, ticket));
        // A ticket asked for and not yet used is also bound to the first session.
        const spare = await ticketFor(harness, first, scenarioId);

        const second = await signIn(harness);
        expect(second).not.toBe(first);

        expect(await socket.closed).toBe(1008);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, spare))).toBe(401);
        const event = await waitFor('the close event', async () =>
          (await chatClosed(harness)).at(0),
        );
        expect(event).toEqual({ reason: 'session_ended', code: 1008 });
      });
    });

    it('closes when the session expires (`web.session.ttl`)', async () => {
      await withWebDaemon({ session: '    ttl: 600ms\n' }, async (harness, clock) => {
        const scenarioId = await harness.openGenericChat('talk');
        const cookie = await signIn(harness);
        const socket = await openSocket(
          socketUrl(harness, scenarioId, await ticketFor(harness, cookie, scenarioId)),
        );
        // The clock of the daemon is frozen, so the time of the session goes by when the test says; the
        // timer of the sweep is real and wakes the daemon up to notice.
        await clock.advance(601);
        expect(await socket.closed).toBe(1008);
        const event = await waitFor('the close event', async () =>
          (await chatClosed(harness)).at(0),
        );
        expect(event).toEqual({ reason: 'session_ended', code: 1008 });
      });
    });
  },
);
