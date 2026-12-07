// SPDX-License-Identifier: MPL-2.0
import { desktopSettingsFromRows, parseConfigRows, type DesktopSettings } from './settings.js';

/**
 * Talking to `ot` (Phase 13, P5): the two calls the app makes before it has a session, and the
 * runner that starts the process. The runner is a seam; the real one (`node:child_process`) is in
 * the shell of Electron, so the core and its tests start no process.
 */

/** What a finished process left. `exitCode` is `undefined` when it never started (no such file). */
export interface OtRun {
  readonly exitCode: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
  /** The reason the process did not start, when it did not. */
  readonly spawnError?: string | undefined;
}

export interface OtRunOptions {
  /** Kills the process after this long; the run then ends with no exit code. [proposta] 20 s by default. */
  readonly timeoutMs?: number;
}

/** Runs `ot` with `args` and resolves with what it printed; never rejects. */
export type OtRunner = (args: readonly string[], options?: OtRunOptions) => Promise<OtRun>;

/**
 * The same, blocking. The settings that only work before the framework is ready (`app.desktop.gpu`,
 * `app.desktop.instance`) must be known before the first `await`, so the start reads them with this.
 */
export type OtRunnerSync = (args: readonly string[], options?: OtRunOptions) => OtRun;

/** Why there is no page to open: the three the event names, plus `ot_missing`, a problem of the app itself. */
export type NoServiceReason = 'no_daemon' | 'serve_off' | 'unreachable';
export type WebUrlFailure = NoServiceReason | 'ot_missing';

export type WebUrlResult =
  | {
      readonly ok: true;
      readonly url: string;
      readonly expiresAt: string;
      /** The data folder of the daemon (`ot web --json`, P8b): where the presence file goes. `undefined` for an `ot` that does not say. */
      readonly dataDir?: string | undefined;
    }
  | { readonly ok: false; readonly reason: WebUrlFailure; readonly detail: string };

/** The `code` of `{ error: { code } }` of `ot web --json` to the reason the app tells. */
function reasonOf(code: string): NoServiceReason {
  switch (code) {
    case 'serve_off':
      return 'serve_off';
    case 'unreachable':
    case 'rejected':
    case 'failed':
      return 'unreachable';
    default:
      // `no_daemon`, `no_token` (a data folder without a started daemon) and a code of a later `ot`.
      return 'no_daemon';
  }
}

function lastJsonLine(text: string): unknown {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const last = lines[lines.length - 1];
  if (last === undefined) return undefined;
  try {
    return JSON.parse(last) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Asks `ot` for the address of the web interface with a one-use code (`ot web --json --surface
 * desktop`). The address is a secret for a few seconds: it is never logged. It also carries `dataDir`,
 * the data folder of the daemon, where the app leaves its presence file (P8b).
 */
export async function requestWebUrl(run: OtRunner): Promise<WebUrlResult> {
  const result = await run(['web', '--json', '--surface', 'desktop']);
  if (result.exitCode === undefined) {
    return { ok: false, reason: 'ot_missing', detail: result.spawnError ?? 'ot did not start' };
  }
  const parsed = lastJsonLine(result.stdout);
  if (typeof parsed === 'object' && parsed !== null) {
    const record = parsed as {
      url?: unknown;
      expiresAt?: unknown;
      dataDir?: unknown;
      error?: unknown;
    };
    if (result.exitCode === 0 && typeof record.url === 'string') {
      return {
        ok: true,
        url: record.url,
        expiresAt: typeof record.expiresAt === 'string' ? record.expiresAt : '',
        dataDir:
          typeof record.dataDir === 'string' && record.dataDir !== '' ? record.dataDir : undefined,
      };
    }
    const error = record.error as { code?: unknown; message?: unknown } | undefined;
    if (typeof error?.code === 'string') {
      return {
        ok: false,
        reason: reasonOf(error.code),
        detail: typeof error.message === 'string' ? error.message : error.code,
      };
    }
  }
  // Exit with no JSON line: an `ot` that crashed or one too old for `--json`.
  return {
    ok: false,
    reason: 'unreachable',
    detail:
      result.stderr.trim() === ''
        ? `ot web ended with ${String(result.exitCode)}`
        : result.stderr.trim(),
  };
}

/**
 * The settings of `app.desktop` from `ot config get app.desktop --json`: what the file says with
 * the defaults, no daemon needed. The defaults when `ot` cannot answer (the app must still start).
 */
export function readDesktopSettingsSync(run: OtRunnerSync): DesktopSettings {
  const result = run(['config', 'get', 'app.desktop', '--json']);
  const rows = result.exitCode === 0 ? parseConfigRows(result.stdout) : undefined;
  return desktopSettingsFromRows(rows ?? []);
}

/** The commands the dialog of the missing daemon runs or shows. */
export const OT_INIT_ARGS = ['init', '--no-tui'] as const;
export const OT_INIT_COMMAND = 'ot init';
