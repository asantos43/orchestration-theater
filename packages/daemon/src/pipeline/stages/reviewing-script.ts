// SPDX-License-Identifier: MPL-2.0
import { pendingDemands } from '../context.js';
import { loop, patch, submitFailed, type StageReducer } from './kit.js';

/** REVIEWING_SCRIPT (step type `review`, subject `script`): the Author reviews the script. */
export const REVIEWING_SCRIPT_STAGE: StageReducer = {
  state: 'REVIEWING_SCRIPT',
  handlers: {
    SCRIPT_REVIEWED: [
      {
        // N84: every demand was kept from the previous script, so nothing is left to run
        guard: ({ context, event }) => event.approved && pendingDemands(context).length === 0,
        target: 'INTEGRATING',
        actions: [patch(() => ({ feedback: null }))],
      },
      {
        guard: ({ event }) => event.approved,
        target: 'EXECUTING',
        actions: [patch(() => ({ feedback: null }))],
      },
      ...loop('script_vetoes', 'SCRIPTING', {
        when: ({ event }) => event.type === 'SCRIPT_REVIEWED' && !event.approved,
      }),
    ],
    SUBMIT_FAILED: submitFailed('REVIEWING_SCRIPT'),
  },
};
