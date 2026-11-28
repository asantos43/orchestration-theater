// SPDX-License-Identifier: MPL-2.0
import { DISPENSE_CRITIC_KIND } from '../definitions.js';
import { patch, recorded, type StageReducer } from './kit.js';

/** NEED: the play exists and waits for the Producer to open it (`START`). No entry effect. */
export const NEED_STAGE: StageReducer = {
  state: 'NEED',
  handlers: {
    START: [
      {
        guard: ({ event }) => event.dispenseCritic !== undefined,
        target: 'PLANNING',
        actions: [
          patch(() => ({ criticWaived: true })),
          ...recorded(({ event }) => ({
            kind: DISPENSE_CRITIC_KIND,
            input: { moment: 'open' },
            answer: {
              moment: 'open',
              reason: event.type === 'START' ? (event.dispenseCritic?.reason ?? '') : '',
            },
            decidedBy: 'producer',
          })),
        ],
      },
      { target: 'PLANNING' },
    ],
  },
};
