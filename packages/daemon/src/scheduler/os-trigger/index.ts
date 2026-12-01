// SPDX-License-Identifier: MPL-2.0
import type { OsTrigger } from '@otheater/core';
import type { CommandRunner } from '../../service/command-runner.js';
import { systemdConfigHome } from '../../service/systemd.js';
import { LaunchdTrigger } from './launchd-trigger.js';
import { SystemdTimerTrigger } from './systemd-timer.js';
import { WindowsTaskTrigger } from './windows-task-trigger.js';

export { FakeOsTrigger } from './fake-trigger.js';
export {
  LAUNCHD_TRIGGER_PREFIX,
  LaunchdTrigger,
  renderLaunchdTriggerPlist,
} from './launchd-trigger.js';
export {
  SYSTEMD_TRIGGER_PREFIX,
  SystemdTimerTrigger,
  renderSystemdTimer,
  renderSystemdTriggerService,
} from './systemd-timer.js';
export {
  TASK_TRIGGER_PREFIX,
  WindowsTaskTrigger,
  renderTaskTriggerXml,
} from './windows-task-trigger.js';
export {
  FIRES,
  osTriggerNoLogin,
  windowsUserId,
  type OsTriggerNoLogin,
  type OsTriggerNoLoginInput,
} from './no-login.js';
export { ringMinute } from './time.js';

export interface OsTriggerInput {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homedir: string;
  /** `process.getuid()`; macOS needs it for the domain `gui/<uid>`. */
  readonly uid?: number | undefined;
  readonly run: CommandRunner;
  /** Where the Windows task writes its XML for `/Create`. */
  readonly tmpDir: string;
  /** Overrides the prefix of the adapter: the real tests give a test one, never the product's. */
  readonly prefix?: string | undefined;
  /** IANA time zone for launchd (tests only; the default is the machine's). */
  readonly timeZone?: string | undefined;
}

/** The trigger adapter of this platform, or `undefined` where there is none (other Unixes). */
export function createOsTrigger(input: OsTriggerInput): OsTrigger | undefined {
  switch (input.platform) {
    case 'linux':
      return new SystemdTimerTrigger({
        configHome: systemdConfigHome(input.env, input.homedir),
        run: input.run,
        prefix: input.prefix,
        env: input.env,
        uid: input.uid,
      });
    case 'darwin':
      return new LaunchdTrigger({
        home: input.homedir,
        uid: input.uid ?? 0,
        run: input.run,
        prefix: input.prefix,
        timeZone: input.timeZone,
      });
    case 'win32':
      return new WindowsTaskTrigger({ run: input.run, tmpDir: input.tmpDir, prefix: input.prefix });
    default:
      return undefined;
  }
}
