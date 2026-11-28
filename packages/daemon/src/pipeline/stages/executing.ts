// SPDX-License-Identifier: MPL-2.0
import {
  pendingDemands,
  withoutAttempts,
  type OpenJudgment,
  type PlayContext,
} from '../context.js';
import { parseAnswer, type JudgmentPointId } from '../judgment.js';
import {
  abort,
  demandOf,
  emit,
  failAttempt,
  isKnownDemand,
  isKnownPending,
  patch,
  reasonOf,
  recorded,
  scriptReturn,
  submitFailed,
  submitRetriesOf,
  toProducerConsulted,
  withoutDeadline,
  withoutJudgments,
  type Action,
  type Args,
  type Branch,
  type StageReducer,
} from './kit.js';

/** An event that opens a judgment point in EXECUTING: the Director is asked, the demand waits. */
function openJudgment(point: JudgmentPointId): Branch {
  return {
    guard: (a: Args) => {
      const id = demandOf(a.event);
      return (
        id !== null &&
        a.context.demandIds.includes(id) &&
        !a.context.openJudgments.some((j) => j.point === point && j.demandId === id)
      );
    },
    actions: [
      patch((a) => {
        const id = demandOf(a.event) ?? '';
        const redone = a.event.type === 'DEPENDENCY_REDONE' ? a.event : undefined;
        const judgment: OpenJudgment = {
          point,
          demandId: id,
          dependentIds: redone?.dependentIds ?? [],
          ...(redone?.verified === true ? { verified: true } : {}),
        };
        return {
          deadlines: withoutDeadline(a.context, id),
          openJudgments: [...a.context.openJudgments, judgment],
        };
      }),
      emit(({ event }) => [
        {
          type: 'judge',
          point,
          demandId: demandOf(event),
          dependentIds: event.type === 'DEPENDENCY_REDONE' ? event.dependentIds : [],
        },
      ]),
    ],
  };
}

/**
 * [proposta] N176: a person cancelled the attempt. Opens judgment point 2 like a timeout does, and
 * hands the Director the reason (what the next attempt, if any, is told).
 */
function cancelledAttempt(): Branch {
  const base = openJudgment('actor_timeout');
  return {
    ...(base.guard === undefined ? {} : { guard: base.guard }),
    actions: [
      patch(({ event }) => ({ feedback: reasonOf(event) ?? 'The attempt was cancelled.' })),
      ...(base.actions ?? []),
    ],
  };
}

/** The answer of the Director matches a judgment that is open, and its `action` is the one given. */
function answeredWith(point: JudgmentPointId, action: string) {
  return ({ context, event }: Args): boolean => {
    if (event.type !== 'JUDGED' || event.point !== point) return false;
    const id = event.demandId;
    if (
      id === undefined ||
      !context.openJudgments.some((j) => j.point === point && j.demandId === id)
    ) {
      return false;
    }
    const answer = parseAnswer(point, event.answer) as { action: string } | undefined;
    return answer?.action === action;
  };
}

/** Closes the open judgment and records the decision (decided by the Director). */
function settle(point: JudgmentPointId): Action[] {
  return [
    patch(({ context, event }) => ({
      openJudgments: withoutJudgments(context, demandOf(event) ?? '', point),
    })),
    ...recorded(({ event }) => ({
      kind: point,
      input: { demandId: demandOf(event) ?? '' },
      answer: event.type === 'JUDGED' ? event.answer : {},
      decidedBy: 'director',
    })),
  ];
}

function dependentsOf(context: PlayContext, demandId: string): readonly string[] {
  return (
    context.openJudgments.find((j) => j.point === 'dependency_redone' && j.demandId === demandId)
      ?.dependentIds ?? []
  );
}

/** The judgment points of EXECUTING (2, 6, 7 and 8) and what each answer does. */
function executingJudgments(): Branch[] {
  return [
    // 2. the Actor ran out of time: the partial work goes through `verify` like any demand
    {
      guard: answeredWith('actor_timeout', 'accept_partial'),
      actions: [
        ...settle('actor_timeout'),
        emit(({ event }) => [
          { type: 'verify_demand', demandId: demandOf(event) ?? '', partial: true },
        ]),
      ],
    },
    // [proposta] handing the demand to another Actor is a new attempt: it counts
    ...failAttempt(answeredWith('actor_timeout', 'reassign'), 'handoff', settle('actor_timeout')),
    // 6. refusal or permission error
    ...failAttempt(
      answeredWith('refusal_or_permission', 'reformulate'),
      'reformulate',
      settle('refusal_or_permission'),
    ),
    ...failAttempt(
      answeredWith('refusal_or_permission', 'switch_executor'),
      'switch_executor',
      settle('refusal_or_permission'),
    ),
    {
      guard: answeredWith('refusal_or_permission', 'ask_producer'),
      target: 'AWAITING_PRODUCER',
      actions: [
        ...settle('refusal_or_permission'),
        // [proposta] The Director asked: this is a consultation, not one of the 4 critical
        // exceptions (the list is closed), so the menu has no "raise the limit".
        toProducerConsulted('refusal_or_permission'),
        abort('consulted'),
      ],
    },
    // 7. resumes of an attempt above the limit
    ...failAttempt(
      answeredWith('resumes_exceeded', 'handoff'),
      'handoff',
      settle('resumes_exceeded'),
    ),
    ...failAttempt(
      answeredWith('resumes_exceeded', 'fail_attempt'),
      'same',
      settle('resumes_exceeded'),
    ),
    {
      guard: answeredWith('resumes_exceeded', 'ask_producer'),
      target: 'AWAITING_PRODUCER',
      actions: [
        ...settle('resumes_exceeded'),
        toProducerConsulted('resumes_exceeded'),
        abort('consulted'),
      ],
    },
    // 8. a dependency was redone
    {
      guard: answeredWith('dependency_redone', 'rebase'),
      actions: [
        emit(({ context, event }) => {
          const id = demandOf(event) ?? '';
          return [
            { type: 'rebase_dependents', demandId: id, dependentIds: dependentsOf(context, id) },
          ];
        }),
        ...settle('dependency_redone'),
      ],
    },
    {
      guard: answeredWith('dependency_redone', 'redo'),
      actions: [
        // the dependents lose their approval and their attempts: they start over on the new base
        patch(({ context, event }) => {
          const id = demandOf(event) ?? '';
          const dependents = dependentsOf(context, id);
          const verified = context.openJudgments.some(
            (j) => j.point === 'dependency_redone' && j.demandId === id && j.verified === true,
          );
          const kept = context.approvedDemands.filter((other) => !dependents.includes(other));
          return {
            // the redone demand passed `verify` already: it is approved with the answer
            approvedDemands: verified && !kept.includes(id) ? [...kept, id] : kept,
            counters: withoutAttempts(context.counters, dependents),
            ...(verified ? { feedback: null } : {}),
          };
        }),
        emit(({ context, event }) => [
          {
            type: 'run_demands',
            demandIds: dependentsOf(context, demandOf(event) ?? ''),
            strategy: 'redo',
            retry: false,
            feedback: null,
            submitRetries: submitRetriesOf(context),
          },
        ]),
        ...settle('dependency_redone'),
      ],
    },
  ];
}

function approve(): Action {
  return patch(({ context, event }) => {
    const id = demandOf(event) ?? '';
    return {
      approvedDemands: [...context.approvedDemands, id],
      deadlines: withoutDeadline(context, id),
      openJudgments: withoutJudgments(context, id),
      feedback: null,
    };
  });
}

/** The demand passed `verify`; the last one moves the play on to INTEGRATING. */
function approval(): Branch[] {
  return [
    {
      guard: (a: Args) => isKnownPending(a) && pendingDemands(a.context).length === 1,
      target: 'INTEGRATING',
      actions: [approve()],
    },
    { guard: isKnownPending, actions: [approve()] },
  ];
}

/** The demand loses its approval: it runs again (N82). */
function unapprove(): Action {
  return patch(({ context, event }) => ({
    approvedDemands: context.approvedDemands.filter((id) => id !== demandOf(event)),
  }));
}

/**
 * N82, `integration.rebase_conflict`: rebasing a dependent onto the new branch of its dependency
 * conflicted (the daemon aborted the rebase). `redo` and `resolve_attempt` open a new attempt of the
 * dependent and count in `attempts_per_demand`; `script_failure` goes back to SCRIPTING.
 */
function rebaseConflict(): Branch[] {
  const withMode = (mode: string) => (a: Args) =>
    a.event.type === 'REBASE_CONFLICT' && a.event.mode === mode && isKnownDemand(a);
  return [
    ...scriptReturn(withMode('script_failure')),
    ...failAttempt(withMode('redo'), 'redo', [unapprove()]),
    ...failAttempt(withMode('resolve_attempt'), 'resolve', [unapprove()]),
  ];
}

/** The deadline of a demand: the timeout of the script, or the default, never above the ceiling. */
function deadlineFor({ context, event }: Args): number {
  const { demand_timeout, demand_timeout_max } = context.limits;
  const requested =
    event.type === 'DEMAND_STARTED' && event.timeoutMin !== undefined
      ? event.timeoutMin * 60_000
      : demand_timeout;
  return event.at + Math.min(requested, demand_timeout_max);
}

/** EXECUTING (step type `execute_dag`): the demands run, are verified and judged one by one. */
export const EXECUTING_STAGE: StageReducer = {
  state: 'EXECUTING',
  handlers: {
    DEMAND_STARTED: {
      guard: isKnownPending,
      actions: [
        patch((a) => ({
          deadlines: { ...a.context.deadlines, [demandOf(a.event) ?? '']: deadlineFor(a) },
        })),
      ],
    },
    DEMAND_APPROVED: approval(),
    ATTEMPT_FAILED: failAttempt(isKnownPending, 'same'),
    DEMAND_BLOCKED: scriptReturn(isKnownPending),
    ACTOR_TIMED_OUT: openJudgment('actor_timeout'),
    // N176: a cancelled attempt is judged like one that ran out of time (point 2)
    ACTOR_CANCELLED: cancelledAttempt(),
    ACTOR_REFUSED: openJudgment('refusal_or_permission'),
    RESUMES_EXCEEDED: openJudgment('resumes_exceeded'),
    DEPENDENCY_REDONE: openJudgment('dependency_redone'),
    JUDGED: executingJudgments(),
    REBASE_CONFLICT: rebaseConflict(),
    SUBMIT_FAILED: submitFailed('EXECUTING'),
  },
};

/** The approval of a demand while the play waits for the Producer (the work still running). */
export const approveWhileWaiting: Branch = { guard: isKnownPending, actions: [approve()] };
