// SPDX-License-Identifier: MPL-2.0
import type { Decider, JsonValue } from '@otheater/core';
import {
  bumpCounter,
  countOf,
  counterName,
  exhaustedAfter,
  pendingDemands,
  type OpenJudgment,
  type PlayContext,
  type ProducerReason,
} from '../context.js';
import type { CounterKey, CriticalException, PlayState } from '../definitions.js';
import { entryEffects, type PlayEffect } from '../effects.js';
import type { MachineEvent } from '../events.js';
import type { JudgmentPointId } from '../judgment.js';

/**
 * The vocabulary of the stage reducers (Phase 11b, P10d). A stage of the play is a table: for each
 * event the stage takes, a list of branches. The first branch whose `guard` holds wins; its
 * `actions` run in order, each one seeing the context the ones before it left; when it has a
 * `target` (or `reenter`) the play goes there and the target's entry effects (`entryEffects`)
 * follow. This is the rule of the hand-written XState machine it replaced, written down once in
 * `pipeline/reducer.ts`: the stages only say what changes.
 */

/** What a guard and an action read: the context before the branch, and the event. */
export interface Args<E extends MachineEvent = MachineEvent> {
  readonly context: PlayContext;
  readonly event: E;
}

/**
 * A decision the stage asks the runner to record in the same transaction as the transition
 * (DecisionRegistry): the waiver of the Critic, the answer of a judgment point, the choice of the
 * Producer in the menu. The id is deterministic (`<play id>:d<n>`).
 */
export interface PlayDecision {
  readonly id: string;
  /** `dispense_critic`, `classify_critique`, `menu_choice`, or the id of another judgment point. */
  readonly kind: string;
  readonly input: Record<string, JsonValue>;
  readonly answer: Record<string, JsonValue>;
  readonly decidedBy: Decider;
}

export type Action =
  | {
      /** Merges these fields into the context. */
      readonly kind: 'patch';
      readonly build: (args: Args) => Partial<PlayContext>;
    }
  | {
      /** Asks the runner to start these effects (after the state is saved). */
      readonly kind: 'emit';
      readonly build: (args: Args) => PlayEffect[];
    }
  | {
      /** A decision to record with the transition. */
      readonly kind: 'record';
      readonly build: (args: Args) => Omit<PlayDecision, 'id'>;
    };

export interface Branch<E extends MachineEvent = MachineEvent> {
  /** Selects the branch; absent: it always holds. Reads the context as it was before the event. */
  readonly guard?: (args: Args<E>) => boolean;
  /** The state the play goes to; absent: it stays where it is (and its entry does not run). */
  readonly target?: PlayState;
  /** Run the entry of the target even when it is the state the play is in. */
  readonly reenter?: boolean;
  readonly actions?: readonly Action[];
}

type EventOf<T extends MachineEvent['type']> = Extract<MachineEvent, { type: T }>;

/** The branches a stage has for each event it takes, in the order they are tried. */
export type Handlers = {
  readonly [T in MachineEvent['type']]?: Branch<EventOf<T>> | readonly Branch<EventOf<T>>[];
};

/** One stage of the play: the state it stands for and what it does with each event. */
export interface StageReducer {
  readonly state: PlayState;
  readonly handlers: Handlers;
}

export function emit(build: (args: Args) => PlayEffect[]): Action {
  return { kind: 'emit', build };
}

export function patch(build: (args: Args) => Partial<PlayContext>): Action {
  return { kind: 'patch', build };
}

export function record(build: (args: Args) => Omit<PlayDecision, 'id'>): Action {
  return { kind: 'record', build };
}

/** Bumps the sequence, then records: the id of the decision is the new sequence. */
export function recorded(build: (args: Args) => Omit<PlayDecision, 'id'>): Action[] {
  return [patch(({ context }) => ({ decisionSeq: context.decisionSeq + 1 })), record(build)];
}

/** Asks for the entry effects of a state (what a visit to it starts). */
export function enter(state: PlayState): Action {
  return emit(({ context }) => entryEffects(state, context));
}

export function abort(reason: string): Action {
  return emit(() => [{ type: 'abort_work', reason }]);
}

export function reasonOf(event: MachineEvent): string | null {
  return 'reason' in event && typeof event.reason === 'string' && event.reason !== ''
    ? event.reason
    : null;
}

export function demandOf(event: MachineEvent): string | null {
  return 'demandId' in event && typeof event.demandId === 'string' ? event.demandId : null;
}

export function isKnownPending({ context, event }: Args): boolean {
  const id = demandOf(event);
  return id !== null && pendingDemands(context).includes(id);
}

export function isKnownDemand({ context, event }: Args): boolean {
  const id = demandOf(event);
  return id !== null && context.demandIds.includes(id);
}

export function submitRetriesOf(context: PlayContext): number {
  return context.limits.submit_retries + (context.limitBonus.submit_retries ?? 0);
}

/** Counts the failure, and sends the play to the Producer: the counter ran out (5.4). */
export function toProducerLimit(
  counter: CounterKey,
  resumeTo: PlayState,
  demandOfEvent: (a: Args) => string | null = () => null,
): Action {
  return patch((args) => {
    const demandId = demandOfEvent(args);
    const reason: ProducerReason = { kind: 'limit', counter, demandId, resumeTo };
    return {
      counters: bumpCounter(args.context, counterName(counter, demandId)),
      producerReason: reason,
      deadlines: {},
      openJudgments: [],
    };
  });
}

export function toProducerException(exception: (a: Args) => CriticalException): Action {
  return patch((args) => ({
    producerReason: { kind: 'exception', exception: exception(args) },
    deadlines: {},
    openJudgments: [],
  }));
}

export function toProducerConsulted(point: JudgmentPointId): Action {
  return patch((args) => ({
    producerReason: { kind: 'consulted', point, demandId: demandOf(args.event) },
    deadlines: {},
    openJudgments: [],
  }));
}

interface LoopOptions {
  /** Selects the event; the loop only applies when it holds. */
  readonly when?: (a: Args) => boolean;
  /** Runs first, in both branches. */
  readonly before?: readonly Action[];
}

/**
 * A loop that goes back to `back` (a counted return) or, when its counter ran out, to the
 * Producer (5.4: "todo laço tem contador").
 */
export function loop(counter: CounterKey, back: PlayState, options: LoopOptions = {}): Branch[] {
  const when = options.when ?? (() => true);
  const before = options.before ?? [];
  return [
    {
      guard: (a: Args) => when(a) && exhaustedAfter(a.context, counter),
      target: 'AWAITING_PRODUCER',
      actions: [...before, toProducerLimit(counter, back)],
    },
    {
      guard: when,
      target: back,
      reenter: true,
      actions: [
        ...before,
        patch((a) => ({ counters: bumpCounter(a.context, counter), feedback: reasonOf(a.event) })),
      ],
    },
  ];
}

/**
 * A failure of the script that does not go through the Critic (a blocked Actor, a conflict in
 * the integration): back to SCRIPTING on `script_returns`, or to the Producer.
 */
export function scriptReturn(when: (a: Args) => boolean): Branch[] {
  return loop('script_returns', 'SCRIPTING', { when, before: [abort('script_failure')] });
}

/**
 * A structural failure: the plan starts over on `structural_restarts` (the other counters start
 * over too, 5.4), or the play goes to the Producer.
 */
export function structuralRestart(
  when: (a: Args) => boolean,
  before: readonly Action[],
  feedback: (a: Args) => string | null,
): Branch[] {
  return [
    {
      guard: (a: Args) => when(a) && exhaustedAfter(a.context, 'structural_restarts'),
      target: 'AWAITING_PRODUCER',
      actions: [...before, toProducerLimit('structural_restarts', 'PLANNING')],
    },
    {
      guard: when,
      target: 'PLANNING',
      reenter: true,
      actions: [
        ...before,
        abort('structural_restart'),
        patch((a) => ({
          counters: { structural_restarts: countOf(a.context, 'structural_restarts') + 1 },
          demandIds: [],
          approvedDemands: [],
          deadlines: {},
          openJudgments: [],
          criticRejected: false,
          deliverOnlyApproved: false,
          producerReason: null,
          feedback: feedback(a),
          restart: true,
        })),
      ],
    },
  ];
}

/** The session ran out of `submit_retries`: the stage failed, so the play goes to the Producer. */
export function submitFailed(state: PlayState): Branch[] {
  return [
    {
      target: 'AWAITING_PRODUCER',
      actions: [toProducerLimit('submit_retries', state, ({ event }) => demandOf(event))],
    },
  ];
}

/** Removes the open judgments of a demand (the Director answered, or the demand moved on). */
export function withoutJudgments(
  context: PlayContext,
  demandId: string,
  point?: JudgmentPointId,
): OpenJudgment[] {
  return context.openJudgments.filter(
    (j) => !(j.demandId === demandId && (point === undefined || j.point === point)),
  );
}

export function withoutDeadline(context: PlayContext, demandId: string): Record<string, number> {
  return Object.fromEntries(Object.entries(context.deadlines).filter(([id]) => id !== demandId));
}

export type Strategy = Extract<PlayEffect, { type: 'run_demands' }>['strategy'];

/**
 * A failed attempt of a demand: it counts in `attempts_per_demand` (5.4). With attempts left the
 * demand runs again; with none, the play goes to the Producer. `strategy` says how the next
 * attempt differs (a judgment point can ask for a handoff or another Executor).
 */
export function failAttempt(
  guard: (a: Args) => boolean,
  strategy: Strategy,
  before: readonly Action[] = [],
): Branch[] {
  return [
    {
      guard: (a: Args) =>
        guard(a) && exhaustedAfter(a.context, 'attempts_per_demand', demandOf(a.event) ?? ''),
      target: 'AWAITING_PRODUCER',
      actions: [
        ...before,
        toProducerLimit('attempts_per_demand', 'EXECUTING', ({ event }) => demandOf(event)),
      ],
    },
    {
      guard,
      actions: [
        ...before,
        patch((a) => {
          const id = demandOf(a.event) ?? '';
          return {
            counters: bumpCounter(a.context, counterName('attempts_per_demand', id)),
            deadlines: withoutDeadline(a.context, id),
            openJudgments: withoutJudgments(a.context, id),
            feedback: reasonOf(a.event),
          };
        }),
        emit(({ context, event }) => [
          {
            type: 'run_demands',
            demandIds: [demandOf(event) ?? ''],
            strategy,
            retry: true,
            feedback: context.feedback,
            submitRetries: submitRetriesOf(context),
          },
        ]),
      ],
    },
  ];
}
