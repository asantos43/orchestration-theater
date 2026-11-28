// SPDX-License-Identifier: MPL-2.0
import { withoutAttempts, type PlayContext } from '../context.js';
import { FAILURE_SEVERITY, type CriticalException, type FailureKind } from '../definitions.js';
import { parseAnswer, type CritiqueFailure } from '../judgment.js';
import {
  patch,
  recorded,
  structuralRestart,
  submitFailed,
  toProducerException,
  type Action,
  type Args,
  type Branch,
  type StageReducer,
} from './kit.js';

/** The part of a critique the Director classified that the play acts on (judgment point 1). */
export interface Classification {
  readonly kind: FailureKind;
  /** `execution`: the demands to run again (the union of the execution failures). */
  readonly affected: readonly string[];
  /** `critical_exception`: which one. */
  readonly exception: CriticalException | null;
  /** The notes of every failure: the lesser ones go on as context of the new cycle (5.4). */
  readonly feedback: string | null;
}

/**
 * Reads the answer of judgment point 1. In a mixed critique the most serious failure wins
 * (structural, then script, then execution; an exception beats all). `undefined` when the answer
 * does not fit the schema or names a demand that is not in the script.
 */
export function classifyCritique(
  context: PlayContext,
  answer: unknown,
): Classification | undefined {
  const parsed = parseAnswer('classify_critique', answer) as
    { failures: CritiqueFailure[] } | undefined;
  if (parsed === undefined) return undefined;
  const failures = parsed.failures;
  const known = new Set(context.demandIds);
  if (failures.some((f) => (f.demandIds ?? []).some((id) => !known.has(id)))) return undefined;
  const worst = failures.reduce((a, b) =>
    FAILURE_SEVERITY[b.kind] > FAILURE_SEVERITY[a.kind] ? b : a,
  ).kind;
  const ofWorst = failures.filter((f) => f.kind === worst);
  const notes = failures.map((f) => f.note).filter((n): n is string => n !== undefined && n !== '');
  return {
    kind: worst,
    affected: [...new Set(ofWorst.flatMap((f) => f.demandIds ?? []))],
    exception: ofWorst.find((f) => f.exception !== undefined)?.exception ?? null,
    feedback: notes.length === 0 ? null : notes.join('\n'),
  };
}

/** The answer of the Director to point 1 says the worst failure is `kind`. */
function classified(kind: FailureKind) {
  return ({ context, event }: Args): boolean =>
    event.type === 'JUDGED' &&
    event.point === 'classify_critique' &&
    classifyCritique(context, event.answer)?.kind === kind;
}

function classification(args: Args): Classification {
  const found =
    args.event.type === 'JUDGED' ? classifyCritique(args.context, args.event.answer) : undefined;
  return found ?? { kind: 'execution', affected: [], exception: null, feedback: null };
}

/** Records the answer of the Director to point 1 (decided by the Director). */
function recordClassification(): Action[] {
  return recorded(({ event }) => ({
    kind: 'classify_critique',
    input: {},
    answer: event.type === 'JUDGED' ? event.answer : {},
    decidedBy: 'director',
  }));
}

/** DECIDING: what the Director's classification of the critique does (judgment point 1, 5.4). */
function decidingTransitions(): Branch[] {
  return [
    {
      guard: classified('critical_exception'),
      target: 'AWAITING_PRODUCER',
      actions: [
        ...recordClassification(),
        toProducerException((a) => classification(a).exception ?? 'out_of_scope_decision'),
      ],
    },
    ...structuralRestart(
      classified('structural'),
      recordClassification(),
      (a) => classification(a).feedback,
    ),
    {
      // a script failure goes back to the Scriptwriter; the Author reviews the new script
      guard: classified('script'),
      target: 'SCRIPTING',
      actions: [
        ...recordClassification(),
        patch((a) => ({ feedback: classification(a).feedback })),
      ],
    },
    {
      // an execution failure runs again only the demands it affects
      guard: classified('execution'),
      target: 'EXECUTING',
      actions: [
        ...recordClassification(),
        patch((a) => {
          const { affected, feedback } = classification(a);
          return {
            approvedDemands: a.context.approvedDemands.filter((id) => !affected.includes(id)),
            counters: withoutAttempts(a.context.counters, affected),
            feedback,
          };
        }),
      ],
    },
  ];
}

/** DECIDING (step type `decide`): the Director classifies the critique. */
export const DECIDING_STAGE: StageReducer = {
  state: 'DECIDING',
  handlers: {
    JUDGED: decidingTransitions(),
    SUBMIT_FAILED: submitFailed('DECIDING'),
  },
};
