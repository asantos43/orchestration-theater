// SPDX-License-Identifier: MPL-2.0
import { skipsStep } from '../context.js';
import { scriptReturn, type StageReducer } from './kit.js';

/** INTEGRATING (step type `integrate`): the demands are merged into the integration branch. */
export const INTEGRATING_STAGE: StageReducer = {
  state: 'INTEGRATING',
  handlers: {
    INTEGRATED: [
      // a conflict is a script failure, without the Critic (5.4)
      ...scriptReturn(({ event }) => event.type === 'INTEGRATED' && !event.ok),
      { guard: ({ context }) => context.criticWaived, target: 'DELIVERING' },
      // [proposta] a flow without the critique delivers after the integration (P12)
      { guard: ({ context }) => skipsStep(context, 'critique'), target: 'DELIVERING' },
      { target: 'CRITIQUING' },
    ],
  },
};
