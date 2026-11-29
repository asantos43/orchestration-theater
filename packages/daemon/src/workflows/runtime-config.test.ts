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
      ...DEFAULT_WORKFLOW_RUNTIME,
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

  it('the typed steps have their keys (P2 of Phase 9b): code 10m and 1MB, model 10m, delivery off', () => {
    expect(DEFAULT_WORKFLOW_RUNTIME).toMatchObject({
      codeTimeoutMs: 600_000,
      codeOutputMaxBytes: 1_048_576,
      codeOnResume: 'rerun',
      codeUnconfined: 'allow',
      modelTimeoutMs: 600_000,
      modelOnInvalidOutput: 'retry_once',
      deliveryTimeoutMs: null,
    });
    expect(DEFAULT_WORKFLOW_RUNTIME.codeInterpreters['.js']).toEqual(['node']);
    const config = parseConfig(
      [
        'workflows:',
        '  runtime:',
        '    code:',
        '      timeout: off',
        '      output_max_bytes: 64KB',
        '      on_resume: fail',
        '      unconfined: refuse',
        '      interpreters: { ".js": [bun, run] }',
        '    model: { timeout: 2m, on_invalid_output: fail }',
        '    delivery: { timeout: 30s }',
        '',
      ].join('\n'),
    );
    expect(workflowRuntimeSettings(config.workflows)).toMatchObject({
      codeTimeoutMs: null,
      codeOutputMaxBytes: 65_536,
      codeOnResume: 'fail',
      codeUnconfined: 'refuse',
      codeInterpreters: { '.js': ['bun', 'run'] },
      modelTimeoutMs: 120_000,
      modelOnInvalidOutput: 'fail',
      deliveryTimeoutMs: 30_000,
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
    expect(() => parseConfig('workflows:\n  runtime:\n    code: { on_resume: ignore }\n')).toThrow(
      /on_resume/,
    );
    expect(() =>
      parseConfig('workflows:\n  runtime:\n    code: { interpreters: { js: [node] } }\n'),
    ).toThrow(/code\.interpreters/);
    expect(() =>
      parseConfig('workflows:\n  runtime:\n    code: { output_max_bytes: 0B }\n'),
    ).toThrow(/above zero/);
  });
});
