// SPDX-License-Identifier: MPL-2.0
import type { IndicationKind } from '@otheater/client';
import { useEffect, useRef, useState } from 'react';
import { useIndicationRegistry } from './chat-context.js';

/**
 * The line of the system that says an indication went to the tray (N414, `chatSys` of the mockup):
 * `<tag> <label> · “<detail>” · snippet attached`. It is local to the page, like the tray, and is
 * drawn after the entry it followed (`after` is how many entries the thread had then).
 */
export interface IndicationNote {
  readonly id: string;
  readonly kind: IndicationKind;
  readonly label: string;
  readonly detail: string;
  readonly at: number;
  readonly after: number;
}

const NONE: readonly IndicationNote[] = [];

/**
 * The notes of the indications that enter the tray while the chat of `scope` is on screen, from any
 * panel (Files, Terminal, the browser...). What was in the tray before is not announced again, and a
 * new scope starts with no notes.
 */
export function useIndicationNotes(
  scope: string | undefined,
  entries: number,
): readonly IndicationNote[] {
  const registry = useIndicationRegistry();
  const count = useRef(entries);
  // The notes are kept with their scope, so a new scope shows none without a change of state.
  const [notes, setNotes] = useState<{
    readonly scope: string | undefined;
    readonly list: readonly IndicationNote[];
  }>({ scope, list: [] });

  useEffect(() => {
    count.current = entries;
  }, [entries]);

  useEffect(() => {
    const seen = new Set(registry.list().map((item) => item.id));
    return registry.subscribe(() => {
      const fresh = registry.list().filter((item) => !seen.has(item.id));
      if (fresh.length === 0) return;
      for (const item of fresh) seen.add(item.id);
      const after = count.current;
      const added = fresh.map((item) => ({
        id: item.id,
        kind: item.kind,
        label: item.label,
        detail: item.detail,
        at: item.at,
        after,
      }));
      setNotes((previous) => ({
        scope,
        list: previous.scope === scope ? [...previous.list, ...added] : added,
      }));
    });
  }, [registry, scope]);

  return notes.scope === scope ? notes.list : NONE;
}
