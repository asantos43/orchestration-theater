// SPDX-License-Identifier: MPL-2.0
import type { RunLimits } from '../workflows/limits.js';

/**
 * The small door between the scheduler and the tasks (Phase 9b, P15b). The target of a schedule is a
 * task (`isTaskId`) or a workflow of the library. A task is not in the library: it lives in the
 * `TaskStore`, and its run has the id `run-<task id>-<n>`, its own folder and the `task.run.*`
 * events. So the scheduler starts a task by this port, which the daemon fills with the same call as
 * `run_task`, instead of importing the `TaskService`. [proposta]
 */
export interface ScheduledTaskStart {
  /** The `rules.version_range` of the schedule (`*`: the newest saved version of the task). */
  readonly versionRange: string;
  /**
   * The limits of the run, from the definition of the version that was chosen: the scheduler
   * combines them with `schedule.budget.*` (the same as for a workflow). The definition is the
   * workflow of the task as saved.
   */
  readonly limits: (definition: unknown) => RunLimits;
}

export interface ScheduledTaskPort {
  /**
   * Starts a run of the task by the path of `run_task` (folder, record, `task.run.started`) and
   * answers its id, `run-<task id>-<n>`. It throws when the task does not start (a refusal is also
   * a `task.run.refused` event).
   */
  start(
    taskId: string,
    inputs: Readonly<Record<string, unknown>> | undefined,
    meta: ScheduledTaskStart,
  ): Promise<{ readonly runId: string; readonly n: number }>;
  /**
   * Whether a schedule may name this task: it must exist and have a saved (confirmed) version in the
   * range. Answers `undefined` when it may, or the reason when it may not.
   */
  check(taskId: string, versionRange: string): Promise<string | undefined>;
}
