// SPDX-License-Identifier: MPL-2.0
import { bumpCounter, exhaustedAfter } from '../context.js';
import { patch, reasonOf, structuralRestart, submitFailed, type StageReducer } from './kit.js';

/** The Critic rejected: counts the rejection and keeps its reason for the next cycle. */
export const rejected = patch(({ context, event }) => ({
  counters: bumpCounter(context, 'critic_rejections'),
  criticRejected: true,
  feedback: reasonOf(event),
}));

/** CRITIQUING (step type `critique`): the Critic approves the integrated work or rejects it. */
export const CRITIQUING_STAGE: StageReducer = {
  state: 'CRITIQUING',
  handlers: {
    CRITIQUED: [
      { guard: ({ event }) => event.approved, target: 'DELIVERING' },
      // more rejections than `critic_rejections`: a structural failure (5.4)
      ...structuralRestart(
        ({ context, event }) =>
          event.type === 'CRITIQUED' &&
          !event.approved &&
          exhaustedAfter(context, 'critic_rejections'),
        [rejected],
        ({ event }) => reasonOf(event),
      ),
      { target: 'DECIDING', actions: [rejected] },
    ],
    SUBMIT_FAILED: submitFailed('CRITIQUING'),
  },
};
