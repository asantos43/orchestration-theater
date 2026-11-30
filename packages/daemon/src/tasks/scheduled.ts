// SPDX-License-Identifier: MPL-2.0
import type { Store } from '@otheater/core';
import semver from 'semver';
import type { ScheduledTaskPort } from '../scheduler/task-port.js';
import type { TaskService } from './service.js';
import type { TaskStore } from './store.js';

export interface ScheduledTasksOptions {
  readonly service: Pick<TaskService, 'run'>;
  readonly files: Pick<TaskStore, 'versions'>;
  readonly scenarios: Pick<Store['scenarios'], 'get'>;
}

/**
 * The tasks as the scheduler sees them (Phase 9b, P15b): the same start as `run_task`
 * (`TaskService.run`), and the check a schedule makes when it is created. [proposta]
 *
 * `rules.version_range` of a schedule is read against the saved versions of the task: `*` is the
 * newest one (a task has no "active" version, its newest is what `run_task` runs), an exact version
 * is that one, and anything else is a semver range whose highest match is taken.
 */
export function createScheduledTasks(options: ScheduledTasksOptions): ScheduledTaskPort {
  const versionFor = async (taskId: string, range: string): Promise<string | undefined> => {
    const versions = await options.files.versions(taskId);
    if (range === '*') return versions.at(-1);
    if (semver.valid(range) !== null) return versions.find((version) => version === range);
    return versions.filter((version) => semver.satisfies(version, range)).at(-1);
  };
  return {
    async start(taskId, inputs, meta) {
      const version = await versionFor(taskId, meta.versionRange);
      if (version === undefined) {
        // The text goes to `schedule.run_failed` (phase `start`), so no run starts and no event is lost.
        throw new Error(`No saved version of the task ${taskId} matches "${meta.versionRange}"`);
      }
      const started = await options.service.run({
        taskId,
        ...(inputs === undefined ? {} : { inputs }),
        version,
        limits: meta.limits,
      });
      return { runId: started.runId, n: started.n };
    },
    async check(taskId, range) {
      const task = await options.scenarios.get(taskId);
      if (task?.kind !== 'task') return `There is no task ${taskId}`;
      if ((await versionFor(taskId, range)) !== undefined) return undefined;
      return range === '*'
        ? `The task ${taskId} has no saved definition (confirm one first)`
        : `No saved version of the task ${taskId} matches "${range}"`;
    },
  };
}
