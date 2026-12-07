// SPDX-License-Identifier: MPL-2.0
import { execFile, execFileSync } from 'node:child_process';
import type { OtCommand } from '../core/ot-resolver.js';
import type { OtRun, OtRunner, OtRunnerSync } from '../core/ot-process.js';

/**
 * The real runners of `ot` (Phase 13, P5): `node:child_process` with a deadline and no shell. The
 * environment is the one of the app minus what would make a Node-based `ot` behave as Electron.
 * Nothing here reads the token: `ot` does, in its own process.
 */

/** [proposta] 20 s: `ot web` and `ot config get` answer in well under a second when the daemon is up. */
export const DEFAULT_OT_TIMEOUT_MS = 20_000;

function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  // An `ot` run by Node must not take the Electron binary for a plain Node.
  delete copy.ELECTRON_RUN_AS_NODE;
  return copy;
}

function failure(error: unknown): OtRun {
  const detail = (error as Error).message;
  return { exitCode: undefined, stdout: '', stderr: '', spawnError: detail };
}

/** Runs `command` with `args` and never rejects; a process that did not start has no `exitCode`. */
export function createOtRunner(command: OtCommand, env: NodeJS.ProcessEnv = process.env): OtRunner {
  return (args, options) =>
    new Promise<OtRun>((resolve) => {
      try {
        execFile(
          command.command,
          [...command.prefix, ...args],
          {
            env: childEnv(env),
            timeout: options?.timeoutMs ?? DEFAULT_OT_TIMEOUT_MS,
            windowsHide: true,
            maxBuffer: 4 * 1024 * 1024,
          },
          (error, stdout, stderr) => {
            if (error === null) {
              resolve({ exitCode: 0, stdout, stderr });
              return;
            }
            const code = (error as { code?: unknown }).code;
            // A number is the exit code of a process that ran; a string (`ENOENT`) or a kill is not one.
            if (typeof code === 'number') resolve({ exitCode: code, stdout, stderr });
            else resolve({ exitCode: undefined, stdout, stderr, spawnError: error.message });
          },
        );
      } catch (error) {
        resolve(failure(error));
      }
    });
}

/** The blocking runner, for the settings that must be known before the framework is ready. */
export function createOtRunnerSync(
  command: OtCommand,
  env: NodeJS.ProcessEnv = process.env,
): OtRunnerSync {
  return (args, options) => {
    try {
      const stdout = execFileSync(command.command, [...command.prefix, ...args], {
        env: childEnv(env),
        timeout: options?.timeoutMs ?? DEFAULT_OT_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { exitCode: 0, stdout, stderr: '' };
    } catch (error) {
      const failed = error as {
        status?: unknown;
        stdout?: unknown;
        stderr?: unknown;
        message: string;
      };
      if (typeof failed.status === 'number') {
        return {
          exitCode: failed.status,
          stdout: typeof failed.stdout === 'string' ? failed.stdout : '',
          stderr: typeof failed.stderr === 'string' ? failed.stderr : '',
        };
      }
      return failure(error);
    }
  };
}
