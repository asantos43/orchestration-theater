// SPDX-License-Identifier: MPL-2.0
import type {
  ElevationFailureReason,
  ElevationMethod,
  ElevationPlatform,
  ElevationPurpose,
} from '@otheater/protocol';

/**
 * The port of the elevator and the quoting of a POSIX shell word (Phase 10b, P2c). They live apart
 * from `elevate.ts`, which imports `windows-task.ts` (and that one `launchd.ts`): the managers that
 * ask for the administrator import this file, so no import cycle is made. `elevate.ts` re-exports
 * everything here, so the names are the same for whoever imports them from there.
 */

/** What must run as the administrator. */
export interface ElevationRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly purpose: ElevationPurpose;
}

export type ElevationResult =
  /** The command ran as the administrator and ended with 0. */
  | { readonly kind: 'done'; readonly method: ElevationMethod }
  /** `print` mode: nothing ran; `line` is what the person runs (as the administrator). */
  | {
      readonly kind: 'printed';
      readonly line: string;
      readonly exitCode: number;
    }
  | {
      readonly kind: 'failed';
      readonly reason: ElevationFailureReason;
      readonly method: ElevationMethod;
      readonly detail: string | undefined;
      readonly exitCode: number;
    };

/** The way to ask for the administrator (built by {@link createServiceElevator}). */
export interface ServiceElevator {
  /** The system the elevator speaks for, or `undefined` on a system with no way to ask. */
  readonly platform: ElevationPlatform | undefined;
  /** How `request` would ask on this system (`print` in print mode). */
  readonly method: ElevationMethod | undefined;
  request(request: ElevationRequest): Promise<ElevationResult>;
}

/** One word for a POSIX shell: as is when it is safe, else in single quotes. */
const SAFE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** One word for a POSIX shell: as is when it is safe, else in single quotes. */
export function shellQuote(word: string): string {
  if (SAFE_SHELL_WORD.test(word)) return word;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}
