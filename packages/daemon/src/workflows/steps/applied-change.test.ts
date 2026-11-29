// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type {
  AppliedChangeReceipt,
  ApplyOutcome,
  ApplyRequest,
} from '../../workspace/applied-change.js';
import {
  createDeliverStep,
  createLateAppliedChange,
  type AppliedChangePort,
} from './applied-change.js';
import type { StepContext } from './types.js';

/** Phase 11c, P16b: the `deliver` step with `mode: applied_change` goes through the one service. */

function receipt(overrides: Partial<AppliedChangeReceipt> = {}): AppliedChangeReceipt {
  return {
    id: 'receipt-1',
    scenarioId: 's1',
    playId: 'run-1',
    plugin: 'docs_publish',
    tool: 'publish_doc',
    target: 'staging',
    args: {},
    response: {},
    externalId: 'page-1',
    undoTool: 'unpublish_doc',
    appliedAt: 1,
    undoneAt: null,
    undoable: true,
    ...overrides,
  };
}

function fakePort(
  outcome: ApplyOutcome,
): AppliedChangePort & { readonly requests: ApplyRequest[] } {
  const requests: ApplyRequest[] = [];
  return {
    requests,
    apply: (request) => {
      requests.push(request);
      return Promise.resolve(outcome);
    },
    targetOf: (_scenarioId, plugin) =>
      Promise.resolve(plugin === 'docs_publish' ? 'production' : 'default'),
  };
}

function context(
  params: Record<string, unknown>,
  signal: AbortSignal = new AbortController().signal,
): StepContext {
  return {
    runId: 'run-1',
    workflow: { id: 'publish-docs', version: '1.0.0' },
    scenarioId: 's1',
    node: 'deliver',
    step: 'deliver',
    ordinal: 1,
    key: 'run-1:deliver:1',
    params,
    inputs: {},
    signal,
    resumed: false,
    approvals: 0,
    memo: { get: () => undefined, set: () => Promise.resolve() },
    deps: {} as StepContext['deps'],
  };
}

const APPLIED = {
  mode: 'applied_change',
  plugin: 'docs_publish',
  tool: 'publish_doc',
  undo_tool: 'unpublish_doc',
  args: { slug: 'a', title: 'A' },
};

describe('the deliver step, mode applied_change (P16b)', () => {
  it('builds the declaration from its params and delivers through the service, with the run as the play', async () => {
    const port = fakePort({ kind: 'applied', receipt: receipt() });
    const result = await createDeliverStep(port).run(context(APPLIED));
    expect(port.requests).toHaveLength(1);
    expect(port.requests[0]).toMatchObject({
      scenarioId: 's1',
      playId: 'run-1',
      declaration: {
        plugin: 'docs_publish',
        applyTool: 'publish_doc',
        undoTool: 'unpublish_doc',
        target: 'production',
        args: { slug: 'a', title: 'A' },
      },
    });
    expect(result).toEqual({
      kind: 'done',
      output: {
        outcome: 'delivered',
        receipt: 'receipt-1',
        target: 'staging',
        external_id: 'page-1',
        reason: '',
      },
    });
  });

  it('takes the target of the node when it names one, and the one of the scenario when it does not', async () => {
    const port = fakePort({ kind: 'applied', receipt: receipt() });
    const step = createDeliverStep(port);
    await step.run(context({ ...APPLIED, target: 'staging' }));
    await step.run(context(APPLIED));
    expect(port.requests.map((request) => request.declaration?.target)).toEqual([
      'staging',
      'production',
    ]);
  });

  it('leaves out the undo tool and the arguments it was not given', async () => {
    const port = fakePort({ kind: 'applied', receipt: receipt({ externalId: null }) });
    const result = await createDeliverStep(port).run(
      context({ mode: 'applied_change', plugin: 'p', tool: 't' }),
    );
    expect(port.requests[0]?.declaration).toEqual({
      plugin: 'p',
      applyTool: 't',
      target: 'default',
      args: {},
    });
    expect(result).toMatchObject({ kind: 'done', output: { external_id: '' } });
  });

  it('gives a refusal of the service as the output, so an edge decides', async () => {
    const port = fakePort({ kind: 'failed', reason: 'denied', detail: 'The Producer said no.' });
    const result = await createDeliverStep(port).run(context(APPLIED));
    expect(result).toEqual({
      kind: 'done',
      output: {
        outcome: 'failed',
        receipt: '',
        target: 'production',
        external_id: '',
        reason: 'denied',
      },
    });
  });

  it('is cancelled when the run is aborted while the service works', async () => {
    const controller = new AbortController();
    const port: AppliedChangePort = {
      apply: () => {
        controller.abort();
        return Promise.resolve({ kind: 'failed', reason: 'denied', detail: '' });
      },
      targetOf: () => Promise.resolve('default'),
    };
    const result = await createDeliverStep(port).run(context(APPLIED, controller.signal));
    expect(result).toEqual({ kind: 'cancelled' });
  });

  it('fails for any other mode: the delivery by git belongs to the play', async () => {
    const port = fakePort({ kind: 'applied', receipt: receipt() });
    const result = await createDeliverStep(port).run(context({ mode: 'pr' }));
    expect(result).toMatchObject({ kind: 'failed', reason: 'deliver_mode_unsupported' });
    expect(port.requests).toEqual([]);
  });
});

describe('the late port of the applied changes (P16b)', () => {
  it('fails until the daemon binds the service, and then forwards to it', async () => {
    const late = createLateAppliedChange();
    await expect(late.port.targetOf('s1', 'p')).rejects.toThrow(/no applied changes/);
    const port = fakePort({ kind: 'applied', receipt: receipt() });
    late.bind(port);
    await expect(late.port.targetOf('s1', 'docs_publish')).resolves.toBe('production');
    const outcome = await late.port.apply({
      scenarioId: 's1',
      declaration: undefined,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe('applied');
    expect(port.requests).toHaveLength(1);
  });
});
