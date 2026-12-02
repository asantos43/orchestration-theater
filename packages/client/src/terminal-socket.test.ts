// SPDX-License-Identifier: MPL-2.0
import type { ChatTicket, TerminalInfo, TerminalServerMessage } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from './client.js';
import type { ConnectionDetail, ConnectionState } from './connection.js';
import { ApiInputError, ApiNetworkError, ApiProtocolError, ApiRequestError } from './errors.js';
import { createFakeSockets, type FakeWebSocket } from './fake-websocket.test-support.js';
import { startTestDaemon, type TestDaemon } from './test-daemon.test-support.js';
import { createTestClock, waitFor, type TestClock } from './test-clock.test-support.js';
import {
  TerminalNotOpenError,
  TerminalSocket,
  type TerminalSocketOptions,
  type TerminalSocketTarget,
} from './terminal-socket.js';

const sockets: TerminalSocket[] = [];
const daemons: TestDaemon[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const daemon of daemons.splice(0)) await daemon.close();
});

const ticketNumber = (n: number): string => `ticket-${String(n).padStart(12, '0')}`;

interface Rig {
  readonly terminal: TerminalSocket;
  readonly clock: TestClock;
  readonly made: FakeWebSocket[];
  readonly tickets: string[];
  readonly messages: TerminalServerMessage[];
  readonly states: ConnectionState[];
}

function rig(
  options: TerminalSocketOptions = {},
  extra: {
    scenarioId?: string;
    createTicket?: (call: number, signal: AbortSignal) => Promise<ChatTicket>;
  } = {},
): Rig {
  const clock = createTestClock();
  const { Socket, sockets: made } = createFakeSockets();
  const tickets: string[] = [];
  const target: TerminalSocketTarget = {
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
  const terminal = new TerminalSocket(target, extra.scenarioId ?? 'S1', {
    clock,
    random: () => 0.5,
    ...options,
  });
  sockets.push(terminal);
  const messages: TerminalServerMessage[] = [];
  const states: ConnectionState[] = [];
  terminal.onMessage((message) => messages.push(message));
  terminal.onState((state) => states.push(state));
  return { terminal, clock, made, tickets, messages, states };
}

async function openSocket(made: FakeWebSocket[], index = 0): Promise<FakeWebSocket> {
  await waitFor(() => made.length > index, `socket ${String(index)}`);
  const socket = made[index];
  if (socket === undefined) throw new Error('unreachable');
  socket.open();
  return socket;
}

const info = (id: string, state: 'running' | 'exited' = 'running'): TerminalInfo => ({
  id,
  scenarioId: 'S1',
  origin: 'producer',
  label: 'shell',
  state,
  exitCode: null,
  signal: null,
  cols: 80,
  rows: 24,
  pty: false,
  place: 'sandbox',
  startedAt: 1,
  outputBytes: 0,
});

describe('TerminalSocket: connecting', () => {
  it('trades for a ticket and opens ws://host/v1/scenarios/:id/terminal?ticket=', async () => {
    const { terminal, made, tickets, states } = rig();
    terminal.start();
    const socket = await openSocket(made);
    expect(tickets).toEqual(['S1']);
    expect(socket.url).toBe(
      `ws://127.0.0.1:7777/v1/scenarios/S1/terminal?ticket=${ticketNumber(1)}`,
    );
    expect(states).toEqual(['connecting', 'open']);
    expect(socket.sent).toEqual([]);
  });

  it('refuses a scenario id outside the contract before any call', () => {
    const target: TerminalSocketTarget = {
      url: 'http://127.0.0.1:7777',
      createTicket: () => Promise.reject(new Error('never')),
    };
    expect(() => new TerminalSocket(target, '')).toThrow(ApiInputError);
  });

  it('stops at once, without retrying, when the ticket is refused for good', async () => {
    const { terminal, tickets, states } = rig(
      {},
      {
        createTicket: () =>
          Promise.reject(
            new ApiRequestError({
              status: 404,
              body: { code: 'not_found', message: 'no' },
            }),
          ),
      },
    );
    terminal.start();
    await waitFor(() => states.includes('closed'), 'closed');
    expect(tickets).toHaveLength(1);
  });
});

describe('TerminalSocket: frames', () => {
  it('delivers the frames of the daemon in order and tracks the attached sessions', async () => {
    const { terminal, made, messages } = rig();
    terminal.start();
    const socket = await openSocket(made);
    socket.receive({ type: 'sessions', sessions: [info('T1')] });
    socket.receive({ type: 'opened', terminal: info('T2') });
    socket.receive({ type: 'output', terminalId: 'T2', offset: 0, data: 'hi\n' });
    expect(messages.map((message) => message.type)).toEqual(['sessions', 'opened', 'output']);
    expect(terminal.attached).toEqual(['T2']);
    socket.receive({ type: 'attached', terminal: info('T1') });
    expect(terminal.attached).toEqual(['T2', 'T1']);
    socket.receive({
      type: 'error',
      terminalId: 'T2',
      error: { code: 'not_found', message: 'gone' },
    });
    expect(terminal.attached).toEqual(['T1']);
  });

  it('fails the socket with an ApiProtocolError on a frame outside the contract', async () => {
    const { terminal, made, states, details } = rigWithDetails();
    terminal.start();
    const socket = await openSocket(made);
    socket.receive({ type: 'nope' });
    await waitFor(() => states.includes('closed'), 'closed');
    expect(socket.closes[0]?.code).toBe(1002);
    expect(details.some((detail) => detail.error instanceof ApiProtocolError)).toBe(true);
  });

  it('under skip, drops the bad frame, tells onInvalid and goes on', async () => {
    const { terminal, made, messages } = rig({ invalidMessages: 'skip' });
    const invalid: unknown[] = [];
    terminal.onInvalid((error) => invalid.push(error));
    terminal.start();
    const socket = await openSocket(made);
    socket.receive('{broken');
    socket.receive({ type: 'nope' });
    socket.receiveBinary(new Uint8Array([0]));
    socket.receive({ type: 'sessions', sessions: [] });
    expect(invalid).toHaveLength(3);
    expect(messages.map((message) => message.type)).toEqual(['sessions']);
    expect(terminal.state).toBe('open');
  });
});

describe('TerminalSocket: sending', () => {
  it('sends a valid frame as JSON, once the socket is open', async () => {
    const { terminal, made } = rig();
    terminal.start();
    const socket = await openSocket(made);
    terminal.send({ type: 'open', cols: 100, rows: 30 });
    terminal.send({ type: 'input', terminalId: 'T1', data: 'ls\n' });
    expect(socket.sentMessages()).toEqual([
      { type: 'open', cols: 100, rows: 30 },
      { type: 'input', terminalId: 'T1', data: 'ls\n' },
    ]);
  });

  it('throws ApiInputError for a frame outside the contract, and sends nothing', async () => {
    const { terminal, made } = rig();
    terminal.start();
    const socket = await openSocket(made);
    expect(() => {
      terminal.send({ type: 'input', terminalId: '', data: 'x' });
    }).toThrow(ApiInputError);
    expect(socket.sent).toEqual([]);
  });

  it('throws TerminalNotOpenError, queueing nothing, before the socket opens and during a drop', async () => {
    const { terminal, made } = rig();
    expect(() => {
      terminal.send({ type: 'list' });
    }).toThrow(TerminalNotOpenError);
    terminal.start();
    const first = await openSocket(made);
    first.drop();
    await waitFor(() => made.length === 2, 'the new socket');
    expect(() => {
      terminal.send({ type: 'input', terminalId: 'T1', data: 'late' });
    }).toThrow(TerminalNotOpenError);
    const second = await openSocket(made, 1);
    expect(first.sent).toEqual([]);
    expect(second.sent).toEqual([]);
  });

  it('forgets a session on detach and on close', async () => {
    const { terminal, made } = rig();
    terminal.start();
    const socket = await openSocket(made);
    socket.receive({ type: 'attached', terminal: info('T1') });
    socket.receive({ type: 'attached', terminal: info('T2') });
    terminal.send({ type: 'detach', terminalId: 'T1' });
    expect(terminal.attached).toEqual(['T2']);
    terminal.send({ type: 'close', terminalId: 'T2' });
    expect(terminal.attached).toEqual([]);
  });
});

describe('TerminalSocket: reconnection', () => {
  it('after a drop, gets a new ticket and attaches again to every session it had', async () => {
    const { terminal, made, tickets, clock } = rig();
    terminal.start();
    const first = await openSocket(made);
    first.receive({ type: 'opened', terminal: info('T1') });
    first.receive({ type: 'attached', terminal: info('T2') });
    first.drop(1006);
    const second = await openSocket(made, 1);
    expect(tickets).toEqual(['S1', 'S1']);
    expect(second.url).toContain(`ticket=${ticketNumber(2)}`);
    expect(second.sentMessages()).toEqual([
      { type: 'attach', terminalId: 'T1' },
      { type: 'attach', terminalId: 'T2' },
    ]);
    expect(clock.sleeps).toEqual([1000]);
  });

  it('does not attach again to a session the daemon said is gone', async () => {
    const { terminal, made } = rig();
    terminal.start();
    const first = await openSocket(made);
    first.receive({ type: 'attached', terminal: info('T1') });
    first.receive({
      type: 'error',
      terminalId: 'T1',
      error: { code: 'not_found', message: 'gone' },
    });
    first.drop();
    const second = await openSocket(made, 1);
    expect(second.sent).toEqual([]);
  });

  it('closes the socket of the runtime and forgets everything on close()', async () => {
    const { terminal, made } = rig();
    terminal.start();
    const socket = await openSocket(made);
    socket.receive({ type: 'attached', terminal: info('T1') });
    terminal.close();
    expect(terminal.state).toBe('closed');
    expect(socket.closes[0]?.code).toBe(1000);
    expect(terminal.attached).toEqual([]);
  });

  it('retries a network failure of the ticket call', async () => {
    const { terminal, made, tickets } = rig(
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
    terminal.start();
    await openSocket(made);
    expect(tickets).toHaveLength(2);
    expect(terminal.state).toBe('open');
  });
});

/** Same as `rig`, with the details of every state change (for the error that closed the socket). */
function rigWithDetails(): Rig & { readonly details: ConnectionDetail[] } {
  const base = rig();
  const details: ConnectionDetail[] = [];
  base.terminal.onState((_state, detail) => details.push(detail));
  return { ...base, details };
}

describe('ApiClient.terminal', () => {
  it('gets the ticket with the token of the client and keeps the token out of the socket URL', async () => {
    const ticket = 'ticket-abcdefghijklmnop';
    const daemon = await startTestDaemon({
      handler: (request) =>
        request.method === 'POST' && request.target === '/v1/terminal-tickets'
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
    const terminal = client.terminal('S1', { webSocket: Socket, clock: createTestClock() });
    sockets.push(terminal);
    terminal.start();
    const socket = await openSocket(made);
    const request = daemon.requests.find((entry) => entry.target === '/v1/terminal-tickets');
    expect(request?.headers.authorization).toBe(`Bearer ${daemon.token}`);
    expect(JSON.parse(request?.body ?? '{}')).toEqual({ scenarioId: 'S1' });
    const wsUrl = daemon.url.replace('http:', 'ws:');
    expect(socket.url).toBe(`${wsUrl}/v1/scenarios/S1/terminal?ticket=${ticket}`);
    expect(socket.url).not.toContain(daemon.token);
  });

  it('stops at once when the daemon answers 404 to the ticket', async () => {
    const daemon = await startTestDaemon({
      handler: (request) =>
        request.target === '/v1/terminal-tickets'
          ? { status: 404, json: { error: { code: 'not_found', message: 'No such scenario' } } }
          : undefined,
    });
    daemons.push(daemon);
    const { Socket, sockets: made } = createFakeSockets();
    const client = new ApiClient({ url: daemon.url, token: daemon.token });
    const terminal = client.terminal('S404', { webSocket: Socket, clock: createTestClock() });
    sockets.push(terminal);
    terminal.start();
    await terminal.done;
    expect(made).toHaveLength(0);
    expect(terminal.detail.error).toMatchObject({ status: 404, code: 'not_found' });
  });
});
