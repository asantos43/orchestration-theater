// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { DEFAULT_WORKFLOW_RUNTIME, workflowRuntimeSettings } from './runtime-config.js';

describe('workflows.runtime', () => {
  it('the defaults of the configuration are the defaults of the engine', () => {
    expect(workflowRuntimeSettings(parseConfig('').workflows)).toEqual(DEFAULT_WORKFLOW_RUNTIME);
  });

  it('reads the durations, `off` and the mode', () => {
    const config = parseConfig(
      [
        'workflows:',
        '  runtime:',
        '    wait_event: { poll: 5s }',
        '    approval: { timeout: 30m, on_timeout: reject }',
        '    call_tool: { timeout: 1m }',
        '    agent: { timeout: 10m, on_invalid_output: fail }',
        '',
      ].join('\n'),
    );
    expect(workflowRuntimeSettings(config.workflows)).toEqual({
      waitEventPollMs: 5_000,
      approvalTimeoutMs: 1_800_000,
      approvalOnTimeout: 'reject',
      callToolTimeoutMs: 60_000,
      agentTimeoutMs: 600_000,
      agentOnInvalidOutput: 'fail',
    });
    const off = parseConfig('workflows:\n  runtime:\n    call_tool: { timeout: off }\n');
    expect(workflowRuntimeSettings(off.workflows).callToolTimeoutMs).toBeNull();
    const noAgentDeadline = parseConfig('workflows:\n  runtime:\n    agent: { timeout: off }\n');
    expect(workflowRuntimeSettings(noAgentDeadline.workflows)).toMatchObject({
      agentTimeoutMs: null,
      agentOnInvalidOutput: 'retry_once',
    });
  });

  it('the agent step waits 30m and retries a wrong answer once, by default (P10f-a)', () => {
    expect(DEFAULT_WORKFLOW_RUNTIME).toMatchObject({
      agentTimeoutMs: 1_800_000,
      agentOnInvalidOutput: 'retry_once',
    });
  });

  it('rejects an unknown mode and an unknown key', () => {
    expect(() =>
      parseConfig('workflows:\n  runtime:\n    approval: { on_timeout: approve }\n'),
    ).toThrow(/on_timeout/);
    expect(() => parseConfig('workflows:\n  runtime:\n    nothing: 1\n')).toThrow(/nothing/);
    expect(() =>
      parseConfig('workflows:\n  runtime:\n    agent: { on_invalid_output: ignore }\n'),
    ).toThrow(/on_invalid_output/);
  });
});
