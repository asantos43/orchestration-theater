// SPDX-License-Identifier: MPL-2.0
import type { JsonObject, JsonValue } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import {
  failureStreak,
  nodeOf,
  StepFailedInputSchema,
  stepFailedDecisionId,
  stepFailedPrompt,
  stepFailureOf,
  stepTypeOf,
  TASK_STEP_FAILED_KIND,
} from './step-failed.js';

const definition = {
  workflow: {
    id: 'task-weekly',
    nodes: { fetch: { step: 'code' }, write: { step: 'agent' } },
  },
};

describe('stepFailureOf: where and why a run ended failed', () => {
  const snapshotOf = (failure: JsonValue): JsonObject => ({ machine: { context: { failure } } });

  it('reads the node and the reason of a failed step', () => {
    expect(
      stepFailureOf(snapshotOf({ kind: 'step_failed', node: 'fetch', reason: 'code_timeout' })),
    ).toEqual({ node: 'fetch', reason: 'code_timeout' });
  });

  it('names a reason that is missing', () => {
    expect(stepFailureOf(snapshotOf({ kind: 'step_failed', node: 'fetch' }))).toEqual({
      node: 'fetch',
      reason: 'step_failed',
    });
  });

  it('is not a failed step when the run ended another way', () => {
    expect(stepFailureOf(snapshotOf({ kind: 'no_edge', node: 'fetch', reason: 'no_edge' }))).toBe(
      undefined,
    );
    expect(stepFailureOf(snapshotOf({ kind: 'limit', reason: 'limit_reached:x' }))).toBe(undefined);
    expect(stepFailureOf(snapshotOf(null))).toBe(undefined);
    expect(stepFailureOf(snapshotOf({ kind: 'step_failed', reason: 'x' }))).toBe(undefined);
    expect(stepFailureOf({})).toBe(undefined);
    expect(stepFailureOf(null)).toBe(undefined);
  });
});

describe('the nodes of a definition', () => {
  it('finds a node and its step type', () => {
    expect(nodeOf(definition, 'fetch')).toEqual({ step: 'code' });
    expect(stepTypeOf(definition, 'fetch')).toBe('code');
    expect(stepTypeOf(definition, 'write')).toBe('agent');
  });

  it('finds nothing in a definition without the node', () => {
    expect(nodeOf(definition, 'ghost')).toBeUndefined();
    expect(stepTypeOf(definition, 'ghost')).toBeUndefined();
    expect(stepTypeOf(undefined, 'fetch')).toBeUndefined();
    expect(stepTypeOf({ workflow: { nodes: { fetch: {} } } }, 'fetch')).toBeUndefined();
    expect(stepTypeOf({ workflow: [] }, 'fetch')).toBeUndefined();
  });
});

describe('failureStreak: runs in a row that failed at the same node', () => {
  const failed = (n: number, node = 'fetch') => ({
    n,
    status: 'failed',
    failure: { node, reason: 'code_exit_nonzero' },
  });

  it('is 1 for the first failure', () => {
    expect(failureStreak([], 1, 'fetch')).toBe(1);
    expect(failureStreak([{ n: 1, status: 'done' }], 2, 'fetch')).toBe(1);
  });

  it('counts the failures just before, in any order', () => {
    expect(failureStreak([failed(3), failed(1), failed(2)], 4, 'fetch')).toBe(4);
  });

  it('stops at a run that did not fail, failed elsewhere or has no record of the failure', () => {
    expect(failureStreak([failed(1), { n: 2, status: 'done' }, failed(3)], 4, 'fetch')).toBe(2);
    expect(failureStreak([failed(1), failed(2, 'write'), failed(3)], 4, 'fetch')).toBe(2);
    expect(failureStreak([failed(1), { n: 2, status: 'failed' }, failed(3)], 4, 'fetch')).toBe(2);
  });

  it('stops at a run that is missing (pruned or never there)', () => {
    expect(failureStreak([failed(1), failed(3)], 4, 'fetch')).toBe(2);
  });
});

describe('the decision of a failed step', () => {
  it('has an id that is the same after a restart', () => {
    expect(stepFailedDecisionId('run-task-weekly-3')).toBe(
      'run-task-weekly-3:judge:task_step_failed',
    );
    expect(TASK_STEP_FAILED_KIND).toBe('judge.task_step_failed');
  });

  it('reads its input and keeps what it does not know', () => {
    const parsed = StepFailedInputSchema.parse({
      taskId: 'task-weekly',
      runId: 'run-task-weekly-3',
      n: 3,
      version: '1.0.0',
      node: 'fetch',
      reason: 'code_exit_nonzero',
      streak: 2,
      inputs: { week: '2026-W48' },
      retriesLeft: 1,
    });
    expect(parsed.retriesLeft).toBe(1);
    expect(StepFailedInputSchema.safeParse({ taskId: 'x' }).success).toBe(false);
  });

  it('tells the Director which decision to settle and how', () => {
    const text = stepFailedPrompt({
      decisionId: 'run-task-weekly-3:judge:task_step_failed',
      taskId: 'task-weekly',
      runId: 'run-task-weekly-3',
      node: 'fetch',
      reason: 'code_exit_nonzero',
      streak: 2,
      retriesLeft: 1,
    });
    expect(text).toContain('#ot-task-step-failed');
    expect(text).toContain('run-task-weekly-3:judge:task_step_failed');
    expect(text).toContain('"fetch"');
    expect(text).toContain('code_exit_nonzero');
    expect(text).toContain('1 retry left');
    expect(text).toContain('fix_definition');
    expect(text).toContain('next_action');
    expect(
      stepFailedPrompt({
        decisionId: 'd',
        taskId: 't',
        runId: 'r',
        node: 'n',
        reason: 'x',
        streak: 1,
        retriesLeft: 2,
      }),
    ).toContain('2 retries left');
  });
});
