// SPDX-License-Identifier: MPL-2.0
import { buildDaemonEvent } from '@otheater/protocol';
import type { NormalizedUpdate, StopReason, Store } from '@otheater/core';
import type { ChatTrajectoryMode } from '../config.js';
import type { Logger } from '../logger.js';
import type { ToolDiffSettings } from '../execution/settings.js';
import { toolDiffForLog } from '../execution/tool-diff.js';

/**
 * The trajectory of the chat (issue #568, N419): what the Director does in a turn goes to the log as
 * the `session.update` and `session.prompt_finished` events an attempt writes, with the scenario as
 * the subject (`playId` of the envelope) and `director/<scenario>` as the attempt. So the builder of
 * the trajectories and the live stream need nothing new. The sessions of the other roles the
 * Director calls (a consult, a workflow agent) already run with the scenario as their play, so they
 * land in the same trajectory.
 *
 * [proposta] What each mode keeps: `full` the text, the thoughts, the tool calls and the plan (the
 * kinds the trajectory shows); `tools` only the tool calls; `off` nothing. The usage, the commands,
 * the config options, the limits and the terminal output are never written here: the trajectory
 * does not show them, and the chat already has its own events for what matters of them.
 */

const FULL_KINDS: ReadonlySet<NormalizedUpdate['kind']> = new Set([
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan',
]);

/** What a writer without settings does with the diffs: the defaults of `events.tool_diff*`. */
const DEFAULT_TOOL_DIFF: ToolDiffSettings = { mode: 'truncated', maxLines: 200 };

const TOOL_KINDS: ReadonlySet<NormalizedUpdate['kind']> = new Set([
  'tool_call',
  'tool_call_update',
]);

/** Whether the mode writes this update to the trajectory of the chat. */
export function chatTrajectoryKeeps(mode: ChatTrajectoryMode, update: NormalizedUpdate): boolean {
  if (mode === 'full') return FULL_KINDS.has(update.kind);
  if (mode === 'tools') return TOOL_KINDS.has(update.kind);
  return false;
}

export interface ChatTrajectoryTurnDeps {
  readonly store: Pick<Store, 'events'>;
  readonly logger: Logger;
  readonly mode: ChatTrajectoryMode;
  readonly scenarioId: string;
  readonly attemptId: string;
  readonly sessionId: string;
  /** `events.tool_diff*` (#570 part 4, N423): the diffs of the tools as the attempts write them. */
  readonly toolDiff?: ToolDiffSettings | undefined;
}

/**
 * The writer of one turn. The updates come by a callback that cannot wait, so the writes go in a
 * chain, in order; {@link ChatTrajectoryTurn.finished} waits for them before it writes the end of
 * the turn. A write that fails is a warning in the log and nothing else: the chat goes on.
 */
export class ChatTrajectoryTurn {
  readonly #deps: ChatTrajectoryTurnDeps;
  #chain: Promise<void> = Promise.resolve();

  constructor(deps: ChatTrajectoryTurnDeps) {
    this.#deps = deps;
  }

  update(update: NormalizedUpdate): void {
    if (!chatTrajectoryKeeps(this.#deps.mode, update)) return;
    const { sessionId, scenarioId, attemptId } = this.#deps;
    this.#write('session.update', () =>
      buildDaemonEvent('session.update', {
        sessionId,
        update: toolDiffForLog(update, this.#deps.toolDiff ?? DEFAULT_TOOL_DIFF),
        playId: scenarioId,
        attemptId,
      }),
    );
  }

  /** The end of the turn; it resolves once every write of the turn is done. */
  async finished(stopReason: StopReason, durationMs: number | undefined): Promise<void> {
    if (this.#deps.mode !== 'off') {
      const { sessionId, scenarioId, attemptId } = this.#deps;
      this.#write('session.prompt_finished', () =>
        buildDaemonEvent('session.prompt_finished', {
          sessionId,
          stopReason,
          ...(durationMs === undefined ? {} : { durationMs: Math.max(0, Math.round(durationMs)) }),
          playId: scenarioId,
          attemptId,
        }),
      );
    }
    await this.#chain;
  }

  /**
   * Builds the event (which checks the payload, so it can throw: never into the callback of the
   * client) and appends it after the writes before it.
   */
  #write(type: string, build: () => ReturnType<typeof buildDaemonEvent>): void {
    const { store, logger, scenarioId, attemptId } = this.#deps;
    this.#chain = this.#chain.then(async () => {
      try {
        await store.events.append({ ...build(), scenarioId, playId: scenarioId, attemptId });
      } catch (error) {
        logger.warn(
          { err: error, scenarioId, type },
          'the trajectory of the chat could not be recorded',
        );
      }
    });
  }
}
