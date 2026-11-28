// SPDX-License-Identifier: MPL-2.0
import type { PlayLimits } from '../config.js';
import type { PlayContext, PlayFlowRef } from './context.js';
import { PLAY_FLOW_ID, PLAY_FLOW_VERSION, isFinalState, type PlayState } from './definitions.js';
import { entryEffects, type PlayEffect } from './effects.js';
import type { MachineEvent } from './events.js';
import { STAGES, GLOBAL_HANDLERS } from './stages/index.js';
import type { Args, Branch, PlayDecision } from './stages/kit.js';

export { classifyCritique, type Classification } from './stages/deciding.js';
export type { PlayDecision } from './stages/kit.js';

/** What a play is created with. */
export interface PlayMachineInput {
  readonly playId: string;
  readonly need: string;
  readonly limits: PlayLimits;
  /** [proposta] The flow of the configuration; none runs the official `play` (P12). */
  readonly flow?: PlayFlowRef | undefined;
}

/**
 * The state of a play, as the runner saves it (Phase 11b, P10d). It keeps the shape the XState
 * machine persisted (`status`, `value`, `context`) so a play saved before P10d continues: the keys
 * XState added on top (`historyValue`, `children`) are ignored when it is read.
 */
export interface PlaySnapshot {
  readonly status: 'active' | 'done';
  readonly value: PlayState;
  readonly context: PlayContext;
}

/** What one event did: the next snapshot, the effects to start and the decisions to record. */
export interface PlayStep {
  readonly snapshot: PlaySnapshot;
  readonly from: PlayState;
  readonly effects: readonly PlayEffect[];
  readonly decisions: readonly PlayDecision[];
}

const FRESH_CONTEXT = {
  counters: {},
  limitBonus: {},
  criticWaived: false,
  criticRejected: false,
  demandIds: [],
  approvedDemands: [],
  deadlines: {},
  openJudgments: [],
  feedback: null,
  producerReason: null,
  deliverOnlyApproved: false,
  driftAccepted: false,
  deliveryChoice: null,
  restart: false,
  decisionSeq: 0,
} as const;

/** A new play, in NEED. */
export function initialPlay(input: PlayMachineInput): PlaySnapshot {
  return {
    status: 'active',
    value: 'NEED',
    context: {
      flowId: PLAY_FLOW_ID,
      flowVersion: PLAY_FLOW_VERSION,
      playId: input.playId,
      need: input.need,
      limits: input.limits,
      // only a flow of the configuration writes the key: the official play keeps today's snapshot
      ...(input.flow === undefined ? {} : { flow: input.flow }),
      ...FRESH_CONTEXT,
    },
  };
}

/** The first enabled branch of the state for the event (its own handlers, then the global ones). */
function pick(snapshot: PlaySnapshot, event: MachineEvent): Branch | undefined {
  if (snapshot.status === 'done') return undefined;
  const args: Args = { context: snapshot.context, event };
  for (const handlers of [STAGES[snapshot.value]?.handlers, GLOBAL_HANDLERS]) {
    const found = handlers?.[event.type] as Branch | readonly Branch[] | undefined;
    if (found === undefined) continue;
    const branches: readonly Branch[] = Array.isArray(found) ? found : [found as Branch];
    const enabled = branches.find((branch) => branch.guard === undefined || branch.guard(args));
    // as in XState: a state that has the event but no enabled branch lets the global ones try
    if (enabled !== undefined) return enabled;
  }
  return undefined;
}

/** Whether the play takes the event now (a final play takes none). */
export function canPlay(snapshot: PlaySnapshot, event: MachineEvent): boolean {
  return pick(snapshot, event) !== undefined;
}

/**
 * One step of the play: the first branch of the state whose guard holds (guards read the context as
 * it was before the event); its actions run in order, each one seeing what the ones before it left;
 * when the play goes to another state (or `reenter`), the entry effects of that state follow.
 * Pure: nothing is written, nothing is started. `undefined` when the play does not take the event.
 */
export function reducePlay(snapshot: PlaySnapshot, event: MachineEvent): PlayStep | undefined {
  const branch = pick(snapshot, event);
  if (branch === undefined) return undefined;
  let context = snapshot.context;
  const effects: PlayEffect[] = [];
  const decisions: PlayDecision[] = [];
  for (const action of branch.actions ?? []) {
    const args: Args = { context, event };
    if (action.kind === 'patch') {
      context = { ...context, ...action.build(args) };
    } else if (action.kind === 'emit') {
      effects.push(...action.build(args));
    } else {
      decisions.push({
        id: `${context.playId}:d${String(context.decisionSeq)}`,
        ...action.build(args),
      });
    }
  }
  const target = branch.target ?? snapshot.value;
  if (
    branch.target !== undefined &&
    (branch.target !== snapshot.value || branch.reenter === true)
  ) {
    if (!isFinalState(branch.target)) effects.push(...entryEffects(branch.target, context));
  }
  return {
    snapshot: { status: isFinalState(target) ? 'done' : 'active', value: target, context },
    from: snapshot.value,
    effects,
    decisions,
  };
}
