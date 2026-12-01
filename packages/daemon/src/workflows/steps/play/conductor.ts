// SPDX-License-Identifier: MPL-2.0
import { NotFound, type Clock, type JsonObject, type PlayRecord, type Store } from '@otheater/core';
import { isFinalPlayState, PlayTransitionedPayloadSchema } from '@otheater/protocol';
import type { PlayContext } from '../../../pipeline/context.js';
import type { PlayState } from '../../../pipeline/definitions.js';
import { restorePlay } from '../../../pipeline/runner.js';
import { situationText, writeSituation, type SituationErrorLog } from '../../../situations.js';
import type { WorkflowPlayEngine } from '../../config.js';
import type { WorkflowLibrary } from '../../library.js';
import type { WorkflowRuntime } from '../../runtime.js';
import { sleepOrAbort } from '../support.js';
import type { StepResult } from '../types.js';
import type { PlayStageHost } from './runners.js';

/**
 * The real `PlayStageHost` (Phase 12, P20, N338). [proposta] The whole design of the conductor.
 *
 * The `PlayRunner` stays the only writer of the real play and the one that runs its effects. With
 * `workflows.play.engine: workflow_runtime` each new play also gets a RUN OF THE GENERIC ENGINE (the
 * "conductor", workflow `play-conductor`, the definition of the active `play`) that goes through
 * the same nodes. A step of the conductor does not run the stage again (the effects in the call
 * are the ones the runner already ran): the host waits for the REAL play to leave the state of the
 * node and answers with the typed output that the edges of the definition read, derived from the
 * `play.transitioned` event (`outputOfTransition`). So the generic engine decides the next node by
 * its own edges and limits, and the host checks, at the next node, that the real play went there
 * too. When it did not, the conductor stops with `workflow.play.conductor_lost` (`diverged`); the
 * play is never touched.
 *
 * What this gives: the run of the `play` is a run of the engine, so it survives a restart and
 * migrates between versions of the `play` at a safe point for real (N295). What it does not: the
 * engine does not drive the stages; the machine of `pipeline/` still decides every transition.
 *
 * [proposta] Limits of the first version:
 * - a transition that leaves the state where it was (`from === to`: progress inside EXECUTING, a
 *   retry of SCRIPTING) is not a visit of the node, so a limit of an edge that loops on one node
 *   (`script_validations`) counts fewer visits than the real play's counter;
 * - the limits of the edges are the ones of the definition, not the ones of the `limits` of the
 *   configuration the play was born with; a play on other limits may diverge when it reaches one;
 * - after a restart the host reads the log from its start to rebuild the transitions of the play
 *   (the log has no index by play).
 */

/** The id of the workflow of the conductors: the `play` under another id, so it is never a play. */
export const PLAY_CONDUCTOR_WORKFLOW_ID = 'play-conductor';
/** The id of the `play` in the library. */
export const PLAY_WORKFLOW_ID = 'play';

const RUN_PREFIX = 'conductor-';
const READ_BATCH = 200;

/** The id of the run of the engine that follows a play. */
export function conductorRunIdOf(playId: string): string {
  return `${RUN_PREFIX}${playId}`;
}

/** The play a conductor follows; `undefined` when the run is not a conductor. */
export function playIdOfConductor(runId: string): string | undefined {
  return runId.startsWith(RUN_PREFIX) && runId.length > RUN_PREFIX.length
    ? runId.slice(RUN_PREFIX.length)
    : undefined;
}

/**
 * The definition a conductor runs: the `play` of the library under the id `play-conductor`. Nothing
 * else changes, so its `version`, its edges and its `migrate_from` are the play's. `undefined` when
 * `play` is not a definition.
 */
export function conductorDefinition(play: unknown): unknown {
  if (play === null || typeof play !== 'object' || Array.isArray(play)) return undefined;
  return { ...(play as Record<string, unknown>), id: PLAY_CONDUCTOR_WORKFLOW_ID };
}

/**
 * The typed output the edges of `play.yaml` read at the node of `from`, for a real transition to
 * `to`; `'cancelled'` when the real play was cancelled. A transition the definition has no edge for
 * is still given the nearest output: the next node then differs from the real one, and the host
 * says so (`diverged`).
 */
export function outputOfTransition(from: PlayState, to: PlayState): JsonObject | 'cancelled' {
  if (to === 'CANCELLED') return 'cancelled';
  switch (from) {
    case 'PLANNING':
      return { has_open_questions: to === 'CLARIFYING', submit_failed: to === 'AWAITING_PRODUCER' };
    case 'REVIEWING_PLAN':
      return { approved: to === 'SCRIPTING', kept_all: false };
    case 'REVIEWING_SCRIPT':
      return {
        approved: to === 'INTEGRATING' || to === 'EXECUTING',
        kept_all: to === 'INTEGRATING',
      };
    case 'SCRIPTING':
      return { valid: to === 'REVIEWING_SCRIPT' };
    case 'EXECUTING':
      return {
        outcome:
          to === 'INTEGRATING'
            ? 'completed'
            : to === 'PLANNING'
              ? 'restart_plan'
              : 'restart_script',
      };
    case 'INTEGRATING':
      return { ok: to === 'CRITIQUING' || to === 'DELIVERING' };
    case 'CRITIQUING':
      return { approved: to === 'DELIVERING', restart_plan: to === 'PLANNING' };
    case 'DECIDING':
      return {
        decision:
          to === 'PLANNING'
            ? 'plan'
            : to === 'SCRIPTING'
              ? 'script'
              : to === 'EXECUTING'
                ? 'execution'
                : 'producer',
      };
    case 'DELIVERING':
      return {
        outcome: to === 'DONE' ? 'delivered' : to === 'SCRIPTING' ? 'base_moved' : 'ask_producer',
      };
    case 'AWAITING_PRODUCER':
      return {
        choice:
          to === 'PLANNING'
            ? 'plan'
            : to === 'SCRIPTING'
              ? 'script'
              : to === 'EXECUTING'
                ? 'execution'
                : to === 'DELIVERING'
                  ? 'deliver'
                  : 'cancel',
      };
    default:
      // CLARIFYING has no typed output; NEED and the final states have no node.
      return {};
  }
}

/**
 * The inputs of a conductor from the optional steps the real play leaves out (`flows.<id>`, N243).
 * Only what the definition declares is given: the `play` of the YAML has `skip` (a list), the one of
 * `@otheater/workflows` has `skip_plan_review` and `skip_critique` (booleans).
 */
export function conductorInputs(definition: unknown, skip: readonly string[]): JsonObject {
  const declared =
    definition !== null && typeof definition === 'object' && 'inputs' in definition
      ? ((definition as { inputs?: unknown }).inputs ?? {})
      : {};
  const names = typeof declared === 'object' && declared !== null ? Object.keys(declared) : [];
  const inputs: JsonObject = {};
  if (names.includes('skip')) inputs['skip'] = [...skip];
  if (names.includes('skip_plan_review')) inputs['skip_plan_review'] = skip.includes('plan_review');
  if (names.includes('skip_critique')) inputs['skip_critique'] = skip.includes('critique');
  return inputs;
}

interface Transition {
  readonly from: PlayState;
  readonly to: PlayState;
}

/** What the host knows of the real play: its transitions, in order, and where it read the log up to. */
interface Tail {
  cursor: number;
  readonly chain: Transition[];
  /** The index of the next transition the conductor takes; `null` until it took one (a restart). */
  consumed: number | null;
}

export interface ConductorLogger extends SituationErrorLog {
  warn(fields: Record<string, unknown>, message: string): void;
}

export interface ConductorHostOptions {
  readonly store: Pick<Store, 'plays' | 'events'>;
  readonly clock: Clock;
  /** How often the log is read while the host waits for the real play (`workflows.runtime.wait_event.poll`). */
  readonly pollMs: () => number;
  readonly logger: ConductorLogger;
}

/** The host of the conductors: see the header of this file. */
export class ConductorHost implements PlayStageHost {
  readonly #options: ConductorHostOptions;
  readonly #tails = new Map<string, Tail>();

  constructor(options: ConductorHostOptions) {
    this.#options = options;
  }

  /**
   * Tells the host where in the log to start reading the transitions of a play that was just born
   * (the id of its `play.created` event), so it does not read the log from its start.
   */
  expect(playId: string, createdEventId: number): void {
    this.#tails.set(playId, { cursor: createdEventId, chain: [], consumed: null });
  }

  async contextOf(runId: string): Promise<PlayContext> {
    const playId = playIdOfConductor(runId);
    const record = playId === undefined ? undefined : await this.#options.store.plays.get(playId);
    if (record === undefined) throw new NotFound(`There is no play for the conductor ${runId}`);
    return restorePlay(record).context;
  }

  async runStage(call: Parameters<PlayStageHost['runStage']>[0]): Promise<StepResult> {
    const playId = playIdOfConductor(call.runId);
    if (playId === undefined) {
      return {
        kind: 'failed',
        reason: 'not_a_conductor',
        detail: `the run ${call.runId} does not follow a play`,
      };
    }
    let tail = this.#tails.get(playId);
    if (tail === undefined) {
      tail = { cursor: 0, chain: [], consumed: null };
      this.#tails.set(playId, tail);
    }
    for (;;) {
      await this.#advance(tail, playId);
      const index = visitIndex(tail.chain, call.state, call.ordinal - 1);
      if (index >= 0) return this.#settle(call, playId, tail, index);
      const actual = tail.chain.at(-1)?.to ?? 'NEED';
      if (isFinalPlayState(actual)) {
        this.#tails.delete(playId);
        return { kind: 'cancelled', reason: 'play_ended' };
      }
      // Waiting is right while the real play is in the state of the node (or has not started yet).
      if (actual !== call.state && !(actual === 'NEED' && call.state === 'PLANNING')) {
        return this.#diverged(call, playId, actual, `the play is in ${actual}`);
      }
      if (!(await sleepOrAbort(this.#options.clock, this.#options.pollMs(), call.signal))) {
        return { kind: 'cancelled', reason: 'aborted' };
      }
    }
  }

  async #advance(tail: Tail, playId: string): Promise<void> {
    for (;;) {
      const batch = await this.#options.store.events.readFrom(tail.cursor, READ_BATCH);
      for (const event of batch) {
        tail.cursor = event.id;
        if (event.type !== 'play.transitioned' || event.playId !== playId) continue;
        const payload = PlayTransitionedPayloadSchema.safeParse(event.payload);
        if (payload.success && payload.data.from !== payload.data.to) {
          tail.chain.push({ from: payload.data.from, to: payload.data.to });
        }
      }
      if (batch.length < READ_BATCH) return;
    }
  }

  async #settle(
    call: Parameters<PlayStageHost['runStage']>[0],
    playId: string,
    tail: Tail,
    index: number,
  ): Promise<StepResult> {
    const taken = tail.chain[index];
    if (taken === undefined) return { kind: 'failed', reason: 'play_conductor_lost' };
    // The next transition in order is the only one this visit may take (a visit that runs again
    // after a restart of the step may take the one before). A restart of the daemon knows nothing.
    if (tail.consumed !== null && index !== tail.consumed && index !== tail.consumed - 1) {
      const actual = tail.chain.at(-1)?.to ?? 'NEED';
      return this.#diverged(call, playId, actual, 'the conductor skipped a transition of the play');
    }
    tail.consumed = Math.max(tail.consumed ?? 0, index + 1);
    if (isFinalPlayState(taken.to)) this.#tails.delete(playId);
    const output = outputOfTransition(taken.from, taken.to);
    return output === 'cancelled'
      ? { kind: 'cancelled', reason: 'play_cancelled' }
      : { kind: 'done', output };
  }

  async #diverged(
    call: Parameters<PlayStageHost['runStage']>[0],
    playId: string,
    actual: string,
    detail: string,
  ): Promise<StepResult> {
    this.#tails.delete(playId);
    const message = `the conductor is at ${call.node} (${call.state}) and ${detail}`;
    this.#options.logger.warn(
      { playId, conductor: call.runId, node: call.node, actual },
      'the conductor of a play diverged from it',
    );
    // The same situation is also an event, for hooks and plugins; the play is not touched.
    await writeSituation(
      this.#options.store.events,
      this.#options.logger,
      'workflow.play.conductor_lost',
      {
        conductor: call.runId,
        reason: 'diverged',
        node: call.node,
        expected: call.state,
        actual,
        detail: situationText(message, 500) ?? message,
      },
      { scenarioId: call.scenarioId, playId },
    );
    return { kind: 'failed', reason: 'play_conductor_diverged', detail: message };
  }
}

/** The index in `chain` of the transition that ends the `visit`th (from 0) stay in `state`; -1 when none does yet. */
function visitIndex(chain: readonly Transition[], state: PlayState, visit: number): number {
  let seen = 0;
  for (const [index, transition] of chain.entries()) {
    if (transition.from !== state) continue;
    if (seen === visit) return index;
    seen += 1;
  }
  return -1;
}

export function createConductorHost(options: ConductorHostOptions): ConductorHost {
  return new ConductorHost(options);
}

export interface PlayConductorsOptions {
  readonly host: Pick<ConductorHost, 'expect'>;
  readonly runtime: Pick<WorkflowRuntime, 'start'>;
  readonly library: Pick<WorkflowLibrary, 'resolve'>;
  readonly store: Pick<Store, 'events'>;
  /** `workflows.play.engine`, read at every new play: `play_runner` follows nothing. */
  readonly engine: () => WorkflowPlayEngine;
  readonly logger: ConductorLogger;
}

/**
 * Starts the conductor of each new play (see the header). The daemon hands it every play the
 * `PlayRunner` creates (`PlayRunner.onCreated`). With `workflows.play.engine: play_runner` (the
 * default) it does nothing. A conductor that cannot start never touches the play: it is the event
 * `workflow.play.conductor_lost` (`not_started`) and a line in the log.
 */
export class PlayConductors {
  readonly #options: PlayConductorsOptions;
  readonly #starting = new Set<Promise<void>>();

  constructor(options: PlayConductorsOptions) {
    this.#options = options;
  }

  /** Follows a play that was just created. Never rejects. */
  follow(play: PlayRecord, createdEventId: number): void {
    if (this.#options.engine() !== 'workflow_runtime') return;
    const started = this.#start(play, createdEventId).finally(() => {
      this.#starting.delete(started);
    });
    this.#starting.add(started);
  }

  /** Resolves when the conductors that were being started are started (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.#starting.size > 0) await Promise.allSettled([...this.#starting]);
  }

  async #start(play: PlayRecord, createdEventId: number): Promise<void> {
    const conductor = conductorRunIdOf(play.id);
    try {
      const found = await this.#options.library.resolve(PLAY_WORKFLOW_ID, '*');
      const definition = conductorDefinition(found?.definition);
      if (definition === undefined) {
        await this.#lost(play, conductor, 'the library has no active play');
        return;
      }
      const skip = restorePlay(play).context.flow?.skip ?? [];
      this.#options.host.expect(play.id, createdEventId);
      const result = await this.#options.runtime.start({
        runId: conductor,
        scenarioId: play.scenarioId,
        definition,
        inputs: conductorInputs(definition, skip),
        need: play.need,
      });
      if (!result.ok) await this.#lost(play, conductor, `${result.refusal}: ${result.detail}`);
    } catch (error) {
      await this.#lost(play, conductor, situationText(error, 500) ?? 'unknown error');
    }
  }

  async #lost(play: PlayRecord, conductor: string, detail: string): Promise<void> {
    this.#options.logger.warn(
      { playId: play.id, conductor, detail },
      'the conductor of a play did not start',
    );
    await writeSituation(
      this.#options.store.events,
      this.#options.logger,
      'workflow.play.conductor_lost',
      { conductor, reason: 'not_started', detail: situationText(detail, 500) ?? detail },
      { scenarioId: play.scenarioId, playId: play.id },
    );
  }
}
