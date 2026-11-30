// SPDX-License-Identifier: MPL-2.0
import type {
  DaemonConfig,
  TaskDefinitionVersionMode,
  TaskRehearsalMode,
  TaskRunOlderMode,
} from '../config.js';

/** What the tasks read of the configuration (`tasks.*`), at each call so a reload takes effect. */
export interface TaskSettings {
  readonly definitionVersions: {
    readonly mode: TaskDefinitionVersionMode;
    /** Counts when the mode is `last_n`. */
    readonly keep: number;
  };
  readonly runs: {
    /** How many of the newest runs stay whole. */
    readonly keepFull: number;
    /** What the older ones become. */
    readonly older: TaskRunOlderMode;
    /** How often an open run is looked at, in milliseconds. */
    readonly settlePollMs: number;
  };
  readonly rehearsal: TaskRehearsalMode;
}

export function taskSettingsOf(config: Pick<DaemonConfig, 'tasks'>): TaskSettings {
  const { tasks } = config;
  return {
    definitionVersions: {
      mode: tasks.definition_versions.mode,
      keep: tasks.definition_versions.keep,
    },
    runs: {
      keepFull: tasks.runs.keep_full,
      older: tasks.runs.older,
      settlePollMs: tasks.runs.settle_poll,
    },
    rehearsal: tasks.rehearsal,
  };
}

export const DEFAULT_TASK_SETTINGS: TaskSettings = {
  definitionVersions: { mode: 'all', keep: 10 },
  runs: { keepFull: 30, older: 'artifact_and_record', settlePollMs: 2000 },
  rehearsal: 'advisory',
};
