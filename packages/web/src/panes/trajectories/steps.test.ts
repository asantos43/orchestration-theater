// SPDX-License-Identifier: MPL-2.0
import type { TrajectoryEntry } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { STEP_TITLE_MAX, attemptFigures, stepOf, type StepSay } from './steps.js';

const say: StepSay = (key, bytes) => (bytes === undefined ? key : `${key}:${String(bytes)}`);

describe('stepOf', () => {
  it('makes a one-line message a step with no body', () => {
    const step = stepOf({ kind: 'message', at: 1, text: 'done' }, say);
    expect(step).toMatchObject({ kind: 'msg', label: 'message', title: 'done', body: undefined });
  });

  it('keeps the whole text of a long message under its first line, cut to the title limit', () => {
    const first = 'x'.repeat(STEP_TITLE_MAX + 10);
    const step = stepOf({ kind: 'message', at: 1, text: `${first}\nsecond` }, say);
    expect(step.title).toHaveLength(STEP_TITLE_MAX);
    expect(step.title.endsWith('…')).toBe(true);
    expect(step.body).toBe(`${first}\nsecond`);
  });

  it('tells a command from a prompt', () => {
    const base = { kind: 'prompt', at: 1, text: '/plan' } as const;
    expect(stepOf({ ...base, command: true }, say).label).toBe('command');
    expect(stepOf({ ...base, command: false }, say).label).toBe('prompt');
  });

  it('draws an edit as an edit, a failed call as a failure and the rest as a tool', () => {
    const call = (toolKind: string, status: string): TrajectoryEntry => ({
      kind: 'tool_call',
      at: 1,
      toolCallId: 'c1',
      title: 'src/a.ts',
      toolKind,
      status,
      paths: ['src/a.ts'],
    });
    expect(stepOf(call('edit', 'completed'), say)).toMatchObject({ kind: 'edit', mono: true });
    expect(stepOf(call('edit', 'failed'), say).kind).toBe('fail');
    expect(stepOf(call('read', 'completed'), say).kind).toBe('tool');
    expect(stepOf(call('read', 'completed'), say).body).toBe('read · completed\nsrc/a.ts');
  });

  it('says a tool still runs, and marks a tool that did not end ok as a failure', () => {
    const base = {
      kind: 'tool',
      at: 1,
      callId: 'k1',
      tool: 'run_tests',
      summary: 'auth',
      exitCode: undefined,
      durationMs: undefined,
    } as const;
    expect(stepOf({ ...base, outcome: undefined }, say)).toMatchObject({
      kind: 'tool',
      title: 'run_tests auth',
      body: 'running',
    });
    const failed = stepOf({ ...base, outcome: 'error', exitCode: 1, durationMs: 40 }, say);
    expect(failed).toMatchObject({ kind: 'fail', body: 'error, exit 1, 40 ms' });
    expect(stepOf({ ...base, outcome: 'ok', exitCode: 0, durationMs: 5 }, say).kind).toBe('tool');
  });

  it('says a permission waits until it is answered', () => {
    const base = {
      kind: 'permission',
      at: 1,
      tool: 'write',
      toolCallId: undefined,
      paths: ['a.ts'],
      rule: undefined,
      reason: undefined,
    } as const;
    expect(stepOf({ ...base, answer: undefined }, say)).toMatchObject({
      kind: 'fw',
      title: 'write a.ts',
      body: 'waiting',
    });
    expect(stepOf({ ...base, answer: 'allow', rule: 'r1', reason: 'safe' }, say).body).toBe(
      'allow (r1, safe)',
    );
  });

  it('notes a cut terminal, with the bytes when it knows them', () => {
    const base = { kind: 'terminal', at: 1, toolCallId: undefined, text: 'out' } as const;
    expect(stepOf({ ...base, truncated: true }, say).body).toBe('out\ncut');
    expect(stepOf({ ...base, truncated: true, omittedBytes: 12 }, say).body).toBe(
      'out\ncutKnown:12',
    );
    expect(stepOf(base, say).body).toBe('out');
  });

  it('lists the entries of a plan', () => {
    const step = stepOf(
      {
        kind: 'plan',
        at: 1,
        entries: [
          { content: 'read', status: 'completed' },
          { content: 'edit', status: 'pending' },
        ],
      },
      say,
    );
    expect(step).toMatchObject({ kind: 'msg', label: 'plan', title: 'read | edit' });
    expect(step.body).toBe('[completed] read\n[pending] edit');
  });
});

describe('attemptFigures', () => {
  it('counts the turns and the entries', () => {
    expect(attemptFigures({ turns: [{ entries: [1, 2] }, { entries: [3] }] })).toEqual({
      turns: 2,
      entries: 3,
    });
    expect(attemptFigures({ turns: [] })).toEqual({ turns: 0, entries: 0 });
  });
});
