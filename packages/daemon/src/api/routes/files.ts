// SPDX-License-Identifier: MPL-2.0
import type { WorktreeFiles } from '../../files/service.js';
import { ApiFailure, type ApiHandlers } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';

/**
 * The files of the worktree of a demand over REST (Phase 12, P12b; the Arquivos panel). [proposta]
 * Three routes, all confined to the worktree of the attempt the service picks (see
 * `WorktreeFiles`); a daemon with no service answers 503 `unavailable`. The save is a command: it
 * goes through the idempotency of the other commands.
 */

function serviceOf(files: WorktreeFiles | undefined): WorktreeFiles {
  if (files === undefined) {
    throw new ApiFailure('unavailable', 'This daemon has no access to the files of a worktree');
  }
  return files;
}

export function registerFileRoutes(handlers: ApiHandlers, deps: ReadRouteDeps): void {
  handlers.register('listFiles', async ({ params, query }) => {
    return await serviceOf(deps.files).list(
      params.scenarioId,
      { playId: query.playId, demandId: query.demandId },
      query.path ?? '',
      { after: query.after, limit: query.limit },
    );
  });
  handlers.register('getFileContent', async ({ params, query }) => {
    return await serviceOf(deps.files).read(
      params.scenarioId,
      { playId: query.playId, demandId: query.demandId },
      query.path,
    );
  });
}

export function registerFileCommands(register: CommandRegistrar, deps: CommandRouteDeps): void {
  register('putFileContent', async ({ params, body }) => {
    return await serviceOf(deps.files).save(params.scenarioId, body);
  });
}
