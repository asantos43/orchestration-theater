// SPDX-License-Identifier: MPL-2.0
import { pendingDemands } from '../context.js';
import { DISPENSE_CRITIC_KIND, type MenuOption, type PlayState } from '../definitions.js';
import { isAvailable } from '../menu.js';
import { approveWhileWaiting } from './executing.js';
import {
  abort,
  patch,
  recorded,
  type Action,
  type Args,
  type Branch,
  type StageReducer,
} from './kit.js';

/** The states a "raise the limit" can go back to (where a spent loop or a failed stage was). */
const RESUMABLE_STATES = [
  'PLANNING',
  'REVIEWING_PLAN',
  'SCRIPTING',
  'REVIEWING_SCRIPT',
  'EXECUTING',
  'CRITIQUING',
  'DECIDING',
] as const satisfies readonly PlayState[];

/** The options of the fixed menu and what each does (5.4). */
function menuTransitions(): Branch[] {
  const chose = (option: MenuOption) => (a: Args) =>
    a.event.type === 'PRODUCER_CHOSE' &&
    a.event.option === option &&
    isAvailable(option, a.context);
  const choice = (option: MenuOption): Action[] =>
    recorded(({ context, event }) => ({
      kind: 'menu_choice',
      input: { reason: context.producerReason?.kind ?? 'none' },
      answer: {
        option,
        ...(event.type === 'PRODUCER_CHOSE' && event.need ? { need: event.need } : {}),
      },
      decidedBy: 'producer',
    }));
  const raise = RESUMABLE_STATES.flatMap((state): Branch[] => {
    const guard = (a: Args) =>
      chose('raise_limit')(a) &&
      a.context.producerReason?.kind === 'limit' &&
      a.context.producerReason.resumeTo === state;
    const raised: Action[] = [
      ...choice('raise_limit'),
      patch(({ context }) => {
        const reason = context.producerReason;
        if (reason?.kind !== 'limit') return {};
        return {
          limitBonus: {
            ...context.limitBonus,
            [reason.counter]: (context.limitBonus[reason.counter] ?? 0) + 1,
          },
          producerReason: null,
          feedback: null,
        };
      }),
    ];
    if (state !== 'EXECUTING') return [{ guard, target: state, reenter: true, actions: raised }];
    // the last demand may have finished while the play waited: nothing is left to run
    return [
      {
        guard: (a: Args) => guard(a) && pendingDemands(a.context).length === 0,
        target: 'INTEGRATING',
        actions: raised,
      },
      { guard, target: state, reenter: true, actions: raised },
    ];
  });
  return [
    ...raise,
    {
      guard: chose('redefine_need'),
      target: 'PLANNING',
      reenter: true,
      actions: [
        ...choice('redefine_need'),
        abort('need_redefined'),
        patch(({ event }) => ({
          need: event.type === 'PRODUCER_CHOSE' && event.need !== undefined ? event.need : '',
          counters: {},
          limitBonus: {},
          demandIds: [],
          approvedDemands: [],
          deadlines: {},
          openJudgments: [],
          criticRejected: false,
          deliverOnlyApproved: false,
          producerReason: null,
          deliveryChoice: null,
          feedback: null,
          restart: true,
        })),
      ],
    },
    {
      guard: chose('deliver_ready'),
      target: 'DELIVERING',
      actions: [
        ...choice('deliver_ready'),
        abort('deliver_ready'),
        patch(() => ({ deliverOnlyApproved: true, producerReason: null })),
      ],
    },
    {
      guard: chose('accept_as_is'),
      target: 'DELIVERING',
      actions: [
        abort('accept_as_is'),
        patch(() => ({ criticWaived: true, deliverOnlyApproved: false, producerReason: null })),
        ...recorded(({ event }) => ({
          kind: DISPENSE_CRITIC_KIND,
          input: { moment: 'after_rejection' },
          answer: {
            moment: 'after_rejection',
            reason: event.type === 'PRODUCER_CHOSE' ? (event.reason ?? '') : '',
          },
          decidedBy: 'producer',
        })),
      ],
    },
    {
      // [proposta] N83: redo on the new base is a return the Producer asked for, so it is not counted
      guard: chose('redo_on_new_base'),
      target: 'SCRIPTING',
      reenter: true,
      actions: [
        ...choice('redo_on_new_base'),
        patch(({ context }) => ({
          feedback:
            context.producerReason?.kind === 'base_drift' ? context.producerReason.reason : null,
          producerReason: null,
        })),
      ],
    },
    {
      guard: chose('deliver_with_conflict'),
      target: 'DELIVERING',
      actions: [
        ...choice('deliver_with_conflict'),
        patch(() => ({ driftAccepted: true, producerReason: null })),
      ],
    },
    {
      // [proposta] N89: the Producer answers the question of `delivery.mode: ask`
      guard: chose('deliver_pr'),
      target: 'DELIVERING',
      actions: [
        ...choice('deliver_pr'),
        abort('delivery_answered'),
        patch(() => ({ deliveryChoice: 'pr' as const, producerReason: null })),
      ],
    },
    {
      guard: chose('deliver_merge'),
      target: 'DELIVERING',
      actions: [
        ...choice('deliver_merge'),
        abort('delivery_answered'),
        patch(() => ({ deliveryChoice: 'direct_merge' as const, producerReason: null })),
      ],
    },
    {
      guard: chose('cancel'),
      target: 'CANCELLED',
      actions: [...choice('cancel'), abort('cancelled'), patch(() => ({ producerReason: null }))],
    },
  ];
}

/** AWAITING_PRODUCER (step type `await_producer`): the fixed menu of the Producer. */
export const AWAITING_PRODUCER_STAGE: StageReducer = {
  state: 'AWAITING_PRODUCER',
  handlers: {
    PRODUCER_CHOSE: menuTransitions(),
    // [proposta] N89: nobody answered (or the Producer left): the daemon chooses the PR
    DELIVERY_ASK_UNANSWERED: {
      guard: ({ context }) => context.producerReason?.kind === 'delivery_ask',
      target: 'DELIVERING',
      actions: [
        abort('delivery_unanswered'),
        ...recorded(({ event }) => ({
          kind: 'menu_choice',
          input: { reason: 'delivery_ask' },
          answer: {
            option: 'deliver_pr',
            cause: event.type === 'DELIVERY_ASK_UNANSWERED' ? event.cause : 'timeout',
          },
          decidedBy: 'daemon',
        })),
        patch(() => ({ deliveryChoice: 'pr' as const, producerReason: null })),
      ],
    },
    // the demands that were still running when the counter ran out can still finish
    DEMAND_APPROVED: approveWhileWaiting,
  },
};
