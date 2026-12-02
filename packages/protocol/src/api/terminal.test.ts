// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  TERMINAL_CLIENT_MESSAGE_TYPES,
  TERMINAL_COLS_MAX,
  TERMINAL_INPUT_MAX,
  TERMINAL_ROWS_MAX,
  TERMINAL_SERVER_MESSAGE_TYPES,
  TERMINAL_TICKET_TTL_MS,
  TerminalClientMessageSchema,
  TerminalInfoSchema,
  TerminalServerMessageSchema,
  TerminalTicketRequestSchema,
  TerminalTicketSchema,
  createTerminalTicket,
  openTerminalSocket,
} from './terminal.js';

const info = {
  id: 'T1',
  scenarioId: 'S1',
  origin: 'producer',
  label: 'shell',
  state: 'running',
  exitCode: null,
  signal: null,
  cols: 80,
  rows: 24,
  pty: false,
  place: 'sandbox',
  startedAt: 1_700_000_000_000,
  outputBytes: 0,
};

const clientMessages = [
  { type: 'list' },
  { type: 'open' },
  { type: 'open', cols: 120, rows: 40, clientId: 'c1' },
  { type: 'attach', terminalId: 'T1' },
  { type: 'detach', terminalId: 'T1' },
  { type: 'input', terminalId: 'T1', data: 'ls\n' },
  { type: 'resize', terminalId: 'T1', cols: 100, rows: 30 },
  { type: 'close', terminalId: 'T1' },
];

const serverMessages = [
  { type: 'sessions', sessions: [] },
  { type: 'sessions', sessions: [info] },
  { type: 'opened', terminal: info, clientId: 'c1' },
  { type: 'attached', terminal: info },
  { type: 'output', terminalId: 'T1', offset: 0, data: 'hello' },
  { type: 'resized', terminalId: 'T1', cols: 100, rows: 30, applied: false },
  { type: 'exit', terminalId: 'T1', exitCode: 0, signal: null },
  { type: 'exit', terminalId: 'T1', exitCode: null, signal: 'SIGTERM' },
  { type: 'error', error: { code: 'not_found', message: 'no such terminal' }, terminalId: 'T9' },
  { type: 'error', error: { code: 'forbidden', message: 'the terminal is off' } },
];

describe('the terminal session as the client sees it', () => {
  it('round-trips and refuses extra or missing fields', () => {
    expect(TerminalInfoSchema.parse(info)).toEqual(info);
    expect(TerminalInfoSchema.safeParse({ ...info, extra: 1 }).success).toBe(false);
    expect(TerminalInfoSchema.safeParse({ ...info, origin: 'robot' }).success).toBe(false);
    expect(TerminalInfoSchema.safeParse({ ...info, place: 'cloud' }).success).toBe(false);
    expect(TerminalInfoSchema.safeParse({ ...info, cols: 0 }).success).toBe(false);
    expect(TerminalInfoSchema.safeParse({ ...info, id: undefined }).success).toBe(false);
  });
});

describe('the messages of the client', () => {
  it('round-trips each kind', () => {
    for (const message of clientMessages) {
      expect(TerminalClientMessageSchema.parse(message)).toEqual(message);
    }
  });

  it('refuses an unknown type, a missing type, extra fields and out-of-range values', () => {
    expect(TerminalClientMessageSchema.safeParse({ type: 'shout' }).success).toBe(false);
    expect(TerminalClientMessageSchema.safeParse({}).success).toBe(false);
    expect(TerminalClientMessageSchema.safeParse({ type: 'list', extra: 1 }).success).toBe(false);
    expect(TerminalClientMessageSchema.safeParse({ type: 'attach' }).success).toBe(false);
    expect(TerminalClientMessageSchema.safeParse({ type: 'input', terminalId: 'T1' }).success).toBe(
      false,
    );
    expect(
      TerminalClientMessageSchema.safeParse({ type: 'open', cols: TERMINAL_COLS_MAX + 1 }).success,
    ).toBe(false);
    expect(TerminalClientMessageSchema.safeParse({ type: 'open', rows: 0 }).success).toBe(false);
    expect(
      TerminalClientMessageSchema.safeParse({
        type: 'resize',
        terminalId: 'T1',
        cols: 80,
        rows: TERMINAL_ROWS_MAX + 1,
      }).success,
    ).toBe(false);
    expect(
      TerminalClientMessageSchema.safeParse({
        type: 'input',
        terminalId: 'T1',
        data: 'x'.repeat(TERMINAL_INPUT_MAX),
      }).success,
    ).toBe(true);
    expect(
      TerminalClientMessageSchema.safeParse({
        type: 'input',
        terminalId: 'T1',
        data: 'x'.repeat(TERMINAL_INPUT_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it('lists every type', () => {
    expect([...TERMINAL_CLIENT_MESSAGE_TYPES].sort()).toEqual(
      ['attach', 'close', 'detach', 'input', 'list', 'open', 'resize'].sort(),
    );
  });
});

describe('the messages of the daemon', () => {
  it('round-trips each kind', () => {
    for (const message of serverMessages) {
      expect(TerminalServerMessageSchema.parse(message)).toEqual(message);
    }
  });

  it('refuses an unknown type, a negative offset and extra fields', () => {
    expect(TerminalServerMessageSchema.safeParse({ type: 'welcome' }).success).toBe(false);
    expect(
      TerminalServerMessageSchema.safeParse({
        type: 'output',
        terminalId: 'T1',
        offset: -1,
        data: '',
      }).success,
    ).toBe(false);
    expect(
      TerminalServerMessageSchema.safeParse({ type: 'sessions', sessions: [], extra: 1 }).success,
    ).toBe(false);
    expect(
      TerminalServerMessageSchema.safeParse({
        type: 'error',
        error: { code: 'nope', message: 'x' },
      }).success,
    ).toBe(false);
  });

  it('lists every type', () => {
    expect([...TERMINAL_SERVER_MESSAGE_TYPES].sort()).toEqual(
      ['attached', 'error', 'exit', 'opened', 'output', 'resized', 'sessions'].sort(),
    );
  });
});

describe('the ticket and the routes', () => {
  it('has the shape and the validity of the chat ticket', () => {
    expect(TerminalTicketRequestSchema.parse({ scenarioId: 'S1' })).toEqual({ scenarioId: 'S1' });
    expect(TerminalTicketRequestSchema.safeParse({}).success).toBe(false);
    const ticket = { ticket: 'x'.repeat(32), expiresInMs: TERMINAL_TICKET_TTL_MS };
    expect(TerminalTicketSchema.parse(ticket)).toEqual(ticket);
    expect(TerminalTicketSchema.safeParse({ ticket: 'short', expiresInMs: 1 }).success).toBe(false);
    expect(TERMINAL_TICKET_TTL_MS).toBe(30_000);
  });

  it('declares the ticket route and the socket route', () => {
    expect(createTerminalTicket.method).toBe('POST');
    expect(createTerminalTicket.path).toBe('/v1/terminal-tickets');
    expect(openTerminalSocket.kind).toBe('websocket');
    expect(openTerminalSocket.path).toBe('/v1/scenarios/:id/terminal');
    expect(openTerminalSocket.clientMessage).toBe(TerminalClientMessageSchema);
    expect(openTerminalSocket.response).toBe(TerminalServerMessageSchema);
    expect(openTerminalSocket.query.safeParse({ ticket: 'x'.repeat(32) }).success).toBe(true);
    expect(openTerminalSocket.query.safeParse({}).success).toBe(false);
  });
});
