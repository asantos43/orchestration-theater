// SPDX-License-Identifier: MPL-2.0

/*
 * The route of the quick chat (Phase 13, P6c): `#/quick`. [proposta] Like the scenario route
 * (`#/s/<id>`) it lives in the hash, so the same page serves it and the address never reaches the
 * access log. The app loads it in its small window; a browser tab can open it too.
 */

export const QUICK_HASH = '#/quick';

/** Whether the hash asks for the quick chat screen (with or without the closing slash). */
export function isQuickHash(hash: string): boolean {
  return hash === QUICK_HASH || hash === `${QUICK_HASH}/`;
}
