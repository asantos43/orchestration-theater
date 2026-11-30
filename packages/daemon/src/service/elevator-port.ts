// SPDX-License-Identifier: MPL-2.0
import type { ElevationFailureReason, ElevationMethod, ElevationPurpose } from '@otheater/protocol';

/**
 * What a service manager needs of the elevator (Phase 10b, P2b): the shape of `ServiceElevator` of
 * `elevate.ts`, seen from the managers. [proposta] It is a structural twin kept here and not an
 * import of `elevate.ts`, because `elevate.ts` imports `types.ts` and `windows-task.ts`: a manager
 * (or `types.ts`) that imported it back would be a cycle (`pnpm verify`, rule `no-circular`). The
 * real `ServiceElevator` is assignable to this port, and the tests give a fake of it.
 */
export interface ElevatorRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly purpose: ElevationPurpose;
}

export type ElevatorResult =
  | { readonly kind: 'done'; readonly method: ElevationMethod }
  | { readonly kind: 'printed'; readonly line: string; readonly exitCode: number }
  | {
      readonly kind: 'failed';
      readonly reason: ElevationFailureReason;
      readonly method: ElevationMethod;
      readonly detail: string | undefined;
      readonly exitCode: number;
    };

export interface ElevatorPort {
  request(request: ElevatorRequest): Promise<ElevatorResult>;
}
