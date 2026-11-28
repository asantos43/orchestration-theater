// SPDX-License-Identifier: MPL-2.0
import { withoutAnyAttempts } from '../context.js';
import { loop, patch, submitFailed, type StageReducer } from './kit.js';

/** SCRIPTING (step type `script`): the Scriptwriter writes the script, validated in code. */
export const SCRIPTING_STAGE: StageReducer = {
  state: 'SCRIPTING',
  handlers: {
    SCRIPT_VALIDATED: [
      {
        guard: ({ event }) => event.valid,
        target: 'REVIEWING_SCRIPT',
        actions: [
          patch(({ context, event }) => {
            const demandIds = event.type === 'SCRIPT_VALIDATED' ? (event.demandIds ?? []) : [];
            // N84: a demand the new script keeps as it is stays approved, if it was
            const kept = event.type === 'SCRIPT_VALIDATED' ? (event.keptDemandIds ?? []) : [];
            return {
              demandIds,
              approvedDemands: demandIds.filter(
                (id) => kept.includes(id) && context.approvedDemands.includes(id),
              ),
              deadlines: {},
              openJudgments: [],
              counters: withoutAnyAttempts(context.counters),
              feedback: null,
              driftAccepted: false,
              deliveryChoice: null,
            };
          }),
        ],
      },
      ...loop('script_validations', 'SCRIPTING', {
        when: ({ event }) => event.type === 'SCRIPT_VALIDATED' && !event.valid,
      }),
    ],
    SUBMIT_FAILED: submitFailed('SCRIPTING'),
  },
};
