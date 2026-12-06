// SPDX-License-Identifier: MPL-2.0
import { ApiFailure } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps } from './deps.js';

/**
 * The command that changes the effort of an Executor (N446; the owner on 2026-12-06). [proposta]
 * `POST /v1/executors/effort` with `{executorId, effort}`: the service of the Executors registers
 * the new one (`<alias>-<effort>@<profile>`), puts it where the old one was in each role list and
 * takes the old one out, reloading the configuration (event `config.changed`) and announcing the
 * change (`executor.effort_changed`). The failures of the service become the codes of the API:
 * `not_found` (no such Executor), `invalid_input` (an effort the client does not accept) and
 * `conflict` (the account is not active). Without the service the route answers 503 `unavailable`.
 */
export function registerExecutorCommands(register: CommandRegistrar, deps: CommandRouteDeps): void {
  register('changeExecutorEffort', async ({ body }) => {
    if (deps.executors === undefined) {
      throw new ApiFailure('unavailable', 'This daemon has no cadastro of Executors');
    }
    const result = await deps.executors.changeEffort(body.executorId, body.effort);
    return {
      from: result.from,
      to: result.to,
      effort: result.effort,
      roles: [...result.roles],
      merged: result.merged,
    };
  });
}
