// SPDX-License-Identifier: MPL-2.0
import type { Store } from '@otheater/core';
import { buildDaemonEvent, type ShowFileMode } from '@otheater/protocol';
import type { AskApproval } from '../browser/approval.js';
import { APPROVE_LABEL, DENY_LABEL, isApproval } from '../browser/approval.js';
import {
  ToolFailure,
  type ToolCall,
  type ToolHandler,
  type ToolHandlers,
} from '../mcp/handlers.js';
import type { WorktreeFiles } from './service.js';
import { WorktreePathRefusal } from './paths.js';

/**
 * The `show_file` tool of the Actors (N376; plan of Phase 12, P12b). [proposta] It offers a file of
 * the worktree to the Producer's interface and changes nothing. What `actors.show_file` says:
 * - `auto` (default): the event `files.shown` goes out at once; the web panel opens the file on it
 *   and the terminal turns it into a notice (and may open the file with the system opener);
 * - `ask`: the Producer is asked first (the same Allow/Deny card of the browser tools); a no is an
 *   answer (`shown: false`), not an error;
 * - `off`: the tool is not listed (see {@link hiddenShowFileTools}); a call that reaches the handler
 *   anyway (a session that started before the key changed) is refused, with the outcome `disabled`.
 *
 * The event carries the path inside the worktree and the line, never the content of the file.
 */

export const SHOW_FILE_TOOL_NAMES = ['show_file'] as const;

/** The tools that are neither listed nor callable with this mode. */
export function hiddenShowFileTools(mode: ShowFileMode): readonly string[] {
  return mode === 'off' ? SHOW_FILE_TOOL_NAMES : [];
}

export interface ShowFileDeps {
  readonly store: Pick<Store, 'plays' | 'attempts'>;
  readonly files: Pick<WorktreeFiles, 'confineFor'>;
  /** `actors.show_file`, read live. */
  readonly mode: () => ShowFileMode;
  /** The Producer's question (`ask` mode). Absent: a question cannot be asked, so it is a no. */
  readonly ask?: AskApproval | undefined;
}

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
    answer.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve('answered');
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve('answered');
      },
    );
  });
}

export function showFileHandler(deps: ShowFileDeps): ToolHandler {
  return async (call) => {
    const { playId, demandId, attemptId } = call.caller.correlation;
    const { path, line } = call.input as { path: string; line?: number };
    const play = playId === undefined ? undefined : await deps.store.plays.get(playId);
    if (play === undefined) {
      return new ToolFailure(
        'no_demand',
        'show_file is for the Actor of a demand, and this session is not tied to one.',
      );
    }
    const mode = deps.mode();
    const say = async (outcome: 'shown' | 'denied' | 'disabled', shownPath: string) => {
      await recordSafely(
        call,
        buildDaemonEvent('files.shown', {
          scenarioId: play.scenarioId,
          ...(playId === undefined ? {} : { playId }),
          ...(demandId === undefined ? {} : { demandId }),
          attemptId: attemptId ?? call.caller.attemptId,
          role: call.caller.role,
          path: shownPath.slice(0, 1024),
          ...(line === undefined ? {} : { line }),
          mode,
          outcome,
        }),
      );
    };
    if (mode === 'off') {
      await say('disabled', path);
      return new ToolFailure('show_file_off', 'show_file is off (actors.show_file).');
    }
    const owner = attemptId ?? call.caller.attemptId;
    const worktree =
      call.caller.worktree ?? (await deps.store.attempts.get(owner))?.worktree ?? undefined;
    if (worktree === undefined) {
      return new ToolFailure('no_worktree', 'This session has no worktree to show a file from.');
    }
    let relative: string;
    try {
      relative = (await deps.files.confineFor(worktree, path)).relative;
    } catch (error) {
      if (error instanceof WorktreePathRefusal) {
        const code =
          error.reason === 'outside_worktree'
            ? 'path_escapes'
            : error.reason === 'hidden'
              ? 'hidden'
              : 'not_found';
        return new ToolFailure(code, `show_file: ${error.message}.`, { path });
      }
      throw error;
    }
    if (mode === 'ask') {
      const question = await deps.ask?.(play.scenarioId, {
        questions: [
          {
            question: `The Actor of ${demandId ?? 'a demand'} wants to show you the file ${relative}${
              line === undefined ? '' : ` (line ${String(line)})`
            }. Open it?`,
            options: [
              { label: APPROVE_LABEL, description: 'Open the file in the Arquivos panel' },
              { label: DENY_LABEL, description: 'Do not open it' },
            ],
            multi_select: false,
            open: false,
            recommended: APPROVE_LABEL,
          },
        ],
      });
      let yes = false;
      if (question !== undefined) {
        const state = await answered(question.answer, call.caller.signal);
        if (state === 'aborted') {
          return new ToolFailure(
            'cancelled',
            'show_file was cancelled before the Producer answered.',
          );
        }
        yes = isApproval(await question.answer.catch(() => 'Deny'));
      }
      if (!yes) {
        await say('denied', relative);
        return {
          shown: false,
          path: relative,
          notice: 'The Producer chose not to open the file. Go on without it.',
        };
      }
    }
    await say('shown', relative);
    return {
      shown: true,
      path: relative,
      notice: 'The file was offered to the Producer. It does not need a reply.',
    };
  };
}

/** Registers `show_file` on `handlers`, skipping a name already taken. */
export function registerShowFileTool(handlers: ToolHandlers, deps: ShowFileDeps): ToolHandlers {
  if (!handlers.has('show_file')) handlers.register('show_file', showFileHandler(deps));
  return handlers;
}
