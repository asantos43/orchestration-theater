// SPDX-License-Identifier: MPL-2.0
import type { BrowserServerMessage, ChatTicket } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BrowserNotOpenError,
  BrowserSocket,
  type BrowserSocketOptions,
  type BrowserSocketTarget,
} from './browser-socket.js';
import { ApiClient } from './client.js';
import type { ConnectionDetail, ConnectionState } from './connection.js';
import { ApiInputError, ApiNetworkError, ApiProtocolError, ApiRequestError } from './errors.js';
import { createFakeSockets, type FakeWebSocket } from './fake-websocket.test-support.js';
import { createTestClock, waitFor, type TestClock } from './test-clock.test-support.js';
import { startTestDaemon, type TestDaemon } from './test-daemon.test-support.js';

const sockets: BrowserSocket[] = [];
const daemons: TestDaemon[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const daemon of daemons.splice(0)) await daemon.close();
});

const ticketNumber = (n: number): string => `ticket-${String(n).padStart(12, '0')}`;

interface Rig {
  readonly browser: BrowserSocket;
  readonly clock: TestClock;
  readonly made: FakeWebSocket[];
  readonly tickets: string[];
  readonly messages: BrowserServerMessage[];
  readonly states: ConnectionState[];
}

function rig(
  options: BrowserSocketOptions = {},
  extra: {
    scenarioId?: string;
    createTicket?: (call: number, signal: AbortSignal) => Promise<ChatTicket>;
  } = {},
): Rig {
  const clock = createTestClock();
  const { Socket, sockets: made } = createFakeSockets();
  const tickets: string[] = [];
  const target: BrowserSocketTarget = {
    url: 'http://127.0.0.1:7777/',
    webSocket: Socket,
    createTicket: (id, signal) => {
      tickets.push(id);
      const call = tickets.length;
      return extra.createTicket === undefined
        ? Promise.resolve({ ticket: ticketNumber(call), expiresInMs: 30_000 })
        : extra.createTicket(call, signal);
    },
  };
  const browser = new BrowserSocket(target, extra.scenarioId ?? 'S1', {
    clock,
    random: () => 0.5,
    ...options,
  });
  sockets.push(browser);
  const messages: BrowserServerMessage[] = [];
  const states: ConnectionState[] = [];
  browser.onMessage((message) => messages.push(message));
  browser.onState((state) => states.push(state));
  return { browser, clock, made, tickets, messages, states };
}

async function openSocket(made: FakeWebSocket[], index = 0): Promise<FakeWebSocket> {
  await waitFor(() => made.length > index, `socket ${String(index)}`);
  const socket = made[index];
  if (socket === undefined) throw new Error('unreachable');
  socket.open();
  return socket;
}

const state = (): BrowserServerMessage => ({
  type: 'state',
  scenarioId: 'S1',
  mode: 'control',
  control: 'agent',
  page: { url: 'http://localhost:4173/', title: 'App' },
  available: true,
});

describe('BrowserSocket: connecting', () => {
  it('trades for a ticket and opens ws://host/v1/scenarios/:id/browser?ticket=', async () => {
    const { browser, made, tickets, states } = rig();
    browser.start();
    const socket = await openSocket(made);
    expect(tickets).toEqual(['S1']);
    expect(socket.url).toBe(
      `ws://127.0.0.1:7777/v1/scenarios/S1/browser?ticket=${ticketNumber(1)}`,
    );
    expect(states).toEqual(['connecting', 'open']);
    expect(socket.sent).toEqual([]);
  });

  it('refuses a scenario id outside the contract before any call', () => {
    const target: BrowserSocketTarget = {
      url: 'http://127.0.0.1:7777',
      createTicket: () => Promise.reject(new Error('never')),
    };
    expect(() => new BrowserSocket(target, '')).toThrow(ApiInputError);
  });

  it('stops at once, without retrying, when the ticket is refused for good', async () => {
    const { browser, tickets, states } = rig(
      {},
      {
        createTicket: () =>
          Promise.reject(
            new ApiRequestError({ status: 404, body: { code: 'not_found', message: 'no' } }),
          ),
      },
    );
    browser.start();
    await waitFor(() => states.includes('closed'), 'closed');
    expect(tickets).toHaveLength(1);
  });

  it('retries a network failure of the ticket call', async () => {
    const { browser, made, tickets } = rig(
      {},
      {
        createTicket: (call) =>
          call === 1
            ? Promise.reject(
                new ApiNetworkError({
                  reason: 'connection',
                  origin: 'http://127.0.0.1:7777',
                  detail: 'down',
                }),
              )
            : Promise.resolve({ ticket: ticketNumber(call), expiresInMs: 30_000 }),
      },
    );
    browser.start();
    await openSocket(made);
    expect(tickets).toHaveLength(2);
    expect(browser.state).toBe('open');
  });
});

describe('BrowserSocket: frames', () => {
  it('delivers the frames of the daemon in order', async () => {
    const { browser, made, messages } = rig();
    browser.start();
    const socket = await openSocket(made);
    socket.receive(state());
    socket.receive({
      type: 'started',
      quality: 60,
      everyNthFrame: 2,
      maxWidth: 1280,
      maxHeight: 720,
    });
    socket.receive({
      type: 'frame',
      seq: 0,
      width: 1280,
      height: 720,
      mimeType: 'image/jpeg',
      data: '/9j/',
    });
    socket.receive({ type: 'control', holder: 'producer', reason: 'taken' });
    socket.receive({ type: 'page', page: null });
    socket.receive({
      type: 'element',
      ref: 1,
      pick: false,
      element: null,
      page: { url: 'http://localhost:4173/', title: 'App' },
    });
    socket.receive({ type: 'error', error: { code: 'forbidden', message: 'no' }, request: 'take' });
    expect(messages.map((message) => message.type)).toEqual([
      'state',
      'started',
      'frame',
      'control',
      'page',
      'element',
      'error',
    ]);
  });

  it('fails the socket with an ApiProtocolError on a frame outside the contract', async () => {
    const { browser, made, states } = rig();
    const details: ConnectionDetail[] = [];
    browser.onState((_state, detail) => details.push(detail));
    browser.start();
    const socket = await openSocket(made);
    socket.receive({ type: 'frame', seq: 0 });
    await waitFor(() => states.includes('closed'), 'closed');
    expect(socket.closes[0]?.code).toBe(1002);
    expect(details.some((detail) => detail.error instanceof ApiProtocolError)).toBe(true);
  });

  it('under skip, drops the bad frame, tells onInvalid and goes on', async () => {
    const { browser, made, messages } = rig({ invalidMessages: 'skip' });
    const invalid: unknown[] = [];
    browser.onInvalid((error) => invalid.push(error));
    browser.start();
    const socket = await openSocket(made);
    socket.receive('{broken');
    socket.receive({ type: 'nope' });
    socket.receiveBinary(new Uint8Array([0]));
    socket.receive({ type: 'page', page: null });
    expect(invalid).toHaveLength(3);
    expect(messages.map((message) => message.type)).toEqual(['page']);
    expect(browser.state).toBe('open');
  });
});

describe('BrowserSocket: sending', () => {
  it('sends a valid frame as JSON, once the socket is open', async () => {
    const { browser, made } = rig();
    browser.start();
    const socket = await openSocket(made);
    browser.send({ type: 'take' });
    browser.send({ type: 'mouse', action: 'down', x: 10, y: 20, button: 'left', clickCount: 1 });
    browser.send({ type: 'key', action: 'down', key: 'Enter' });
    browser.send({ type: 'text', text: 'hello' });
    browser.send({ type: 'navigate', url: 'http://localhost:4173/' });
    browser.send({ type: 'inspect', ref: 1, x: 3, y: 4, pick: false });
    expect(socket.sentMessages()).toEqual([
      { type: 'take' },
      { type: 'mouse', action: 'down', x: 10, y: 20, button: 'left', clickCount: 1 },
      { type: 'key', action: 'down', key: 'Enter' },
      { type: 'text', text: 'hello' },
      { type: 'navigate', url: 'http://localhost:4173/' },
      { type: 'inspect', ref: 1, x: 3, y: 4, pick: false },
    ]);
  });

  it('throws ApiInputError for a frame outside the contract, and sends nothing', async () => {
    const { browser, made } = rig();
    browser.start();
    const socket = await openSocket(made);
    expect(() => {
      browser.send({ type: 'text', text: '' });
    }).toThrow(ApiInputError);
    expect(() => {
      browser.send({ type: 'mouse', action: 'move', x: -1, y: 0 });
    }).toThrow(ApiInputError);
    expect(() => {
      browser.send({ type: 'inspect', ref: 1, x: -1, y: 0, pick: true });
    }).toThrow(ApiInputError);
    expect(socket.sent).toEqual([]);
  });

  it('throws BrowserNotOpenError, queueing nothing, before the socket opens and during a drop', async () => {
    const { browser, made } = rig();
    expect(() => {
      browser.send({ type: 'take' });
    }).toThrow(BrowserNotOpenError);
    browser.start();
    const first = await openSocket(made);
    first.drop();
    await waitFor(() => made.length === 2, 'the new socket');
    expect(() => {
      browser.send({ type: 'mouse', action: 'down', x: 1, y: 1 });
    }).toThrow(BrowserNotOpenError);
    const second = await openSocket(made, 1);
    expect(first.sent).toEqual([]);
    expect(second.sent).toEqual([]);
  });
});

describe('BrowserSocket: watching', () => {
  it('remembers a watch made before the socket opens and sends it when it does', async () => {
    const { browser, made } = rig();
    browser.send({ type: 'watch' });
    expect(browser.watching).toBe(true);
    browser.start();
    const socket = await openSocket(made);
    expect(socket.sentMessages()).toEqual([{ type: 'watch' }]);
  });

  it('after a drop, gets a new ticket and watches again, but does not ask for the control again', async () => {
    const { browser, made, tickets, clock } = rig();
    browser.start();
    const first = await openSocket(made);
    browser.send({ type: 'watch' });
    browser.send({ type: 'take' });
    expect(first.sentMessages()).toEqual([{ type: 'watch' }, { type: 'take' }]);
    first.drop(1006);
    const second = await openSocket(made, 1);
    expect(tickets).toEqual(['S1', 'S1']);
    expect(second.url).toContain(`ticket=${ticketNumber(2)}`);
    expect(second.sentMessages()).toEqual([{ type: 'watch' }]);
    expect(clock.sleeps).toEqual([1000]);
  });

  it('does not watch again after an unwatch', async () => {
    const { browser, made } = rig();
    browser.start();
    const first = await openSocket(made);
    browser.send({ type: 'watch' });
    browser.send({ type: 'unwatch' });
    expect(browser.watching).toBe(false);
    first.drop();
    const second = await openSocket(made, 1);
    expect(second.sent).toEqual([]);
  });

  it('closes the socket of the runtime and forgets everything on close()', async () => {
    const { browser, made } = rig();
    browser.start();
    const socket = await openSocket(made);
    browser.send({ type: 'watch' });
    browser.close();
    expect(browser.state).toBe('closed');
    expect(socket.closes[0]?.code).toBe(1000);
    expect(browser.watching).toBe(false);
  });
});

describe('ApiClient.browser', () => {
  it('gets the ticket with the token of the client and keeps the token out of the socket URL', async () => {
    const ticket = 'ticket-abcdefghijklmnop';
    const daemon = await startTestDaemon({
      handler: (request) =>
        request.method === 'POST' && request.target === '/v1/browser-tickets'
          ? { json: { ticket, expiresInMs: 30_000 } }
          : undefined,
    });
    daemons.push(daemon);
    const { Socket, sockets: made } = createFakeSockets();
    const client = new ApiClient({
      url: daemon.url,
      token: daemon.token,
      daemonId: daemon.daemonId,
    });
    const browser = client.browser('S1', { webSocket: Socket, clock: createTestClock() });
    sockets.push(browser);
    browser.start();
    const socket = await openSocket(made);
    const request = daemon.requests.find((entry) => entry.target === '/v1/browser-tickets');
    expect(request?.headers.authorization).toBe(`Bearer ${daemon.token}`);
    expect(JSON.parse(request?.body ?? '{}')).toEqual({ scenarioId: 'S1' });
    const wsUrl = daemon.url.replace('http:', 'ws:');
    expect(socket.url).toBe(`${wsUrl}/v1/scenarios/S1/browser?ticket=${ticket}`);
    expect(socket.url).not.toContain(daemon.token);
  });

  it('stops at once when the daemon answers 404 to the ticket', async () => {
    const daemon = await startTestDaemon({
      handler: (request) =>
        request.target === '/v1/browser-tickets'
          ? { status: 404, json: { error: { code: 'not_found', message: 'No such scenario' } } }
          : undefined,
    });
    daemons.push(daemon);
    const { Socket, sockets: made } = createFakeSockets();
    const client = new ApiClient({ url: daemon.url, token: daemon.token });
    const browser = client.browser('S404', { webSocket: Socket, clock: createTestClock() });
    sockets.push(browser);
    browser.start();
    await browser.done;
    expect(made).toHaveLength(0);
    expect(browser.detail.error).toMatchObject({ status: 404, code: 'not_found' });
  });
});
