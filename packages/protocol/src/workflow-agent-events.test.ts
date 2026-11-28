// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  WORKFLOW_AGENT_INVALID_ACTIONS,
  WorkflowAgentOutputInvalidPayloadSchema,
} from './workflow-agent-events.js';

describe('workflow.agent.output_invalid payload', () => {
  const valid = {
    runId: 'run-1',
    node: 'triage',
    role: 'director',
    attempt: 1,
    problems: ['decision must be one of "fix" | "ask_info", got "later"'],
    action: 'retried',
  };
  const parse = (value: unknown) => WorkflowAgentOutputInvalidPayloadSchema.safeParse(value);

  it('takes both actions and both attempts', () => {
    for (const action of WORKFLOW_AGENT_INVALID_ACTIONS) {
      expect(parse({ ...valid, action }).success).toBe(true);
    }
    expect(parse({ ...valid, attempt: 2, action: 'failed' }).success).toBe(true);
  });

  it('refuses a missing field, no problem, a third attempt, another action and an extra field', () => {
    expect(parse({ ...valid, role: undefined }).success).toBe(false);
    expect(parse({ ...valid, problems: [] }).success).toBe(false);
    expect(parse({ ...valid, problems: Array.from({ length: 21 }, () => 'x') }).success).toBe(
      false,
    );
    expect(parse({ ...valid, attempt: 3 }).success).toBe(false);
    expect(parse({ ...valid, action: 'ignored' }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});
