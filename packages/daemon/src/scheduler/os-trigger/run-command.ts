// SPDX-License-Identifier: MPL-2.0
import type { OsTriggerCommand } from '@otheater/core';
import type { ServiceCommand } from '../../service/types.js';

/**
 * What a trigger runs: `<self> run [<task>] --data-dir <dir> --non-interactive`. The data folder is
 * explicit because a job of the system has no `OT_DATA_DIR`, and nothing is asked because nobody is
 * there to answer (the same reasons as `daemonCommandOf`). `self` is what `resolveServiceCommand`
 * gives, so the trigger and the logon service run the same `ot`.
 */
export function runCommandOf(
  self: ServiceCommand,
  dataDir: string,
  task?: string,
): OsTriggerCommand {
  return {
    command: self.command,
    args: [
      ...self.args,
      'run',
      ...(task === undefined ? [] : [task]),
      '--data-dir',
      dataDir,
      '--non-interactive',
    ],
  };
}
