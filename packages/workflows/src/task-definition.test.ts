// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { isNewerVersion, isTaskId, taskIdOf, validateTaskDefinition } from './task-definition.js';

function sound(): Record<string, unknown> {
  return {
    objective: 'Write the weekly summary',
    artifact: { path: 'summary.md', description: 'the summary' },
    workflow: {
      id: 'task-weekly',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: { write: { step: 'code', params: { script: 'write.js' } } },
      edges: ['write -> done'],
    },
  };
}

describe('validateTaskDefinition', () => {
  it('accepts a sound definition and resolves its workflow', () => {
    const result = validateTaskDefinition(sound(), { expectedId: 'task-weekly' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.workflow.id).toBe('task-weekly');
    expect(result.definition.artifact.path).toBe('summary.md');
  });

  it('refuses an unknown key, a missing objective and a missing workflow', () => {
    const extra = validateTaskDefinition({ ...sound(), color: 'red' });
    expect(extra.ok).toBe(false);
    const noObjective = validateTaskDefinition({ ...sound(), objective: ' ' });
    expect(noObjective.ok).toBe(false);
    const rest = sound();
    delete rest.workflow;
    const noWorkflow = validateTaskDefinition(rest);
    expect(noWorkflow.ok).toBe(false);
    if (!noWorkflow.ok) expect(noWorkflow.errors[0]?.code).toBe('task_schema');
  });

  it('refuses an artifact path that leaves the folder of the run', () => {
    for (const path of ['../x.md', '/etc/x', 'C:\\x.md', 'a/../../b']) {
      const result = validateTaskDefinition({ ...sound(), artifact: { path } });
      expect(result.ok, path).toBe(false);
      if (!result.ok) expect(result.errors.map((e) => e.code)).toContain('task_artifact_path');
    }
  });

  it('refuses a workflow with another id than the folder of the task', () => {
    const result = validateTaskDefinition(sound(), { expectedId: 'task-other' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((e) => e.code)).toContain('task_workflow_id');
  });

  it('carries the errors of the engine validator under workflow.', () => {
    const broken = sound();
    (broken.workflow as Record<string, unknown>).edges = ['write -> nowhere'];
    const result = validateTaskDefinition(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.length).toBeGreaterThan(0);
    for (const error of result.errors) {
      expect(error.path.startsWith('workflow')).toBe(true);
      expect(error.segments[0]).toBe('workflow');
    }
  });
});

describe('the workflow id of a task', () => {
  it('names the task and its workflow the same, and no other id is a task', () => {
    expect(taskIdOf('weekly')).toBe('task-weekly');
    expect(isTaskId('task-weekly')).toBe(true);
    expect(isTaskId('play')).toBe(false);
    expect(isTaskId('task-')).toBe(false);
  });

  it('ranks versions: a new one must be newer than the last', () => {
    expect(isNewerVersion('1.0.1', '1.0.0')).toBe(true);
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('0.9.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.0.0', undefined)).toBe(true);
  });
});
