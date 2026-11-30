// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * What a task keeps in its folder (Phase 9b, P8; architecture 5.20, N356). [proposta] Plain files,
 * no table of the store: the definitions (one file per version) and, per run, a folder with a
 * record (`run.json`). The folder of a task is `<data>/scenarios/<id>/`:
 *
 * ```
 * definition/versions/<version>.json   one file per saved version
 * runs/.last                           the last run number given (a number is never given twice)
 * runs/<n>/run.json                    the record of the run
 * runs/<n>/<artifact path>             what the run produced
 * ```
 */

export const TASK_RUN_STATES = ['running', 'done', 'failed', 'cancelled'] as const;
export type TaskRunState = (typeof TASK_RUN_STATES)[number];

/** How much of the folder of a run is left: all of it, the artifact and the record, or the record. */
export const TASK_RUN_COMPACTIONS = ['whole', 'artifact_and_record', 'record_only'] as const;
export type TaskRunCompaction = (typeof TASK_RUN_COMPACTIONS)[number];

export const TaskRunArtifactSchema = z.strictObject({
  /** Relative to the folder of the run. */
  path: z.string().min(1).max(512),
  size: z.int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type TaskRunArtifact = z.infer<typeof TaskRunArtifactSchema>;

export const TaskRunRecordSchema = z.strictObject({
  /** The number of the run: the name of its folder. */
  n: z.int().min(1),
  /** The id of the run on the engine (also the `playId`). */
  runId: z.string().min(1).max(256),
  taskId: z.string().min(1).max(256),
  /** The version of the definition the run was born in. */
  version: z.string().min(1).max(64),
  status: z.enum(TASK_RUN_STATES),
  inputs: z.record(z.string(), z.json()),
  startedAt: z.int().min(0),
  finishedAt: z.int().min(0).nullable(),
  /** The artifact the definition promised, as found at the end of the run; none when it did not appear. */
  artifact: TaskRunArtifactSchema.nullable(),
  compacted: z.enum(TASK_RUN_COMPACTIONS),
  /** Why the run did not end `done` (the reason of the engine), when it is known. */
  reason: z.string().max(500).optional(),
  /**
   * The step that ended the run `failed`: its node and the reason of the step (Phase 9b, P14).
   * Optional, so a record of an older run still reads.
   */
  failure: z
    .strictObject({
      node: z.string().min(1).max(256),
      reason: z.string().min(1).max(500),
    })
    .optional(),
});
export type TaskRunRecord = z.infer<typeof TaskRunRecordSchema>;
