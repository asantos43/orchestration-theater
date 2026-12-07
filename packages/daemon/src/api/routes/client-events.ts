// SPDX-License-Identifier: MPL-2.0
import { ApiFailure } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps } from './deps.js';

/**
 * `POST /v1/client-events` (Phase 13, P2; docs/33): the desktop app writes an event about itself.
 * [proposta] The route schema already limits the body to the `desktop.*` names, each with its own
 * `data` (a 400 for anything else), so what is left here is to write the situation: the payload of
 * the event is the `data` as it was validated, and the event goes to the log and the stream like
 * the others. The answer comes when the event was queued, not when it reached the store (the
 * situations are written in order, one after the other, and never reject). A daemon with no
 * situation log (a test of the server alone) answers 503 `unavailable`.
 */
export function registerClientEventCommands(
  register: CommandRegistrar,
  deps: CommandRouteDeps,
): void {
  register('postClientEvent', ({ body }) => {
    const { situations } = deps;
    if (situations === undefined) {
      throw new ApiFailure('unavailable', 'This daemon cannot record events of a client');
    }
    // `body.type` and `body.data` are one pair of the schema; the sink types them one name at a time.
    situations.record(body.type, body.data);
    return { recorded: true as const };
  });
}
