// SPDX-License-Identifier: MPL-2.0
import { spawn } from 'node:child_process';

/** What a program printed and how it ended. A program that cannot be started gives `spawnFailed`. */
export interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** True when the program could not be started at all (not found, not allowed). */
  readonly spawnFailed?: boolean | undefined;
}

export interface RunOptions {
  /** Written to the standard input of the program, then closed. The way a password travels: never argv. */
  readonly stdin?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

/**
 * Runs a program of the system (`systemd-creds`, `sudo`). It never rejects: the caller reads `code`.
 * The tests of the adapters give a fake that records the calls, so no test but the ones switched
 * on by `OT_TEST_REAL_SYSTEMD_CREDS` ever reaches the real tool. [proposta] It is the injectable
 * process port of the adapters of this package (the other systems bring their own programs).
 */
export type CredentialRunner = (
  command: string,
  args: readonly string[],
  options?: RunOptions,
) => Promise<RunResult>;

const DEFAULT_TIMEOUT_MS = 30_000;

/** The real runner: `spawn` (no shell), the password through stdin, a timeout so a stuck tool cannot hang `ot`. */
export const spawnRunner: CredentialRunner = (command, args, options = {}) =>
  new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: RunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(command, [...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: -1, stdout, stderr: stderr === '' ? 'timed out' : stderr });
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      finish({ code: -1, stdout, stderr: error.message, spawnFailed: true });
    });
    child.on('close', (code) => {
      finish({ code: code ?? -1, stdout, stderr });
    });
    // A program that exits before reading its input closes the pipe: that is its answer, not ours.
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.stdin ?? '');
  });
