// SPDX-License-Identifier: MPL-2.0
import { useSyncExternalStore } from 'react';

/*
 * The scenario the person has picked in the side bar. [proposta] The side bar keeps the choice as
 * its own state (P2); the panels of the work area (the Files tab of P12c first) need to read it,
 * so the side bar publishes it here. P7 and P9 own the real connection between the chat, the side
 * bar and the panels: when they give the shell a shared selection, this module is replaced by it
 * and the panels keep calling `useActiveScenarioId`.
 */

let current: string | undefined;
const listeners = new Set<() => void>();

/** The side bar's choice, or `undefined` when nothing is picked (or the side bar is not drawn). */
export function getActiveScenarioId(): string | undefined {
  return current;
}

/** Published by the side bar when its choice changes, and with `undefined` when it goes away. */
export function publishActiveScenarioId(id: string | undefined): void {
  if (current === id) return;
  current = id;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The scenario picked in the side bar, live. */
export function useActiveScenarioId(): string | undefined {
  return useSyncExternalStore(subscribe, getActiveScenarioId, getActiveScenarioId);
}
