// SPDX-License-Identifier: MPL-2.0
import { patch, reasonOf, scriptReturn, type StageReducer } from './kit.js';

/** DELIVERING (step type `deliver`): the branch is pushed and the pull request opened, or merged. */
export const DELIVERING_STAGE: StageReducer = {
  state: 'DELIVERING',
  handlers: {
    DELIVERED: { target: 'DONE' },
    // [proposta] N89: `delivery.mode: ask` with someone watching: the Producer chooses
    DELIVERY_ASK: {
      target: 'AWAITING_PRODUCER',
      actions: [
        patch(({ event }) => ({
          producerReason: { kind: 'delivery_ask', askedAt: event.at },
        })),
      ],
    },
    // N83: the base moved and does not merge cleanly into the integration
    BASE_DRIFT: [
      ...scriptReturn(({ event }) => event.type === 'BASE_DRIFT' && event.mode === 'update'),
      {
        guard: ({ event }) => event.mode === 'ask',
        target: 'AWAITING_PRODUCER',
        actions: [
          patch(({ event }) => ({
            producerReason: {
              kind: 'base_drift',
              files: event.type === 'BASE_DRIFT' ? event.files : [],
              reason: reasonOf(event) ?? '',
            },
          })),
        ],
      },
    ],
  },
};
