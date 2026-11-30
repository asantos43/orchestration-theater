// SPDX-License-Identifier: MPL-2.0
import type {
  ElevationFailureReason,
  ElevationMethod,
  ElevationPlatform,
  ElevationPurpose,
} from '@otheater/protocol';

/**
 * The types of the elevator of the service, in one place (Phase 10b, P2a and P2b; docs/31). The
 * implementation is `createServiceElevator` of `elevate.ts`; the managers and `types.ts` see it only
 * through these types. [proposta] This file imports nothing but the protocol, because `elevate.ts`
 * imports `types.ts` and `windows-task.ts`: a manager (or `types.ts`) that imported `elevate.ts`
 * back would be a cycle (`pnpm verify`, rule `no-circular`). The real `ServiceElevator` is
 * assignable to {@link ElevatorPort}, and the tests give a fake of it.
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

/** The elevator of the service, as `createServiceElevator` builds it. */
export interface ServiceElevator {
  /** The system the elevator speaks for, or `undefined` on a system with no way to ask. */
  readonly platform: ElevationPlatform | undefined;
  /** How `request` would ask on this system (`print` in print mode). */
  readonly method: ElevationMethod | undefined;
  request(request: ElevationRequest): Promise<ElevationResult>;
}

/** What a service manager needs of the elevator: only `request`. */
export type ElevatorPort = Pick<ServiceElevator, 'request'>;

/** Aliases kept from P2b, so the code that already uses these names keeps working. */
export type ElevatorRequest = ElevationRequest;
export type ElevatorResult = ElevationResult;

const SAFE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** One word for a POSIX shell: as is when it is safe, else in single quotes. */
export function shellQuote(word: string): string {
  if (SAFE_SHELL_WORD.test(word)) return word;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}
