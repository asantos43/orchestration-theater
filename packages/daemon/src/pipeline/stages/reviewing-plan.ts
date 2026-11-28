// SPDX-License-Identifier: MPL-2.0
import { loop, patch, submitFailed, type StageReducer } from './kit.js';

/** REVIEWING_PLAN (step type `review`, subject `plan`): the Reviewer approves or returns the plan. */
export const REVIEWING_PLAN_STAGE: StageReducer = {
  state: 'REVIEWING_PLAN',
  handlers: {
    PLAN_REVIEWED: [
      {
        guard: ({ event }) => event.approved,
        target: 'SCRIPTING',
        actions: [patch(() => ({ feedback: null }))],
      },
      ...loop('plan_reviews', 'PLANNING', {
        when: ({ event }) => event.type === 'PLAN_REVIEWED' && !event.approved,
      }),
    ],
    SUBMIT_FAILED: submitFailed('REVIEWING_PLAN'),
  },
};
