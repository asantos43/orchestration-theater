// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError } from '@otheater/client';

/*
 * Why a save of the Files tab did not happen (P12c of docs/32). The daemon refuses with
 * `details.reason` (the answer of `PUT .../files/content`, P12b): 409 `actor_active` or
 * `changed_on_disk`, 403 `off`, 413 `too_large`. Anything else is `other`, with its message.
 */

export type SaveFailureReason = 'actor_active' | 'changed_on_disk' | 'off' | 'too_large' | 'other';

export interface SaveFailure {
  readonly reason: SaveFailureReason;
  readonly message: string;
}

const KNOWN: readonly SaveFailureReason[] = ['actor_active', 'changed_on_disk', 'off', 'too_large'];

export function saveFailureOf(error: unknown): SaveFailure {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof ApiRequestError) {
    const reason = error.details?.reason;
    const known = KNOWN.find((candidate) => candidate === reason);
    if (known !== undefined) return { reason: known, message };
  }
  return { reason: 'other', message };
}

/** The size of a file as a person reads it: `812 B`, `3.4 KB`, `1.2 MB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
