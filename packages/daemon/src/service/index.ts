// SPDX-License-Identifier: MPL-2.0
import type { CommandRunner } from './command-runner.js';
import { LaunchdServiceManager } from './launchd.js';
import { serviceIdOf } from './self-command.js';
import { SystemdServiceManager, systemdConfigHome } from './systemd.js';
import type { ServiceManager } from './types.js';
import { scmServiceNameOf, WindowsScmServiceManager } from './windows-scm.js';
import { WindowsServiceManager } from './windows-service.js';
import { WindowsTaskServiceManager } from './windows-task.js';

export * from './types.js';
export { execRunner, type CommandResult, type CommandRunner } from './command-runner.js';
export {
  createServiceElevator,
  type ElevateMode,
  type ElevationRequest,
  type ElevationResult,
  type ServiceElevator,
  type ServiceElevatorInput,
} from './elevate.js';
export {
  detectLoginSession,
  noteMissingSession,
  realSessionProbe,
  type SessionProbe,
  type SessionProbeInput,
  type SessionProbeResult,
  type SessionState,
} from './session-detect.js';
export { daemonCommandOf, resolveServiceCommand, serviceIdOf } from './self-command.js';
export { renderSystemdUnit, systemdUnitPath } from './systemd.js';
export { launchAgentPath, launchDaemonPath, renderLaunchdPlist } from './launchd.js';
export {
  requestElevated,
  ServiceElevationError,
  type ElevationOutcome,
} from './elevation-error.js';
export {
  locateScmHost,
  parseHostOutput,
  scmFailureOfExit,
  scmServiceNameOf,
  SCM_HOST_FILE,
  WindowsScmServiceManager,
  type LocateScmHostOptions,
  type LocateScmHostResult,
} from './windows-scm.js';
export { WindowsServiceManager } from './windows-service.js';
export {
  appendScmPending,
  drainScmPending,
  scmPendingPath,
  type ScmPendingLine,
} from './scm-pending.js';
export {
  encodeTaskXml,
  quoteWindowsArg,
  renderTaskXml,
  taskAutostart,
  taskTrigger,
} from './windows-task.js';

export interface ServiceManagerInput {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homedir: string;
  /** `process.getuid()`; macOS needs it for the domain `gui/<uid>`. */
  readonly uid?: number | undefined;
  readonly run: CommandRunner;
  /** Where the Windows task writes its XML for `/Create`. */
  readonly tmpDir: string;
  /**
   * Phase 12, P23c: `ot.exe`, beside which `ot-service-host.exe` sits. Without it (the tests) there
   * is no real service and the Windows manager is the task alone, as before.
   */
  readonly execPath?: string | undefined;
  /** Phase 12, P23c: the roots of a checkout, where the host is built (`target/release`). */
  readonly checkoutRoots?: readonly string[] | undefined;
  /** Phase 12, P23c: replaceable by a test (default: the file system). */
  readonly exists?: ((path: string) => boolean) | undefined;
  /** Overrides {@link serviceIdOf}: the real tests give a test id, never the product's. */
  readonly id?: string | undefined;
}

/** The manager of this platform, or `undefined` where there is none (other Unixes: not a Phase 10 target). */
export function createServiceManager(input: ServiceManagerInput): ServiceManager | undefined {
  const id = input.id ?? serviceIdOf(input.platform);
  switch (input.platform) {
    case 'linux':
      return new SystemdServiceManager({
        id,
        configHome: systemdConfigHome(input.env, input.homedir),
        run: input.run,
      });
    case 'darwin':
      return new LaunchdServiceManager({
        id,
        home: input.homedir,
        uid: input.uid ?? 0,
        run: input.run,
      });
    case 'win32': {
      const task = new WindowsTaskServiceManager({ id, run: input.run, tmpDir: input.tmpDir });
      const name = scmServiceNameOf(input.env);
      if (name === undefined || input.execPath === undefined) return task;
      return new WindowsServiceManager({
        task,
        scm: new WindowsScmServiceManager({
          name,
          run: input.run,
          env: input.env,
          execPath: input.execPath,
          checkoutRoots: input.checkoutRoots,
          exists: input.exists,
        }),
      });
    }
    default:
      return undefined;
  }
}
