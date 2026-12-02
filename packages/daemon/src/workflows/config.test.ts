// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { DEFAULT_WORKFLOWS_SETTINGS } from './config.js';

describe('the workflows block of the configuration', () => {
  it('has the defaults of DEFAULT_WORKFLOWS_SETTINGS when absent', () => {
    expect(parseConfig('').workflows).toMatchObject(DEFAULT_WORKFLOWS_SETTINGS);
  });

  it('takes every key', () => {
    const config = parseConfig(
      [
        'workflows:',
        '  default: review-loop',
        '  allowed: [play, review-loop]',
        '  budget:',
        '    on_exhausted: stop',
        '    period: week',
        '  binding:',
        '    concurrency: 3',
        '    on_busy: replace',
        '',
      ].join('\n'),
    );
    expect(config.workflows).toMatchObject({
      default: 'review-loop',
      allowed: ['play', 'review-loop'],
      budget: { on_exhausted: 'stop', period: 'week' },
      binding: { concurrency: 3, on_busy: 'replace' },
    });
  });

  it('takes workflows.builtin.on_change (replace by default, keep) and refuses another mode (P10e)', () => {
    expect(parseConfig('').workflows.builtin).toEqual({ on_change: 'replace' });
    expect(DEFAULT_WORKFLOWS_SETTINGS.builtin).toEqual({ on_change: 'replace' });
    expect(parseConfig('workflows:\n  builtin:\n    on_change: keep\n').workflows.builtin).toEqual({
      on_change: 'keep',
    });
    expect(() => parseConfig('workflows:\n  builtin:\n    on_change: merge\n')).toThrow();
    expect(() => parseConfig('workflows:\n  builtin:\n    other: 1\n')).toThrow();
  });

  it('takes workflows.play.engine (play_runner by default, workflow_runtime) and refuses another mode (P20)', () => {
    expect(parseConfig('').workflows.play).toEqual({ engine: 'play_runner' });
    expect(DEFAULT_WORKFLOWS_SETTINGS.play).toEqual({ engine: 'play_runner' });
    expect(
      parseConfig('workflows:\n  play:\n    engine: workflow_runtime\n').workflows.play,
    ).toEqual({ engine: 'workflow_runtime' });
    expect(() => parseConfig('workflows:\n  play:\n    engine: both\n')).toThrow();
    expect(() => parseConfig('workflows:\n  play:\n    unknown: 1\n')).toThrow();
  });

  it('takes the simulate keys and refuses a bad limit, mode or policy', () => {
    expect(parseConfig('').workflows.simulate).toEqual({
      max_steps: 200,
      on_limit: 'truncate',
      mode: 'dry',
      approvals: 'approve_all',
    });
    expect(
      parseConfig(
        'workflows:\n  simulate:\n    max_steps: 50\n    on_limit: fail\n    mode: fake_agent\n    approvals: deny_all\n',
      ).workflows.simulate,
    ).toEqual({ max_steps: 50, on_limit: 'fail', mode: 'fake_agent', approvals: 'deny_all' });
    expect(() => parseConfig('workflows:\n  simulate:\n    max_steps: 0\n')).toThrow();
    expect(() => parseConfig('workflows:\n  simulate:\n    on_limit: ignore\n')).toThrow();
    expect(() => parseConfig('workflows:\n  simulate:\n    mode: real\n')).toThrow();
    expect(() => parseConfig('workflows:\n  simulate:\n    approvals: ask\n')).toThrow();
  });

  it('allowed takes all_installed or a non-empty list of workflow ids', () => {
    expect(parseConfig('workflows:\n  allowed: all_installed\n').workflows.allowed).toBe(
      'all_installed',
    );
    expect(() => parseConfig('workflows:\n  allowed: []\n')).toThrow();
    expect(() => parseConfig('workflows:\n  allowed: [Not A Workflow]\n')).toThrow();
    expect(() => parseConfig('workflows:\n  allowed: everything\n')).toThrow();
  });

  it('refuses unknown modes, bad limits and unknown keys', () => {
    expect(() => parseConfig('workflows:\n  budget:\n    on_exhausted: ignore\n')).toThrow();
    expect(() => parseConfig('workflows:\n  budget:\n    period: year\n')).toThrow();
    expect(() => parseConfig('workflows:\n  binding:\n    concurrency: 0\n')).toThrow();
    expect(() => parseConfig('workflows:\n  binding:\n    on_busy: drop\n')).toThrow();
    expect(() => parseConfig('workflows:\n  nothing: 1\n')).toThrow();
  });
});
