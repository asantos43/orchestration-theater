// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  Conflict,
  NotFound,
  PermissionDenied,
  type Store,
} from '@otheater/core';
import {
  buildDaemonEvent,
  type TerminalDenialReason,
  type TerminalToolMode,
} from '@otheater/protocol';
import type { AskApproval } from '../browser/approval.js';
import { APPROVE_LABEL, DENY_LABEL, isApproval } from '../browser/approval.js';
import { maskSecrets } from '../execution/continuation-package.js';
import {
  ToolFailure,
  type ToolCall,
  type ToolHandler,
  type ToolHandlers,
} from '../mcp/handlers.js';
import { shellArgv } from '../shell/service.js';
import type { TerminalService, TerminalSettings } from './service.js';

/**
 * The terminal tools of the Actors (architecture section 10; plan of Phase 12, P13a). [proposta]
 * `terminal_list` and `terminal_read` show an Actor the terminals of its scenario (the Producer's
 * shells and the ones its own `terminal_run` opened); `terminal_run` runs one command in a new
 * session, in the worktree of the Actor and under the sandbox of the project. What
 * `actors.terminal_tools` says:
 * - `ask` (default): the three tools are listed; `terminal_run` asks the Producer first (the same
 *   Allow/Deny card of the browser tools) and a no is an answer (`ran: false`), not an error;
 * - `auto`: `terminal_run` runs at once, except under `app.terminal: host`, where every command
 *   asks (the shell is then the user's own, not the sandbox's);
 * - `read`: only `terminal_list` and `terminal_read` are listed;
 * - `off`: none is listed (see {@link hiddenTerminalTools}); a call that reaches the handler anyway
 *   (a session that started before the key changed) is refused, with the outcome `disabled`.
 *
 * What an Actor reads has the known secret formats masked (`maskSecrets`), and `redacted` says one
 * was. The events (`terminal.tool_used`, `terminal.denied`) carry sizes, never the text and never
 * the command line.
 */

export const TERMINAL_TOOL_NAMES_LISTED = [
  'terminal_list',
  'terminal_read',
  'terminal_run',
] as const;

/** The tools that are neither listed nor callable with this mode. */
export function hiddenTerminalTools(mode: TerminalToolMode): readonly string[] {
  if (mode === 'off') return TERMINAL_TOOL_NAMES_LISTED;
  if (mode === 'read') return ['terminal_run'];
  return [];
}

export interface TerminalToolsDeps {
  readonly store: Pick<Store, 'plays' | 'attempts'>;
  readonly terminals: Pick<
    TerminalService,
    'list' | 'get' | 'read' | 'open' | 'waitForExit' | 'deny'
  >;
  /** `actors.terminal_tools`, read live. */
  readonly mode: () => TerminalToolMode;
  /** `app.terminal` and `terminal.session`, read live. */
  readonly settings: () => TerminalSettings;
  /** The Producer's question. Absent: a question cannot be asked, so it is a no. */
  readonly ask?: AskApproval | undefined;
  readonly platform?: NodeJS.Platform;
}

type ToolName = (typeof TERMINAL_TOOL_NAMES_LISTED)[number];

async function recordSafely(call: ToolCall, event: ReturnType<typeof buildDaemonEvent>) {
  try {
    await call.caller.record(event);
  } catch {
    // The event is a report; a failure to append it does not undo the answer.
  }
}

/** Waits for the answer of the Producer, or for the call to be given up. */
async function answered(
  answer: Promise<unknown>,
  signal: AbortSignal | undefined,
): Promise<'answered' | 'aborted'> {
  if (signal === undefined) {
    await answer;
    return 'answered';
  }
  if (signal.aborted) return 'aborted';
  return await new Promise((resolve) => {
    const onAbort = (): void => {
      resolve('aborted');
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const done = (): void => {
      signal.removeEventListener('abort', onAbort);
      resolve('answered');
    };
    answer.then(done, done);
  });
}

/** `text` with the secrets masked, and whether any was. */
function mask(text: string): { text: string; redacted: boolean } {
  const masked = maskSecrets(text);
  return { text: masked, redacted: masked !== text };
}

type ToolOutcome = 'done' | 'denied' | 'disabled' | 'cancelled' | 'failed';

interface Context {
  readonly deps: TerminalToolsDeps;
  readonly call: ToolCall;
  readonly tool: ToolName;
  readonly scenarioId: string;
  readonly mode: TerminalToolMode;
}

async function say(
  context: Context,
  outcome: ToolOutcome,
  extra: { terminalId?: string; bytes?: number; redacted?: boolean; exitCode?: number | null } = {},
): Promise<void> {
  const { call, scenarioId } = context;
  const { playId, demandId, attemptId } = call.caller.correlation;
  await recordSafely(
    call,
    buildDaemonEvent('terminal.tool_used', {
      scenarioId,
      ...(playId === undefined ? {} : { playId }),
      ...(demandId === undefined ? {} : { demandId }),
      attemptId: attemptId ?? call.caller.attemptId,
      role: call.caller.role,
      tool: context.tool,
      mode: context.mode,
      outcome,
      ...extra,
    }),
  );
}

/** A refusal: the event of the service, the event of the tool and the failure for the Actor. */
async function refuse(
  context: Context,
  reason: TerminalDenialReason,
  outcome: 'denied' | 'disabled',
  failure: ToolFailure,
  terminalId?: string,
): Promise<ToolFailure> {
  context.deps.terminals.deny(context.scenarioId, 'actor', reason, {
    tool: context.tool,
    ...(terminalId === undefined ? {} : { terminalId }),
  });
  await say(context, outcome, terminalId === undefined ? {} : { terminalId });
  return failure;
}

/** The scenario of the call, or the failure when the session is not the Actor of a demand. */
async function contextOf(
  deps: TerminalToolsDeps,
  call: ToolCall,
  tool: ToolName,
): Promise<Context | ToolFailure> {
  const { playId } = call.caller.correlation;
  const play = playId === undefined ? undefined : await deps.store.plays.get(playId);
  if (play === undefined) {
    return new ToolFailure(
      'no_demand',
      `${tool} is for the Actor of a demand, and this session is not tied to one.`,
    );
  }
  return { deps, call, tool, scenarioId: play.scenarioId, mode: deps.mode() };
}

export function terminalListHandler(deps: TerminalToolsDeps): ToolHandler {
  return async (call) => {
    const context = await contextOf(deps, call, 'terminal_list');
    if (context instanceof ToolFailure) return context;
    if (context.mode === 'off') {
      return await refuse(
        context,
        'tools_off',
        'disabled',
        new ToolFailure(
          'terminal_tools_off',
          'The terminal tools are off (actors.terminal_tools).',
        ),
      );
    }
    const terminals = deps.terminals.list(context.scenarioId).map((info) => ({
      terminalId: info.id,
      label: info.label,
      origin: info.origin,
      state: info.state,
      exitCode: info.exitCode,
      outputBytes: info.outputBytes,
    }));
    await say(context, 'done');
    return { terminals };
  };
}

export function terminalReadHandler(deps: TerminalToolsDeps): ToolHandler {
  return async (call) => {
    const context = await contextOf(deps, call, 'terminal_read');
    if (context instanceof ToolFailure) return context;
    if (context.mode === 'off') {
      return await refuse(
        context,
        'tools_off',
        'disabled',
        new ToolFailure(
          'terminal_tools_off',
          'The terminal tools are off (actors.terminal_tools).',
        ),
      );
    }
    const { terminalId, maxBytes } = call.input as { terminalId: string; maxBytes?: number };
    const cap = deps.settings().session.output_max;
    try {
      const info = deps.terminals.get(context.scenarioId, terminalId, 'actor');
      const read = deps.terminals.read(
        context.scenarioId,
        terminalId,
        Math.min(maxBytes ?? cap, cap),
        'actor',
      );
      const { text, redacted } = mask(read.text);
      await say(context, 'done', {
        terminalId,
        bytes: Buffer.byteLength(text),
        redacted,
        exitCode: info.exitCode,
      });
      return {
        terminalId,
        state: info.state,
        exitCode: info.exitCode,
        text,
        truncated: read.truncated || read.startOffset > 0,
        redacted,
      };
    } catch (error) {
      if (error instanceof NotFound) {
        // The service already said `terminal.denied`.
        await say(context, 'denied', { terminalId });
        return new ToolFailure(
          'not_found',
          `There is no terminal "${terminalId}" in this scenario.`,
        );
      }
      throw error;
    }
  };
}

export function terminalRunHandler(deps: TerminalToolsDeps): ToolHandler {
  return async (call) => {
    const context = await contextOf(deps, call, 'terminal_run');
    if (context instanceof ToolFailure) return context;
    const { mode, scenarioId } = context;
    if (mode === 'off' || mode === 'read') {
      return await refuse(
        context,
        'tools_off',
        'disabled',
        new ToolFailure(
          'terminal_tools_off',
          mode === 'off'
            ? 'The terminal tools are off (actors.terminal_tools).'
            : 'terminal_run is off: actors.terminal_tools is read.',
        ),
      );
    }
    const { command } = call.input as { command: string };
    const { playId, demandId, attemptId } = call.caller.correlation;
    const owner = attemptId ?? call.caller.attemptId;
    const worktree =
      call.caller.worktree ?? (await deps.store.attempts.get(owner))?.worktree ?? undefined;
    if (worktree === undefined) {
      return await refuse(
        context,
        'no_worktree',
        'denied',
        new ToolFailure('no_worktree', 'This session has no worktree to run a command in.'),
      );
    }
    const { mode: place, session } = deps.settings();
    // `host` runs as the user of the daemon, so every command asks, whatever `actors.terminal_tools` says.
    if (mode === 'ask' || place === 'host') {
      const question = await deps.ask?.(scenarioId, {
        questions: [
          {
            question: `The Actor of ${demandId ?? 'a demand'} wants to run this command in a terminal (${
              place === 'host' ? 'on the host, without the sandbox' : 'in the sandbox'
            }):\n${command}`,
            options: [
              { label: APPROVE_LABEL, description: 'Run the command' },
              { label: DENY_LABEL, description: 'Do not run it' },
            ],
            multi_select: false,
            open: false,
            recommended: DENY_LABEL,
          },
        ],
      });
      let yes = false;
      if (question !== undefined) {
        const state = await answered(question.answer, call.caller.signal);
        if (state === 'aborted') {
          await say(context, 'cancelled');
          return new ToolFailure(
            'cancelled',
            'terminal_run was cancelled before the Producer answered.',
          );
        }
        yes = isApproval(await question.answer.catch(() => 'Deny'));
      }
      if (!yes) {
        deps.terminals.deny(scenarioId, 'actor', 'producer_denied', { tool: 'terminal_run' });
        await say(context, 'denied');
        return {
          ran: false,
          text: '',
          truncated: false,
          redacted: false,
          notice: 'The Producer chose not to run the command. Go on without it.',
        };
      }
    }
    let terminalId: string;
    try {
      const opened = await deps.terminals.open({
        scenarioId,
        origin: 'actor',
        label: call.caller.role,
        argv: shellArgv(command, deps.platform),
        cwd: worktree,
        role: call.caller.role,
        ...(playId === undefined ? {} : { playId }),
        attemptId: owner,
        timeoutMs: session.run_timeout,
      });
      terminalId = opened.id;
    } catch (error) {
      // The service already said `terminal.denied` for each of these.
      await say(context, 'denied');
      if (error instanceof PermissionDenied) {
        return new ToolFailure('terminal_off', error.message);
      }
      if (error instanceof AdapterUnavailable) {
        return new ToolFailure('terminal_unavailable', error.message);
      }
      if (error instanceof Conflict) {
        return new ToolFailure('too_many_terminals', error.message);
      }
      if (error instanceof NotFound) return new ToolFailure('not_found', error.message);
      throw error;
    }
    const info = await deps.terminals.waitForExit(
      scenarioId,
      terminalId,
      session.run_wait,
      call.caller.signal,
    );
    const read = deps.terminals.read(scenarioId, terminalId, session.output_max, 'actor');
    const { text, redacted } = mask(read.text);
    await say(context, 'done', {
      terminalId,
      bytes: Buffer.byteLength(text),
      redacted,
      exitCode: info.exitCode,
    });
    const running = info.state === 'running';
    return {
      ran: true,
      terminalId,
      state: info.state,
      exitCode: info.exitCode,
      text,
      truncated: read.truncated || read.startOffset > 0,
      redacted,
      notice: running
        ? 'The command is still running. Read its output later with terminal_read.'
        : info.exitCode === 0
          ? 'The command ended with exit code 0.'
          : `The command ended${
              info.exitCode === null
                ? ` (${info.signal ?? 'no exit code'})`
                : ` with exit code ${String(info.exitCode)}`
            }.`,
    };
  };
}

/** Registers the three terminal tools on `handlers`, skipping a name already taken. */
export function registerTerminalTools(
  handlers: ToolHandlers,
  deps: TerminalToolsDeps,
): ToolHandlers {
  if (!handlers.has('terminal_list')) handlers.register('terminal_list', terminalListHandler(deps));
  if (!handlers.has('terminal_read')) handlers.register('terminal_read', terminalReadHandler(deps));
  if (!handlers.has('terminal_run')) handlers.register('terminal_run', terminalRunHandler(deps));
  return handlers;
}
