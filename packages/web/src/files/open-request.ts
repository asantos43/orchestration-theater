// SPDX-License-Identifier: MPL-2.0
import { useSyncExternalStore } from 'react';

/*
 * A request to open a file in the Files tab (P12c of docs/32): the `show_file` of an Actor (the
 * `files.shown` event). The tab may be closed when it arrives, so the request waits here until the
 * pane mounts (or, if it is open, reads it at once) and takes it.
 */

export interface OpenRequest {
  /** Grows with each request, so the same file asked twice is two requests. */
  readonly seq: number;
  readonly scenarioId: string;
  readonly path: string;
  /** Where to put the cursor, when the Actor said. */
  readonly line?: number | undefined;
  readonly playId?: string | undefined;
  readonly demandId?: string | undefined;
}

let pending: OpenRequest | undefined;
let counter = 0;
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of [...listeners]) listener();
};

/** Asks the Files tab to open a file. A later request replaces one that no pane has taken. */
export function requestOpenFile(request: Omit<OpenRequest, 'seq'>): void {
  counter += 1;
  pending = { ...request, seq: counter };
  notify();
}

/** The pane says it has the request: it is not given again (a tab closed and opened later does not replay it). */
export function takeOpenRequest(seq: number): void {
  if (pending?.seq !== seq) return;
  pending = undefined;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): OpenRequest | undefined => pending;

/** The request nobody has taken yet, live. */
export function usePendingOpenRequest(): OpenRequest | undefined {
  return useSyncExternalStore(subscribe, read, read);
}

/** For the tests: forgets the request. */
export function clearOpenRequest(): void {
  pending = undefined;
  notify();
}
