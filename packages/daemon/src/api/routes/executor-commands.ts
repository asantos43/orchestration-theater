// SPDX-License-Identifier: MPL-2.0
import { InvalidInput } from '@otheater/core';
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
  /*
   * N448 [proposta] `POST /v1/executors`: registers one Executor and places it in no role (the
   * list that names it is written by the configuration route). The cadastro announces it
   * (`executor.changed`). A refusal or a missing field becomes `invalid_input`; a repeated Executor
   * is a `conflict` (the service throws it); the warnings of the cadastro go back as text.
   */
  register('addExecutor', async ({ body }) => {
    if (deps.executors === undefined) {
      throw new ApiFailure('unavailable', 'This daemon has no cadastro of Executors');
    }
    const result = await deps.executors.add({
      profileId: body.profileId,
      model: body.model,
      effort: body.effort,
      roles: [],
      skipPlacement: true,
      testSession: 'off',
      ...(body.presetExpand === undefined ? {} : { presetExpand: body.presetExpand }),
    });
    if (result.status === 'needs_input') {
      throw new InvalidInput(
        `The cadastro of ${body.model} needs ${result.missing.join(', ')}; register it in the models panel`,
      );
    }
    if (result.status === 'refused') {
      const why = result.issues
        .filter((issue) => issue.severity === 'error')
        .map((issue) => issue.message)
        .join('; ');
      throw new InvalidInput(why === '' ? `The cadastro of ${body.model} was refused` : why);
    }
    return {
      id: result.executor.id,
      warnings: result.issues
        .filter((issue) => issue.severity === 'warning')
        .map((issue) => issue.message),
    };
  });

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
