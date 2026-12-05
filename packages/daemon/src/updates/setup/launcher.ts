// SPDX-License-Identifier: MPL-2.0
import { spawn } from 'node:child_process';
import { outerInvocation, type SetupScriptInput } from './script.js';

/**
 * The elevated launch of the setup, behind one function the daemon is given (Phase 12, P23b; N413).
 * The real one starts a detached `powershell.exe` that asks for the UAC; the tests give a fake that
 * writes the result file as the script would, so no test asks for the administrator or runs a setup.
 *
 * It resolves when the script is started, not when the setup ends: the setup stops the daemon, so the
 * answer comes through the result file (`result.ts`), which the daemon reads while it is alive and
 * the new one reads when it starts. It rejects when the script could not be started at all.
 */
export type SetupLaunch = SetupScriptInput;

/** What a started launch lets the daemon do. */
export interface SetupLaunchHandle {
  /** Ends the script that waits for the UAC (the daemon gave up); the dialog itself is the system's. */
  readonly cancel: () => void;
}

export type SetupLauncher = (launch: SetupLaunch) => Promise<SetupLaunchHandle>;

/** What `spawn` of the real launcher takes; the tests give a fake of it. */
export type SpawnFn = typeof spawn;

/**
 * The real launcher. Detached and with no window and no stdio: it has to outlive the daemon, which the
 * setup stops. [N] Whether a child of the daemon survives its end depends on the job object of the
 * process on Windows; `detached` is what Node offers for it, as the applier (`launchApplier`) does.
 */
export function createSetupLauncher(spawnFn: SpawnFn = spawn): SetupLauncher {
  return (launch) =>
    new Promise<SetupLaunchHandle>((resolve, reject) => {
      const invocation = outerInvocation(launch);
      try {
        const child = spawnFn(invocation.command, invocation.args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve({
            cancel: () => {
              try {
                child.kill();
              } catch {
                // It ended already.
              }
            },
          });
        });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
}
