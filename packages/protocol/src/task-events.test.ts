// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_EVENT_TYPES } from './events.js';
import {
  TaskDefinitionPrunedPayloadSchema,
  TaskDefinitionSavedPayloadSchema,
  TaskDraftCancelledPayloadSchema,
  TaskDraftProposedPayloadSchema,
  TaskPromotionConfirmedPayloadSchema,
  TaskRehearsalFinishedPayloadSchema,
  TaskRunArtifactMissingPayloadSchema,
  TaskRunFinishedPayloadSchema,
  TaskRunPrunedPayloadSchema,
  TaskRunRefusedPayloadSchema,
  TaskRunStartedPayloadSchema,
  TaskStepFailedPayloadSchema,
  TaskStepJudgedPayloadSchema,
} from './task-events.js';

const finishedSample = {
  taskId: 'task-a',
  runId: 'run-task-a-1',
  n: 1,
  version: '1.0.0',
  status: 'done',
  artifact: true,
};

const samples: readonly [
  string,
  { parse: (value: unknown) => unknown; safeParse: (value: unknown) => { success: boolean } },
  Record<string, unknown>,
][] = [
  [
    'task.definition.saved',
    TaskDefinitionSavedPayloadSchema,
    { taskId: 'task-a', version: '1.1.0', previous: '1.0.0', origin: 'define' },
  ],
  [
    'task.definition.pruned',
    TaskDefinitionPrunedPayloadSchema,
    { taskId: 'task-a', versions: ['1.0.0'] },
  ],
  [
    'task.rehearsal.finished',
    TaskRehearsalFinishedPayloadSchema,
    { taskId: 'task-a', version: '1.0.0', status: 'done', steps: 3 },
  ],
  [
    'task.draft.proposed',
    TaskDraftProposedPayloadSchema,
    { draftId: 'draft-1', kind: 'promotion', taskId: 'task-a' },
  ],
  [
    'task.draft.cancelled',
    TaskDraftCancelledPayloadSchema,
    { draftId: 'draft-1', kind: 'definition', taskId: 'task-a' },
  ],
  [
    'task.promotion.confirmed',
    TaskPromotionConfirmedPayloadSchema,
    { draftId: 'draft-1', taskId: 'task-a', originScenarioId: 'talk-1' },
  ],
  [
    'task.run.started',
    TaskRunStartedPayloadSchema,
    { taskId: 'task-a', runId: 'run-task-a-1', n: 1, version: '1.0.0' },
  ],
  ['task.run.finished', TaskRunFinishedPayloadSchema, finishedSample],
  ['task.run.refused', TaskRunRefusedPayloadSchema, { taskId: 'task-a', reason: 'no_definition' }],
  [
    'task.run.artifact_missing',
    TaskRunArtifactMissingPayloadSchema,
    { taskId: 'task-a', runId: 'run-task-a-1', n: 1, path: 'summary.md' },
  ],
  [
    'task.run.pruned',
    TaskRunPrunedPayloadSchema,
    { taskId: 'task-a', runs: [1, 2], mode: 'record_only' },
  ],
  [
    'task.step.failed',
    TaskStepFailedPayloadSchema,
    {
      taskId: 'task-a',
      runId: 'run-task-a-1',
      n: 1,
      version: '1.0.0',
      node: 'fetch',
      reason: 'code_exit_nonzero',
      streak: 1,
      outcome: 'director_woken',
      decisionId: 'task-a:judge:1',
    },
  ],
  [
    'task.step.judged',
    TaskStepJudgedPayloadSchema,
    {
      taskId: 'task-a',
      runId: 'run-task-a-1',
      decisionId: 'task-a:judge:1',
      action: 'retry',
      outcome: 'run_started',
      runN: 2,
    },
  ],
];

describe('the events of the tasks (Phase 9b, P8)', () => {
  it.each(samples)('%s is registered with a strict payload', (type, schema, sample) => {
    const registered = (DAEMON_EVENT_TYPES as Record<string, { payload: unknown }>)[type];
    expect(registered?.payload).toBe(schema);
    expect(schema.parse(sample)).toEqual(sample);
    expect(schema.safeParse({ ...sample, extra: 1 }).success).toBe(false);
  });

  it('refuses a status, a reason, a mode or a number outside the lists', () => {
    expect(
      TaskRunFinishedPayloadSchema.safeParse({ ...finishedSample, status: 'running' }).success,
    ).toBe(false);
    expect(TaskRunFinishedPayloadSchema.safeParse({ ...finishedSample, n: 0 }).success).toBe(false);
    expect(
      TaskRunRefusedPayloadSchema.safeParse({ taskId: 'task-a', reason: 'because' }).success,
    ).toBe(false);
    expect(
      TaskRunPrunedPayloadSchema.safeParse({ taskId: 'task-a', runs: [1], mode: 'all' }).success,
    ).toBe(false);
    expect(
      TaskRehearsalFinishedPayloadSchema.safeParse({
        taskId: 'task-a',
        version: '1',
        status: 'running',
        steps: 0,
      }).success,
    ).toBe(false);
  });
});
