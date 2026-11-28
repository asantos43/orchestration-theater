// SPDX-License-Identifier: MPL-2.0
import { skipsStep } from '../context.js';
import { patch, submitFailed, type StageReducer } from './kit.js';

/** PLANNING (step type `plan`): the Author submits the plan. */
export const PLANNING_STAGE: StageReducer = {
  state: 'PLANNING',
  handlers: {
    PLAN_SUBMITTED: [
      {
        guard: ({ event }) => event.hasOpenQuestions,
        target: 'CLARIFYING',
        actions: [patch(() => ({ feedback: null, restart: false }))],
      },
      // [proposta] a flow without the review of the plan goes straight to the script (P12)
      {
        guard: ({ context }) => skipsStep(context, 'plan_review'),
        target: 'SCRIPTING',
        actions: [patch(() => ({ feedback: null, restart: false }))],
      },
      {
        target: 'REVIEWING_PLAN',
        actions: [patch(() => ({ feedback: null, restart: false }))],
      },
    ],
    SUBMIT_FAILED: submitFailed('PLANNING'),
  },
};
