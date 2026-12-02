// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the `terminal.*` events of the interactive terminal (architecture section 10; plan of
 * Phase 12, P13a): the sessions the Producer opens in the web panel and the ones an Actor opens
 * with `terminal_run`. They are registered in `DAEMON_EVENT_TYPES` (events.ts) at `schemaVersion`
 * 1. Every payload is a strict object. [proposta] The names and the fields.
 *
 * No event carries what the terminal printed or what was typed into it (the output is not the
 * log's business, and it may hold what the Producer would not paste): only ids, sizes, counts and
 * the reason. The command line of a `terminal_run` is not in them either. Not to be confused with
 * `terminal.output`, which is the output of a terminal of a tool call of an Executor
 * (`terminal-events.ts`).
 */

const id = z.string().min(1).max(256);

/**
 * `app.terminal` as the terminal sessions read it. `sandbox` is the default: the shell runs inside
 * the project sandbox, and with no sandbox on the machine the session is refused (never run
 * unconfined by accident). `host` runs as the daemon's own user (the Producer chose it).
 */
export const TERMINAL_PLACES = ['sandbox', 'host'] as const;

/** Who opened a session: the Producer (the panel) or an Actor (`terminal_run`). */
export const TERMINAL_ORIGINS = ['producer', 'actor'] as const;
export type TerminalOrigin = (typeof TERMINAL_ORIGINS)[number];

/**
 * `terminal.session.adapter` [proposta]: how the shell is run. `pipe` is a child process with
 * pipes for stdin, stdout and stderr and no pseudo-terminal: lines in, lines out, no full-screen
 * programs, no echo of what is typed. A future `pty` adapter would sit behind the same port.
 */
export const TERMINAL_ADAPTERS = ['pipe'] as const;
export type TerminalAdapterId = (typeof TERMINAL_ADAPTERS)[number];

/**
 * `actors.terminal_tools` (architecture section 10): what the tools `terminal_list`,
 * `terminal_read` and `terminal_run` of the Actors do. `off`: none of them is listed; `read`: the
 * Actor lists and reads the terminals of its scenario and cannot run anything; `ask`: it can also
 * run a command, and each command asks the Producer first (default, the architecture's); `auto`:
 * it runs commands with no question, except under `app.terminal: host`, where every command asks.
 */
export const TERMINAL_TOOL_MODES = ['off', 'read', 'ask', 'auto'] as const;
export type TerminalToolMode = (typeof TERMINAL_TOOL_MODES)[number];

/**
 * `terminal.opened`: a session was opened. `pty` says whether it has a pseudo-terminal (the `pipe`
 * adapter has none). `role` and `attemptId` are set for a session of an Actor.
 */
export const TerminalOpenedPayloadSchema = z.strictObject({
  scenarioId: id,
  terminalId: id,
  origin: z.enum(TERMINAL_ORIGINS),
  role: id.optional(),
  attemptId: id.optional(),
  place: z.enum(TERMINAL_PLACES),
  adapter: z.enum(TERMINAL_ADAPTERS),
  pty: z.boolean(),
  cols: z.int().min(1),
  rows: z.int().min(1),
});

/**
 * Why a session ended. `exited`: the shell ended by itself; `closed`: the Producer closed it (or
 * the Actor's run was over); `timeout`: a `terminal_run` was cut at its limit; `daemon_stop`: the
 * daemon is stopping; `failed`: the process could not be kept (the pipes broke).
 */
export const TERMINAL_CLOSE_REASONS = [
  'exited',
  'closed',
  'timeout',
  'daemon_stop',
  'failed',
] as const;

/**
 * `terminal.closed`: a session ended. `outputBytes` is what it printed in all; `droppedBytes` is
 * the part of it that the recent buffer no longer holds.
 */
export const TerminalClosedPayloadSchema = z.strictObject({
  scenarioId: id,
  terminalId: id,
  origin: z.enum(TERMINAL_ORIGINS),
  reason: z.enum(TERMINAL_CLOSE_REASONS),
  exitCode: z.int().nullable(),
  signal: z.string().min(1).max(32).nullable(),
  durationMs: z.int().min(0),
  outputBytes: z.int().min(0),
  droppedBytes: z.int().min(0),
});

/**
 * Why a session, an input or a tool call was refused. `app_terminal_off`: `app.terminal` is
 * `off`; `no_launcher`: the platform has no process launcher; `no_sandbox`: `app.terminal` is
 * `sandbox` and the machine has no sandbox (the terminal does not fall back to running unconfined);
 * `too_many`: `terminal.session.max_sessions` are open in the scenario; `tools_off`:
 * `actors.terminal_tools` does not allow the tool; `producer_denied`: the Producer said no to the
 * command (`ask`, or `host`); `no_demand`: the call is not from the Actor of a demand;
 * `no_worktree`: there is no worktree to run in; `not_found`: no such terminal in the scenario;
 * `exited`: the session already ended; `bad_input`: the frame did not fit the contract.
 */
export const TERMINAL_DENIAL_REASONS = [
  'app_terminal_off',
  'no_launcher',
  'no_sandbox',
  'too_many',
  'tools_off',
  'producer_denied',
  'no_demand',
  'no_worktree',
  'not_found',
  'exited',
  'bad_input',
] as const;
export type TerminalDenialReason = (typeof TERMINAL_DENIAL_REASONS)[number];

/** `terminal.denied`: a session, an input or a tool call was refused. */
export const TerminalDeniedPayloadSchema = z.strictObject({
  scenarioId: id,
  origin: z.enum(TERMINAL_ORIGINS),
  reason: z.enum(TERMINAL_DENIAL_REASONS),
  terminalId: id.optional(),
  /** The tool, when the refusal is of one (`terminal_list`, `terminal_read`, `terminal_run`). */
  tool: id.optional(),
});

/** What came of a call of a terminal tool. `done`: it answered; `failed`: the tool failed after it began. */
export const TERMINAL_TOOL_OUTCOMES = [
  'done',
  'denied',
  'disabled',
  'cancelled',
  'failed',
] as const;
export const TERMINAL_TOOL_NAMES = ['terminal_list', 'terminal_read', 'terminal_run'] as const;

/**
 * `terminal.tool_used`: an Actor called a terminal tool. `bytes` is the size of what came back
 * (after the secrets were masked); `redacted` says a secret was masked in it. Never the text.
 */
export const TerminalToolUsedPayloadSchema = z.strictObject({
  scenarioId: id,
  playId: id.optional(),
  demandId: id.optional(),
  attemptId: id.optional(),
  role: id,
  tool: z.enum(TERMINAL_TOOL_NAMES),
  mode: z.enum(TERMINAL_TOOL_MODES),
  outcome: z.enum(TERMINAL_TOOL_OUTCOMES),
  terminalId: id.optional(),
  bytes: z.int().min(0).optional(),
  redacted: z.boolean().optional(),
  exitCode: z.int().nullable().optional(),
});

/**
 * What a session lost. `resize_ignored`: a resize reached an adapter with no pseudo-terminal
 * (`pipe`), so nothing changed; `buffer_cut`: the recent buffer filled and its oldest part was
 * dropped (said once per session); `slow_client`: a socket fell behind and was closed.
 */
export const TERMINAL_DEGRADED_REASONS = ['resize_ignored', 'buffer_cut', 'slow_client'] as const;

/** `terminal.degraded`: a session works with less than was asked for. */
export const TerminalDegradedPayloadSchema = z.strictObject({
  scenarioId: id,
  terminalId: id.optional(),
  reason: z.enum(TERMINAL_DEGRADED_REASONS),
});

/**
 * Why a terminal WebSocket ended (the words of `api.chat_closed`, plus `slow_client`). The
 * sessions it was attached to go on running: the shell does not end with the socket.
 */
export const TERMINAL_SOCKET_CLOSE_REASONS = [
  'daemon_stop',
  'token_rotated',
  'session_ended',
  'no_pong',
  'client_closed',
  'protocol_error',
  'slow_client',
] as const;

/** `terminal.socket_closed`: a terminal WebSocket ended. `code` is the close code, or `null`. */
export const TerminalSocketClosedPayloadSchema = z.strictObject({
  scenarioId: id,
  reason: z.enum(TERMINAL_SOCKET_CLOSE_REASONS),
  code: z.int().min(1000).max(4999).nullable(),
});
