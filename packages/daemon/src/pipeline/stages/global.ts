// SPDX-License-Identifier: MPL-2.0
import type { PlayContext } from '../context.js';
import { abort, emit, patch, type Handlers } from './kit.js';

/** How long the play has been paused (ms); with `only`, 0 unless it was paused in that mode. */
function pausedFor(context: PlayContext, now: number, only?: 'drain' | 'interrupt'): number {
  const paused = context.paused ?? null;
  if (paused === null || (only !== undefined && paused.mode !== only)) return 0;
  return Math.max(0, now - paused.at);
}

/**
 * What every state that has no handler of its own for the event takes (the root `on` of the
 * hand-written machine). The reducer applies them only outside the final states.
 */
export const GLOBAL_HANDLERS: Handlers = {
  // [proposta] The Producer can cancel the play at any moment, outside the menu too.
  CANCEL: {
    target: 'CANCELLED',
    actions: [patch(() => ({ paused: null })), abort('cancelled')],
  },
  // [proposta] N176: pause and resume, in any state that is not final (the runner refuses an
  // event for a finished play before it gets here). The held effects are kept by the runner.
  PAUSE: {
    guard: ({ context }) => (context.paused ?? null) === null,
    actions: [
      patch(({ event }) =>
        event.type === 'PAUSE'
          ? { paused: { mode: event.mode, at: event.at, reason: event.reason ?? null, held: [] } }
          : {},
      ),
      emit(({ event }) =>
        event.type === 'PAUSE' ? [{ type: 'pause_work', mode: event.mode }] : [],
      ),
    ],
  },
  RESUME: {
    guard: ({ context }) => (context.paused ?? null) !== null,
    actions: [
      emit(({ context, event }) => [
        { type: 'resume_work', pausedMs: pausedFor(context, event.at) },
      ]),
      patch(({ context, event }) => {
        // `interrupt` froze the deadlines: they move forward by the time the play was paused
        const shift = pausedFor(context, event.at, 'interrupt');
        return {
          paused: null,
          deadlines: Object.fromEntries(
            Object.entries(context.deadlines).map(([id, at]) => [id, at + shift]),
          ),
        };
      }),
    ],
  },
};
