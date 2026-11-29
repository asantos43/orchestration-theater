// SPDX-License-Identifier: MPL-2.0
import { Conflict, InvalidInput } from '@otheater/core';

/**
 * Why a bundle was refused because of what it holds (not because of its signature). The values are
 * the `reason` of the event `bundle.rejected` (`BundleRejectedPayloadSchema`).
 */
export type BundleRejectionReason =
  | 'manifest'
  | 'unknown_section'
  | 'section_invalid'
  | 'requires'
  | 'limits'
  | 'source_not_allowed'
  | 'conflict';

/**
 * A bundle that cannot be installed: an `InvalidInput` that says where the problem is. `path` is
 * `bundle.yaml: roles` for a section the daemon does not know, `workflows/review.yaml` for a file
 * of a section, and empty when the bundle as a whole is the problem.
 */
export class BundleRejection extends InvalidInput {
  readonly reason: Exclude<BundleRejectionReason, 'conflict'>;
  readonly path: string;

  constructor(
    reason: Exclude<BundleRejectionReason, 'conflict'>,
    path: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.reason = reason;
    this.path = path;
  }
}

/** A version the bundle brings already exists with another content, or belongs to another bundle. */
export class BundleConflict extends Conflict {
  readonly path: string;

  constructor(path: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.path = path;
  }
}

/** `reason` and `path` of an error that refuses a bundle for what it holds, or `undefined` for any other error. */
export function describeRejection(
  error: unknown,
): { readonly reason: BundleRejectionReason; readonly path: string } | undefined {
  if (error instanceof BundleRejection) return { reason: error.reason, path: error.path };
  if (error instanceof BundleConflict) return { reason: 'conflict', path: error.path };
  return undefined;
}
