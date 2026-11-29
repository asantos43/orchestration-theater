// SPDX-License-Identifier: MPL-2.0
import { NotFound, type Store } from '@otheater/core';
import type { ApiAppliedChangeReceipt } from '@otheater/protocol';
import type { AppliedChangeReceipt, AppliedChangeService } from '../../workspace/applied-change.js';
import { ApiFailure, type ApiHandlers } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';

/**
 * The changes delivered through a plugin over REST (Phase 11c, P9, D4). [proposta] The scenario of
 * the path must exist (404 `not_found`); a daemon with no service answers 503 `unavailable`. A
 * refusal of the delivery (the Producer said no, the tool is not `external_write`, the undo is off)
 * is an answer, not an error of the API: status 200 with `outcome: failed` and the reason.
 */

function serviceOf(service: AppliedChangeService | undefined): AppliedChangeService {
  if (service === undefined) {
    throw new ApiFailure('unavailable', 'This daemon has no delivery through plugins');
  }
  return service;
}

async function knownScenario(store: Store, scenarioId: string): Promise<void> {
  if ((await store.scenarios.get(scenarioId)) === undefined) {
    throw new NotFound(`There is no scenario "${scenarioId}"`);
  }
}

function viewOf(receipt: AppliedChangeReceipt): ApiAppliedChangeReceipt {
  return {
    id: receipt.id,
    scenarioId: receipt.scenarioId,
    playId: receipt.playId,
    plugin: receipt.plugin,
    tool: receipt.tool,
    target: receipt.target,
    args: receipt.args,
    response: receipt.response,
    externalId: receipt.externalId,
    undoTool: receipt.undoTool,
    appliedAt: receipt.appliedAt,
    undoneAt: receipt.undoneAt,
    undoable: receipt.undoable,
  };
}

export function registerAppliedChangeRoutes(handlers: ApiHandlers, deps: ReadRouteDeps): void {
  handlers.register('listAppliedChanges', async ({ params }) => {
    const service = serviceOf(deps.appliedChanges);
    await knownScenario(deps.store, params.scenarioId);
    return { receipts: (await service.list(params.scenarioId)).map(viewOf) };
  });
}

export function registerAppliedChangeCommands(
  register: CommandRegistrar,
  deps: CommandRouteDeps,
): void {
  register('applyChange', async ({ params, body, signal }) => {
    const service = serviceOf(deps.appliedChanges);
    await knownScenario(deps.store, params.scenarioId);
    const outcome = await service.apply({
      scenarioId: params.scenarioId,
      declaration: {
        plugin: body.plugin,
        applyTool: body.applyTool,
        ...(body.undoTool === undefined ? {} : { undoTool: body.undoTool }),
        target: body.target,
        args: body.args,
      },
      signal,
    });
    return outcome.kind === 'applied'
      ? { outcome: 'applied', reason: null, detail: null, receipt: viewOf(outcome.receipt) }
      : { outcome: 'failed', reason: outcome.reason, detail: outcome.detail, receipt: null };
  });
  register('undoAppliedChange', async ({ params, signal }) => {
    const service = serviceOf(deps.appliedChanges);
    await knownScenario(deps.store, params.scenarioId);
    const outcome = await service.undo(params.scenarioId, params.receiptId, signal);
    return outcome.kind === 'undone'
      ? { outcome: 'undone', reason: null, detail: null, receipt: viewOf(outcome.receipt) }
      : { outcome: 'failed', reason: outcome.reason, detail: outcome.detail, receipt: null };
  });
}
