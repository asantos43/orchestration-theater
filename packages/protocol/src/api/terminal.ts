// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { TERMINAL_ORIGINS, TERMINAL_PLACES } from '../terminal-session-events.js';
import { ApiErrorBodySchema } from './errors.js';
import { CHAT_TICKET_PARAM, ChatTicketRequestSchema, ChatTicketSchema } from './chat.js';
import { ScenarioIdSchema } from './ids.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The interactive terminal over a WebSocket (architecture section 10; plan of Phase 12, P13a). The
 * Producer's panel opens shells in the sandbox of the project, types into them and reads what they
 * print; the sessions live in the daemon, so a socket that drops and comes back finds them again
 * and the recent output with them. [proposta] Every shape of this file is a proposal of the plan.
 *
 * - Authentication is the one of the chat: a one-use ticket (`POST /v1/terminal-tickets`, same
 *   lifetime and cap as the chat's) traded for the socket, never the token in a URL.
 * - Sessions and sockets are apart: closing a socket does not end a session. A session ends when
 *   the shell exits, when the Producer closes it or when the daemon stops.
 * - The output is not in the event log: a frame of output carries its `offset` (bytes the session
 *   printed before it), so a client that is attached twice knows what it already has. The daemon
 *   keeps the last `terminal.session.buffer_size` bytes; `attach` replays them.
 * - With the `pipe` adapter a session has no pseudo-terminal (`pty: false`): `resize` is accepted
 *   and has no effect (`applied: false`), and what is typed is not echoed.
 */

/** How long a terminal ticket lives, in milliseconds (the same as the chat's). */
export const TERMINAL_TICKET_TTL_MS = 30_000;

/**
 * `web.terminal.input` (N414, owner, 2026-12-02): how the keys of the Terminal tab of the web reach
 * the session. `auto` (default) sends each key when the session has a pseudo-terminal and edits a
 * line on the page when it has none (the `pipe` adapter has no echo); `line` always edits a line on
 * the page; `raw` always sends each key. The daemon keeps it and serves it in `GET /v1/config`.
 */
export const WEB_TERMINAL_INPUT_MODES = ['auto', 'line', 'raw'] as const;
export type WebTerminalInputMode = (typeof WEB_TERMINAL_INPUT_MODES)[number];

/** The longest `data` of one `input` frame, in characters. [proposta] */
export const TERMINAL_INPUT_MAX = 64 * 1024;

/** The bounds of `cols` and `rows`. [proposta] */
export const TERMINAL_COLS_MAX = 1000;
export const TERMINAL_ROWS_MAX = 500;
/** The size a session starts with when the client says none (a terminal of the old size). */
export const TERMINAL_DEFAULT_COLS = 80;
export const TERMINAL_DEFAULT_ROWS = 24;

const TerminalIdSchema = z.string().min(1).max(256);
const ColsSchema = z.int().min(1).max(TERMINAL_COLS_MAX);
const RowsSchema = z.int().min(1).max(TERMINAL_ROWS_MAX);

/** One session as the client sees it. */
export const TerminalInfoSchema = z.strictObject({
  id: TerminalIdSchema,
  scenarioId: ScenarioIdSchema,
  /** `producer`, or `actor` for the session a `terminal_run` opened. */
  origin: z.enum(TERMINAL_ORIGINS),
  /** A name to show: `shell`, or the role of the Actor. */
  label: z.string().min(1).max(128),
  state: z.enum(['running', 'exited']),
  /** `null` while it runs, or when a signal ended it. */
  exitCode: z.int().nullable(),
  signal: z.string().min(1).max(32).nullable(),
  cols: z.int().min(1),
  rows: z.int().min(1),
  /** Whether the session has a pseudo-terminal: `false` with the `pipe` adapter. */
  pty: z.boolean(),
  place: z.enum(TERMINAL_PLACES),
  /** Epoch milliseconds. */
  startedAt: z.int().min(0),
  /** Everything the session printed so far, in bytes (the buffer holds the last part). */
  outputBytes: z.int().min(0),
});
export type TerminalInfo = z.infer<typeof TerminalInfoSchema>;

/** What the client sends. */
export const TerminalClientMessageSchema = z.discriminatedUnion('type', [
  /** The sessions of the scenario, as `sessions` answers. */
  z.strictObject({ type: z.literal('list') }),
  /** Opens a shell in the working folder of the scenario and attaches to it; `opened` answers. */
  z.strictObject({
    type: z.literal('open'),
    cols: ColsSchema.optional(),
    rows: RowsSchema.optional(),
    /** An id of the client's choosing, given back in `opened`, so it tells which `open` it is. */
    clientId: z.string().min(1).max(64).optional(),
  }),
  /** Attaches to a session: `attached` and the buffer (as `output`) first, then the live output. */
  z.strictObject({ type: z.literal('attach'), terminalId: TerminalIdSchema }),
  /** Stops receiving the output of a session. The session goes on. */
  z.strictObject({ type: z.literal('detach'), terminalId: TerminalIdSchema }),
  /** Text for the shell's stdin. */
  z.strictObject({
    type: z.literal('input'),
    terminalId: TerminalIdSchema,
    data: z.string().max(TERMINAL_INPUT_MAX),
  }),
  z.strictObject({
    type: z.literal('resize'),
    terminalId: TerminalIdSchema,
    cols: ColsSchema,
    rows: RowsSchema,
  }),
  /** Ends the session (and the whole process tree of the shell). */
  z.strictObject({ type: z.literal('close'), terminalId: TerminalIdSchema }),
]);
export type TerminalClientMessage = z.infer<typeof TerminalClientMessageSchema>;

/** What the daemon sends. */
export const TerminalServerMessageSchema = z.discriminatedUnion('type', [
  /** The sessions of the scenario: the first frame of a socket, and the answer to `list`. */
  z.strictObject({
    type: z.literal('sessions'),
    sessions: z.array(TerminalInfoSchema),
  }),
  /** The answer to `open`: the session, already attached. */
  z.strictObject({
    type: z.literal('opened'),
    terminal: TerminalInfoSchema,
    clientId: z.string().min(1).max(64).optional(),
  }),
  /** The answer to `attach`; the `output` frames that follow start with the buffer. */
  z.strictObject({ type: z.literal('attached'), terminal: TerminalInfoSchema }),
  /**
   * What the session printed. `offset` is the number of bytes it printed before `data`; the
   * replay of the buffer starts at the first byte the buffer still holds (`offset` above 0 then
   * means the older part was dropped).
   */
  z.strictObject({
    type: z.literal('output'),
    terminalId: TerminalIdSchema,
    offset: z.int().min(0),
    data: z.string(),
  }),
  /** The answer to `resize`: `applied` is `false` when the session has no pseudo-terminal. */
  z.strictObject({
    type: z.literal('resized'),
    terminalId: TerminalIdSchema,
    cols: z.int().min(1),
    rows: z.int().min(1),
    applied: z.boolean(),
  }),
  /** The shell ended (or the Producer closed it). The session stays listed, as `exited`. */
  z.strictObject({
    type: z.literal('exit'),
    terminalId: TerminalIdSchema,
    exitCode: z.int().nullable(),
    signal: z.string().min(1).max(32).nullable(),
  }),
  /** A frame of the client the daemon refused, or a failure of the socket. */
  z.strictObject({
    type: z.literal('error'),
    error: ApiErrorBodySchema,
    terminalId: TerminalIdSchema.optional(),
  }),
]);
export type TerminalServerMessage = z.infer<typeof TerminalServerMessageSchema>;

/** The `type`s a frame may have, per direction. */
export const TERMINAL_CLIENT_MESSAGE_TYPES = TerminalClientMessageSchema.options.map(
  (option) => option.shape.type.value,
);
export const TERMINAL_SERVER_MESSAGE_TYPES = TerminalServerMessageSchema.options.map(
  (option) => option.shape.type.value,
);

/** A ticket for the terminal socket: the shape and the rules of the chat's. */
export const TerminalTicketRequestSchema = ChatTicketRequestSchema;
export const TerminalTicketSchema = ChatTicketSchema;
export type TerminalTicket = z.infer<typeof TerminalTicketSchema>;

export const createTerminalTicket = defineRoute({
  id: 'createTerminalTicket',
  scope: 'operate',
  method: 'POST',
  path: '/v1/terminal-tickets',
  summary: 'One-use ticket to open the terminal socket of a scenario (valid for 30 s)',
  body: TerminalTicketRequestSchema,
  response: TerminalTicketSchema,
  errors: ['not_found', 'forbidden', 'recovering'],
});

export const openTerminalSocket = defineRoute({
  id: 'openTerminalSocket',
  scope: 'operate',
  method: 'GET',
  path: '/v1/scenarios/:id/terminal',
  kind: 'websocket',
  summary: 'WebSocket of the interactive terminal of a scenario; authenticated by a ticket',
  params: z.strictObject({ id: ScenarioIdSchema }),
  query: z.strictObject({ [CHAT_TICKET_PARAM]: ChatTicketSchema.shape.ticket }),
  response: TerminalServerMessageSchema,
  clientMessage: TerminalClientMessageSchema,
  errors: ['not_found', 'forbidden'],
});

export const TERMINAL_ROUTES = defineRoutes(createTerminalTicket, openTerminalSocket);
