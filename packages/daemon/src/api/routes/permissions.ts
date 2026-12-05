// SPDX-License-Identifier: MPL-2.0
import { NotFound } from '@otheater/core';
import type { ApiHandlers } from '../handlers.js';
import { available, type CommandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';

/**
 * The asynchronous approval of permissions over REST (Phase 12, P15, D6, N390). [proposta] The
 * questions live in the memory of the daemon (the session that asks is paused there), so a restart
 * ends them, and an answer to one that is gone is 404 `not_found`. With `permissions.async: off` the
 * list is empty and `enabled` is false.
 */
export function registerPermissionRoutes(handlers: ApiHandlers, deps: ReadRouteDeps): void {
  handlers.register('listPermissions', async ({ params }) => {
    const service = available(deps.permissions, 'hold permission questions');
    const scenario = await deps.store.scenarios.get(params.scenarioId);
    if (scenario === undefined) throw new NotFound(`There is no scenario "${params.scenarioId}"`);
    return service.list(params.scenarioId);
  });
}

/** The answer of the Producer; the failure of the service is `NotFound` (404) for a question that is gone. */
export function registerPermissionCommands(
  register: CommandRegistrar,
  deps: CommandRouteDeps,
): void {
  register('answerPermission', ({ params, body }) =>
    available(deps.permissions, 'hold permission questions').answer(params.requestId, body.answer),
  );
}
