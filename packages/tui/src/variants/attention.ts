// SPDX-License-Identifier: MPL-2.0
import { fit } from '@otheater/client';
import { seg, spread, type Line, type Say } from './lines.js';

/**
 * The attention queue (variant `drawFila` of the mockup, N403): what needs the person, in the
 * context column. `blocked` is a demand that waits for the person; `warning` goes on by itself
 * and can be dismissed. [proposta] The queue is built from what the stores know now: demands that
 * wait and the quota forecasts. An item the protocol does not carry yet (a permission asked, P15;
 * a decision of the Producer) enters through `AttentionItem` the day its source exists.
 */

export type AttentionLevel = 'blocked' | 'warning';

export interface AttentionItem {
  /** Stable, so the cursor and a dismissal survive a new reading (`wait:<play>/<demand>`). */
  readonly id: string;
  readonly level: AttentionLevel;
  readonly title: string;
  readonly detail: string;
}

/** The items the person has not dismissed (only a warning can be dismissed), blocked ones first. */
export function visibleItems(
  items: readonly AttentionItem[],
  dismissed: ReadonlySet<string>,
): AttentionItem[] {
  const shown = items.filter((item) => item.level === 'blocked' || !dismissed.has(item.id));
  return [...shown].sort((a, b) => Number(b.level === 'blocked') - Number(a.level === 'blocked'));
}

/** `^O`: the id of the item after `current` (the first when none is selected or the last is). */
export function nextItem(
  items: readonly AttentionItem[],
  current: string | undefined,
): string | undefined {
  if (items.length === 0) return undefined;
  const at = items.findIndex((item) => item.id === current);
  return items[(at + 1) % items.length]?.id;
}

export interface AttentionOptions {
  readonly width: number;
  readonly selected: string | undefined;
  readonly say: Say;
}

/** The body of the column, line by line, as the mockup draws it. */
export function attentionLines(items: readonly AttentionItem[], options: AttentionOptions): Line[] {
  const { width, say } = options;
  const lines: Line[] = [[seg(say('variants.attention.skip'), undefined, { dim: true })], []];
  if (items.length === 0) {
    lines.push([seg(say('variants.attention.empty'), 'ok')]);
    return lines;
  }
  for (const item of items) {
    const here = item.id === options.selected;
    const blocked = item.level === 'blocked';
    const tone = blocked ? 'error' : 'warn';
    lines.push([
      seg(here ? '› ' : '  ', 'accent'),
      seg(blocked ? '!' : '▲', tone),
      seg(' '),
      seg(item.title, undefined, { bold: here }),
    ]);
    lines.push(
      spread(
        [seg(`    ${item.detail}`, undefined, { dim: true })],
        [seg(say(`variants.attention.${item.level}`), tone)],
        width,
      ),
    );
    lines.push([]);
  }
  lines.push([seg(say('variants.attention.legendBlocked'), undefined, { dim: true })]);
  lines.push([seg(say('variants.attention.legendWarning'), undefined, { dim: true })]);
  lines.push([]);
  lines.push([seg(fit(say('variants.attention.hint'), width), undefined, { dim: true })]);
  return lines;
}
