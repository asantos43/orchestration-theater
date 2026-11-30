// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  WORKFLOW_CODE_REFUSALS,
  WorkflowCodeRefusedPayloadSchema,
  WorkflowCodeUnconfinedPayloadSchema,
  WorkflowDeliveryFinishedPayloadSchema,
  WorkflowModelSchemaInvalidPayloadSchema,
} from './workflow-task-events.js';

describe('workflow.code.refused', () => {
  const base = { runId: 'run-1', node: 'script', reason: 'path', script: '../a.js', detail: 'x' };

  it('accepts every reason and refuses an unknown one or an extra field', () => {
    for (const reason of WORKFLOW_CODE_REFUSALS) {
      expect(WorkflowCodeRefusedPayloadSchema.safeParse({ ...base, reason }).success).toBe(true);
    }
    expect(WorkflowCodeRefusedPayloadSchema.safeParse({ ...base, reason: 'other' }).success).toBe(
      false,
    );
    expect(WorkflowCodeRefusedPayloadSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });

  it('refuses a script path over 300 characters', () => {
    expect(
      WorkflowCodeRefusedPayloadSchema.safeParse({ ...base, script: 'a'.repeat(301) }).success,
    ).toBe(false);
  });
});

describe('workflow.code.unconfined', () => {
  it('needs the run, the node and the script', () => {
    const ok = { runId: 'run-1', node: 'script', script: 'a.js' };
    expect(WorkflowCodeUnconfinedPayloadSchema.safeParse(ok).success).toBe(true);
    expect(WorkflowCodeUnconfinedPayloadSchema.safeParse({ runId: 'run-1' }).success).toBe(false);
  });
});

describe('workflow.model.schema_invalid', () => {
  const base = {
    runId: 'run-1',
    node: 'classify',
    role: 'director',
    side: 'output',
    attempt: 1,
    problems: ['$.score: expected number'],
    action: 'retried',
  };

  function accepts(patch: object): boolean {
    return WorkflowModelSchemaInvalidPayloadSchema.safeParse({ ...base, ...patch }).success;
  }

  it('accepts a valid payload', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ side: 'input', action: 'failed', attempt: 2 })).toBe(true);
  });

  it('refuses no problems, more than 20, an attempt out of 1..2 and unknown values', () => {
    expect(accepts({ problems: [] })).toBe(false);
    expect(accepts({ problems: Array.from({ length: 21 }, () => 'p') })).toBe(false);
    expect(accepts({ attempt: 0 })).toBe(false);
    expect(accepts({ attempt: 3 })).toBe(false);
    expect(accepts({ side: 'middle' })).toBe(false);
    expect(accepts({ action: 'ignored' })).toBe(false);
  });
});

describe('workflow.delivery.finished', () => {
  const base = {
    runId: 'run-1',
    node: 'send',
    via: 'plugin_tool',
    tool: 'mail__send',
    recipient: 'team@example.test',
    outcome: 'delivered',
  };

  function accepts(patch: object): boolean {
    return WorkflowDeliveryFinishedPayloadSchema.safeParse({ ...base, ...patch }).success;
  }

  it('accepts a delivered one, and a failed one with its code', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ outcome: 'failed', code: 'plugin_failed' })).toBe(true);
  });

  it('refuses an unknown outcome, an empty recipient and an extra field', () => {
    expect(accepts({ outcome: 'sent' })).toBe(false);
    expect(accepts({ recipient: '' })).toBe(false);
    expect(accepts({ extra: true })).toBe(false);
  });
});
