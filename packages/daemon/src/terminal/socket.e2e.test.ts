// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import {
  TerminalServerMessageSchema,
  type TerminalClientMessage,
  type TerminalServerMessage,
} from '@otheater/protocol';
import {
  FakeClientAdapter,
  FakeClock,
  FakeCodeHost,
  InMemorySecretVault,
} from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  assertFakeAgentBuilt,
  waitFor,
  withPlayDaemon,
  type PlayHarness,
  type PlayHarnessOptions,
} from '../orchestration/e2e-fixture.js';
import { dataPaths } from '../paths.js';

/**
 * The terminal WebSocket against a real daemon on an ephemeral port (plan of Phase 12, P13a): the
 * ticket, a session that outlives its socket, the replay of the buffer on `attach`, the errors, the
 * rotation of the token and the refusal of `app.terminal: off`. The shell is `process.execPath`
 * with a small program that echoes its stdin, so no real shell, client or network is involved.
 */

beforeAll(assertFakeAgentBuilt);
afterAll(disposeTestGitIsolation);

const ECHO = "process.stdin.on('data', (d) => process.stdout.write('echo:' + d));";

/** `app.terminal` and a shell that is a node program. `host`: the sandbox is not the subject here. */
const terminalConfig = (mode: 'host' | 'off'): string => `app:
  terminal: ${mode}
terminal:
  session:
    shell: ${JSON.stringify([process.execPath, '-e', ECHO])}
`;

function withTerminalDaemon(
  options: PlayHarnessOptions & { readonly mode?: 'host' | 'off' },
  body: (harness: PlayHarness) => Promise<void>,
): Promise<void> {
  return withPlayDaemon(
    {
      codeHost: new FakeCodeHost(),
      clock: new FakeClock(),
      vault: new InMemorySecretVault(),
      client: (launcher, command, env) =>
        new FakeClientAdapter({ launcher, baseEnv: {}, env, adapterVersion: '1.0.0', command }),
    },
    { ...options, extra: `${terminalConfig(options.mode ?? 'host')}${options.extra ?? ''}` },
    body,
  );
}

const tokenOf = async (harness: PlayHarness): Promise<string> =>
  (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();

/** `POST /v1/terminal-tickets`, as the Producer (with the token) or as no one. */
async function postTicket(harness: PlayHarness, scenarioId: string, token?: string) {
  return fetch(`${harness.daemon.api.url}/v1/terminal-tickets`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ scenarioId }),
  });
}

async function ticketFor(harness: PlayHarness, scenarioId: string): Promise<string> {
  const answer = await postTicket(harness, scenarioId, await tokenOf(harness));
  expect(answer.status).toBe(200);
  const body = (await answer.json()) as { ticket: string; expiresInMs: number };
  expect(body.expiresInMs).toBe(30_000);
  return body.ticket;
}

const socketUrl = (harness: PlayHarness, scenarioId: string, ticket: string): string =>
  `${harness.daemon.api.url.replace('http', 'ws')}/v1/scenarios/${scenarioId}/terminal?ticket=${ticket}`;

/** A terminal client that keeps the frames the daemon sent. */
class TerminalClient {
  readonly frames: TerminalServerMessage[] = [];
  readonly closed: Promise<number>;
  readonly #socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', (event) => {
        resolve(event.code);
      });
    });
    socket.addEventListener('message', (event) => {
      this.frames.push(TerminalServerMessageSchema.parse(JSON.parse(String(event.data))));
    });
  }

  static async open(harness: PlayHarness, scenarioId: string): Promise<TerminalClient> {
    const ticket = await ticketFor(harness, scenarioId);
    const socket = new WebSocket(socketUrl(harness, scenarioId, ticket));
    const client = new TerminalClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => {
        resolve();
      });
      socket.addEventListener('error', () => {
        reject(new Error('the terminal socket did not open'));
      });
    });
    return client;
  }

  send(message: TerminalClientMessage | Record<string, unknown>): void {
    this.#socket.send(JSON.stringify(message));
  }

  close(): Promise<number> {
    this.#socket.close(1000);
    return this.closed;
  }

  /** The first frame of the type, from `from` on. */
  next<Type extends TerminalServerMessage['type']>(
    type: Type,
    match: (frame: Extract<TerminalServerMessage, { type: Type }>) => boolean = () => true,
    from = 0,
  ): Promise<Extract<TerminalServerMessage, { type: Type }>> {
    return waitFor(`a "${type}" frame`, () =>
      Promise.resolve(
        this.frames
          .slice(from)
          .find(
            (frame): frame is Extract<TerminalServerMessage, { type: Type }> =>
              frame.type === type && match(frame as Extract<TerminalServerMessage, { type: Type }>),
          ),
      ),
    );
  }

  /** Everything the daemon printed for a terminal, in order. */
  textOf(terminalId: string): string {
    return this.frames
      .flatMap((frame) =>
        frame.type === 'output' && frame.terminalId === terminalId ? [frame.data] : [],
      )
      .join('');
  }
}

/** The status of a WebSocket handshake, without opening a client. */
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

async function eventsOfType(harness: PlayHarness, type: string) {
  return (await harness.daemon.store.events.readFrom(0, 100_000)).filter(
    (event) => event.type === type,
  );
}

describeWithLauncher(
  'the terminal WebSocket with a real daemon (P13a)',
  { timeout: 120_000 },
  () => {
    it('issues a ticket only with the token and for a scenario that exists', async () => {
      await withTerminalDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const token = await tokenOf(harness);
        expect((await postTicket(harness, scenarioId)).status).toBe(401);
        expect((await postTicket(harness, 'no-such-scenario', token)).status).toBe(404);
        expect((await postTicket(harness, scenarioId, token)).status).toBe(200);
        // The route of the socket itself, with the token and no upgrade, is not the way in.
        const plain = await fetch(
          `${harness.daemon.api.url}/v1/scenarios/${scenarioId}/terminal?ticket=${'a'.repeat(20)}`,
          { headers: { authorization: `Bearer ${token}` } },
        );
        expect(plain.status).toBe(400);
      });
    });

    it('a ticket works once, only for its scenario, and a ticket of the chat is not a terminal ticket', async () => {
      await withTerminalDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const other = await harness.openGenericChat('other');
        const url = (ticket: string, id = scenarioId) => socketUrl(harness, id, ticket);
        const once = await ticketFor(harness, scenarioId);
        expect(await handshakeStatus(url(once))).toBe(101);
        expect(await handshakeStatus(url(once))).toBe(401);
        const wrong = await ticketFor(harness, other);
        expect(await handshakeStatus(url(wrong))).toBe(401);
        expect(await handshakeStatus(url(''))).toBe(401);
        expect(await handshakeStatus(url('short'))).toBe(401);
        const log = JSON.stringify(await harness.daemon.store.events.readFrom(0, 100_000));
        expect(log).not.toContain(once);
        expect(log).not.toContain(await tokenOf(harness));
      });
    });

    it('opens a shell, echoes what is typed, and the session outlives the socket that opened it', async () => {
      await withTerminalDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const first = await TerminalClient.open(harness, scenarioId);
        expect((await first.next('sessions')).sessions).toEqual([]);

        first.send({ type: 'open', clientId: 'c1', cols: 100, rows: 30 });
        const opened = await first.next('opened');
        expect(opened.clientId).toBe('c1');
        expect(opened.terminal).toMatchObject({
          scenarioId,
          origin: 'producer',
          state: 'running',
          pty: false,
          place: 'host',
        });
        const terminalId = opened.terminal.id;
        await first.next('attached', (frame) => frame.terminal.id === terminalId);

        first.send({ type: 'input', terminalId, data: 'hello\n' });
        await waitFor('the echo', () =>
          Promise.resolve(first.textOf(terminalId).includes('echo:hello') || undefined),
        );
        first.send({ type: 'resize', terminalId, cols: 90, rows: 20 });
        expect(await first.next('resized')).toMatchObject({
          terminalId,
          cols: 90,
          rows: 20,
          applied: false,
        });
        first.send({ type: 'list' });
        expect((await first.next('sessions', () => true, 1)).sessions.map((s) => s.id)).toEqual([
          terminalId,
        ]);

        // Closing the socket does not end the shell: only the window closed.
        expect(await first.close()).toBe(1000);
        await waitFor('the socket close event', async () =>
          (await eventsOfType(harness, 'terminal.socket_closed')).at(0),
        );
        expect((await eventsOfType(harness, 'terminal.socket_closed'))[0]).toMatchObject({
          scenarioId,
          payload: { reason: 'client_closed' },
        });
        expect(harness.daemon.terminalService.runningIn(scenarioId)).toBe(1);

        // A new socket finds it and, on attach, gets the buffer from its first byte.
        const second = await TerminalClient.open(harness, scenarioId);
        const listed = await second.next('sessions');
        expect(listed.sessions.map((s) => s.id)).toEqual([terminalId]);
        second.send({ type: 'attach', terminalId });
        await second.next('attached', (frame) => frame.terminal.id === terminalId);
        const replay = await second.next('output', (frame) => frame.terminalId === terminalId);
        expect(replay.offset).toBe(0);
        expect(replay.data).toContain('echo:hello');
        // Live output goes on from there, and a detached socket hears nothing.
        second.send({ type: 'input', terminalId, data: 'again\n' });
        await waitFor('the second echo', () =>
          Promise.resolve(second.textOf(terminalId).includes('echo:again') || undefined),
        );
        second.send({ type: 'detach', terminalId });
        second.send({ type: 'list' });
        await second.next('sessions', () => true, 1);
        const heard = second.textOf(terminalId);
        second.send({ type: 'input', terminalId, data: 'unheard\n' });
        await waitFor('the buffer to hold the third echo', () =>
          Promise.resolve(
            harness.daemon.terminalService
              .read(scenarioId, terminalId)
              .text.includes('echo:unheard') || undefined,
          ),
        );
        expect(second.textOf(terminalId)).toBe(heard);

        // `close` ends the shell; the socket that was not attached is told by the frame.
        second.send({ type: 'close', terminalId });
        expect(await second.next('exit', (frame) => frame.terminalId === terminalId)).toMatchObject(
          {
            terminalId,
          },
        );
        const closedEvent = await waitFor('terminal.closed', async () =>
          (await eventsOfType(harness, 'terminal.closed')).at(0),
        );
        expect(closedEvent).toMatchObject({ payload: { terminalId, reason: 'closed' } });
        // What was typed and printed is in no event.
        const log = JSON.stringify(await harness.daemon.store.events.readFrom(0, 100_000));
        expect(log).not.toContain('echo:hello');
        expect(log).not.toContain('unheard');
        await second.close();
      });
    });

    it('answers an invalid frame and an unknown terminal with an error frame and keeps the socket open', async () => {
      await withTerminalDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const client = await TerminalClient.open(harness, scenarioId);
        client.send({ type: 'shout' });
        expect(await client.next('error')).toMatchObject({ error: { code: 'invalid_input' } });
        client.send({ type: 'input', terminalId: 'T-none', data: 'x' });
        const missing = await client.next('error', (frame) => frame.terminalId === 'T-none');
        expect(missing.error.code).toBe('not_found');
        client.send({ type: 'attach', terminalId: 'T-none' });
        await waitFor('the second not_found', () =>
          Promise.resolve(
            client.frames.filter((frame) => frame.type === 'error' && frame.terminalId === 'T-none')
              .length === 2 || undefined,
          ),
        );
        const rejected = await eventsOfType(harness, 'api.client_rejected');
        expect(
          rejected.some((event) => (event.payload as { reason: string }).reason === 'message'),
        ).toBe(true);
        // Still open: it can list.
        client.send({ type: 'list' });
        await client.next('sessions', () => true, 1);
        const denied = await eventsOfType(harness, 'terminal.denied');
        expect(
          denied.some((event) => (event.payload as { reason: string }).reason === 'not_found'),
        ).toBe(true);
        await client.close();
      });
    });

    it('closes the open sockets when the token is rotated, and the shell goes on', async () => {
      await withTerminalDaemon({}, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const client = await TerminalClient.open(harness, scenarioId);
        client.send({ type: 'open' });
        const { terminal } = await client.next('opened');
        const spare = await ticketFor(harness, scenarioId);
        const answer = await fetch(`${harness.daemon.api.url}/v1/api-token/rotate`, {
          method: 'POST',
          headers: { authorization: `Bearer ${await tokenOf(harness)}` },
        });
        expect(answer.status).toBe(200);
        expect(await client.closed).toBe(1008);
        expect(await handshakeStatus(socketUrl(harness, scenarioId, spare))).toBe(401);
        const event = await waitFor('the close event', async () =>
          (await eventsOfType(harness, 'terminal.socket_closed')).at(0),
        );
        expect(event).toMatchObject({ payload: { reason: 'token_rotated', code: 1008 } });
        expect(harness.daemon.terminalService.get(scenarioId, terminal.id).state).toBe('running');
      });
    });

    it('app.terminal: off refuses the shell with an error frame and terminal.denied', async () => {
      await withTerminalDaemon({ mode: 'off' }, async (harness) => {
        const scenarioId = await harness.openGenericChat('talk');
        const client = await TerminalClient.open(harness, scenarioId);
        client.send({ type: 'open' });
        const refused = await client.next('error');
        expect(refused.error.code).toBe('forbidden');
        const denied = await waitFor('terminal.denied', async () =>
          (await eventsOfType(harness, 'terminal.denied')).at(0),
        );
        expect(denied).toMatchObject({
          scenarioId,
          payload: { origin: 'producer', reason: 'app_terminal_off' },
        });
        expect(harness.daemon.terminalService.runningIn(scenarioId)).toBe(0);
        await client.close();
      });
    });

    it('the daemon stopping ends the shells (daemon_stop)', async () => {
      let scenarioId = '';
      let terminalId = '';
      await withTerminalDaemon({}, async (harness) => {
        scenarioId = await harness.openGenericChat('talk');
        const client = await TerminalClient.open(harness, scenarioId);
        client.send({ type: 'open' });
        terminalId = (await client.next('opened')).terminal.id;
        await harness.daemon.terminalService.closeAll();
        expect(harness.daemon.terminalService.get(scenarioId, terminalId).state).toBe('exited');
        expect(await client.next('exit', (frame) => frame.terminalId === terminalId)).toBeDefined();
        const closed = await waitFor('terminal.closed', async () =>
          (await eventsOfType(harness, 'terminal.closed')).at(0),
        );
        expect(closed).toMatchObject({ payload: { terminalId, reason: 'daemon_stop' } });
        await client.close();
      });
      expect(scenarioId).not.toBe('');
    });
  },
);
