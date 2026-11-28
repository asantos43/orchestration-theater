// SPDX-License-Identifier: MPL-2.0
import { skipsStep } from '../context.js';
import type { StageReducer } from './kit.js';

/** CLARIFYING (step type `clarify`): the Director answers the open questions of the plan. */
export const CLARIFYING_STAGE: StageReducer = {
  state: 'CLARIFYING',
  handlers: {
    QUESTIONS_ANSWERED: [
      { guard: ({ context }) => skipsStep(context, 'plan_review'), target: 'SCRIPTING' },
      { target: 'REVIEWING_PLAN' },
    ],
  },
};
