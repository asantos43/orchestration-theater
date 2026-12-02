// SPDX-License-Identifier: MPL-2.0
import type { AttachmentDraft } from './attachments.js';

/**
 * The registry of indications (P1c / P7 of docs/32): what the Producer points at in another panel
 * of the interface to talk about it in the chat. Each one gets an id `I<n>` and waits in the tray
 * above the text box until the message that mentions it (`[I3]`) is sent. Three kinds exist and the
 * panels that make them come in later steps: the `web_element` (a piece of the page of the
 * preview), the `code_snippet` (lines of a file) and the `terminal_snippet` (what a terminal
 * printed). The registry is pure and has no idea where an indication came from: a panel calls
 * `add`, the chat shows the tray and `draftOf` turns the indication into the text attachment the
 * daemon already takes (`POST /v1/scenarios/:scenarioId/attachments`), so no new route is needed.
 * [proposta] The indication travels as an ordinary text attachment named `I<n>-<kind>.txt`.
 */

export const INDICATION_KINDS = ['web_element', 'code_snippet', 'terminal_snippet'] as const;
export type IndicationKind = (typeof INDICATION_KINDS)[number];

/** What a panel gives to `add`. */
export interface IndicationInput {
  readonly kind: IndicationKind;
  /** The short name on the chip: a selector, `file.ts:12-20`, the command. */
  readonly label: string;
  /** The line under the name in the tray (where it came from); optional. */
  readonly detail?: string | undefined;
  /** The tab of the panel that made it, so a click on the chip can go back there. */
  readonly tab?: string | undefined;
  /** The text the agent reads (the HTML of the element, the lines of the code, the output). */
  readonly content: string;
}

export interface Indication {
  /** `I1`, `I2`... unique in the registry and never reused while it lives. */
  readonly id: string;
  readonly number: number;
  readonly kind: IndicationKind;
  readonly label: string;
  readonly detail: string;
  readonly tab: string | null;
  readonly content: string;
  readonly at: number;
}

export interface IndicationRegistry {
  add: (input: IndicationInput) => Indication;
  remove: (id: string) => void;
  /** Removes the ones that were sent (the ids given) or all of them. */
  clear: (ids?: readonly string[]) => void;
  list: () => readonly Indication[];
  get: (id: string) => Indication | undefined;
  subscribe: (listener: () => void) => () => void;
}

/** The marker of an indication in the text of the message. */
export function indicationMarker(indication: Pick<Indication, 'id'>): string {
  return `[${indication.id}]`;
}

/** The ids `I<n>` named in the text with the marker `[I3]`, in order, with no repeat. */
export function indicationIdsIn(text: string): readonly string[] {
  const found = [...text.matchAll(/\[(I\d+)\]/g)].map((match) => match[1] ?? '');
  return [...new Set(found.filter((id) => id !== ''))];
}

/**
 * The indication as the text attachment the agent reads: a header that says which one it is, then
 * the content. The header is part of what the agent reads, so it is not translated.
 */
export function indicationText(indication: Indication): string {
  const where = indication.detail === '' ? '' : ` (${indication.detail})`;
  return `${indication.id} [${indication.kind}] ${indication.label}${where}\n\n${indication.content}`;
}

/** The draft the owner of the box uploads when the message that has the marker is sent. */
export function indicationDraft(indication: Indication): AttachmentDraft {
  return {
    marker: indicationMarker(indication),
    number: indication.number,
    kind: 'text',
    body: { text: indicationText(indication), name: `${indication.id}-${indication.kind}.txt` },
  };
}

export function createIndicationRegistry(now: () => number = Date.now): IndicationRegistry {
  let items: readonly Indication[] = [];
  let sequence = 0;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    add: (input) => {
      sequence += 1;
      const indication: Indication = {
        id: `I${String(sequence)}`,
        number: sequence,
        kind: input.kind,
        label: input.label,
        detail: input.detail ?? '',
        tab: input.tab ?? null,
        content: input.content,
        at: now(),
      };
      items = [...items, indication];
      emit();
      return indication;
    },
    remove: (id) => {
      if (!items.some((item) => item.id === id)) return;
      items = items.filter((item) => item.id !== id);
      emit();
    },
    clear: (ids) => {
      const next = ids === undefined ? [] : items.filter((item) => !ids.includes(item.id));
      if (next.length === items.length) return;
      items = next;
      emit();
    },
    list: () => items,
    get: (id) => items.find((item) => item.id === id),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
