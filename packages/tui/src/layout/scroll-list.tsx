// SPDX-License-Identifier: MPL-2.0
import { Box, type DOMElement } from 'ink';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Text } from './themed-text.js';
import { useMouseTarget } from '../mouse/index.js';
import { isEmptySelection, rowSpan, selectionRange } from '../mouse/selection.js';
import { scrollWindow } from './scroll.js';
import { cellWidth, clip, fit, sliceCells } from '@otheater/client';
import { paint } from './theme.js';
import { hyperlink } from '../open-url.js';

/** A piece of a line with its own style (the markdown of the chat, issue #566). */
export interface ListSpan {
  readonly text: string;
  readonly color?: string | undefined;
  readonly bold?: boolean | undefined;
  readonly italic?: boolean | undefined;
  readonly underline?: boolean | undefined;
  readonly strikethrough?: boolean | undefined;
  readonly dim?: boolean | undefined;
  /** The background of the piece; without it, the one of its line. */
  readonly background?: string | undefined;
  /** The piece is a link to this address (#570): a click opens it, or it is a hyperlink of the terminal. */
  readonly url?: string | undefined;
}

/** One line of a list, as it is drawn. */
export interface ListLine {
  /** The text of the line; with `spans`, their texts joined (what is copied and selected). */
  readonly text: string;
  readonly color?: string | undefined;
  readonly bold?: boolean | undefined;
  readonly dim?: boolean | undefined;
  /** The background of the whole row, to its last cell (the message of the Producer, #570). */
  readonly background?: string | undefined;
  /** The styled pieces of the line, drawn in place of `text` while nothing is selected on it. */
  readonly spans?: readonly ListSpan[] | undefined;
}

/** The spans cut to `width` cells. */
function clipSpans(spans: readonly ListSpan[], width: number): ListSpan[] {
  const out: ListSpan[] = [];
  let left = width;
  for (const span of spans) {
    if (left <= 0) break;
    const piece = clip(span.text, left);
    if (piece !== '') out.push({ ...span, text: piece });
    left -= cellWidth(piece);
  }
  return out;
}

/** The address of the link under cell `col` of a row of spans, if there is one. */
export function linkAt(spans: readonly ListSpan[], col: number): string | undefined {
  let from = 0;
  for (const span of spans) {
    const to = from + cellWidth(span.text);
    if (col >= from && col < to) return span.url;
    from = to;
  }
  return undefined;
}

/** A short id of an address, so the pieces of one link on several rows are one hyperlink (OSC 8). */
function linkId(url: string): string {
  let hash = 0;
  for (let at = 0; at < url.length; at += 1) hash = (hash * 31 + url.charCodeAt(at)) >>> 0;
  return `ot${hash.toString(36)}`;
}

function Spans(props: {
  readonly spans: readonly ListSpan[];
  readonly background: string | undefined;
  readonly hyperlinks: boolean;
}): ReactNode {
  return props.spans.map((span, at) => (
    <Text
      key={at}
      {...paint(span.color, span.background ?? props.background)}
      bold={span.bold === true}
      italic={span.italic === true}
      underline={span.underline === true}
      strikethrough={span.strikethrough === true}
      dimColor={span.dim === true}
    >
      {props.hyperlinks && span.url !== undefined
        ? hyperlink(span.text, span.url, linkId(span.url))
        : span.text}
    </Text>
  ));
}

export interface ScrollListProps {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  /** Lines scrolled away from the anchor; `0` shows the end of the list (`bottom`) or its start (`top`). */
  readonly offset: number;
  /** `bottom` (the default) is a chat that follows its last line; `top` is a list read from its start. */
  readonly anchor?: 'top' | 'bottom' | undefined;
  /**
   * The lines of item `index` at `width`. It is asked only for the items the window touches, and
   * the answer is kept while `lines` and the width stay the same, so a long list costs what the
   * screen holds.
   */
  readonly lines: (index: number, width: number) => readonly ListLine[];
  /** Called when the list got shorter than the offset: the offset that really shows. */
  readonly onOffset?: ((offset: number) => void) | undefined;
  /** The text of the mark that tells there is more above, and below. */
  readonly marks?: { readonly above: string; readonly below: string } | undefined;
  /** A click on a piece that is a link (`ListSpan.url`) hands its address here (`ui.chat.links: click`). */
  readonly onLink?: ((url: string) => void) | undefined;
  /** The pieces that are links are drawn as hyperlinks of the terminal (`ui.chat.links: osc8`). */
  readonly hyperlinks?: boolean | undefined;
}

/** A window over a long list that is anchored at its end (the chat follows the last message). */
export function ScrollList(props: ScrollListProps): ReactNode {
  const { count, width, height, offset, lines, onOffset, onLink } = props;
  const hyperlinks = props.hyperlinks === true;
  const anchor = props.anchor ?? 'bottom';
  const marks = props.marks ?? { above: '▲', below: '▼' };
  const cache = useMemo(() => new Map<number, readonly ListLine[]>(), [lines, width]);
  const window = useMemo(() => {
    const linesOf = (index: number): readonly ListLine[] => {
      let found = cache.get(index);
      if (found === undefined) {
        found = lines(index, width);
        cache.set(index, found);
      }
      return found;
    };
    const result = scrollWindow({
      count,
      height,
      offset,
      anchor,
      heightOf: (index) => linesOf(index).length,
    });
    const rows: ListLine[] = [];
    for (const slice of result.slices) {
      rows.push(...linesOf(slice.index).slice(slice.skip, slice.skip + slice.take));
    }
    return { rows, offset: result.offset, more: result.more };
  }, [cache, count, height, offset, lines, width, anchor]);
  useEffect(() => {
    if (window.offset !== offset) onOffset?.(window.offset);
  }, [window.offset, offset, onOffset]);
  const last = window.rows.length - 1;
  // What each row shows, and what it is when copied (without the mark of "more above/below").
  const shown = window.rows.map((row, index) => {
    const plain = fit(row.text, width).trimEnd();
    const mark =
      index === 0 && window.more.above
        ? marks.above
        : index === last && window.more.below
          ? marks.below
          : '';
    return {
      plain,
      mark,
      text: mark === '' ? plain : `${fit(row.text, width - 1)}${mark}`,
    };
  });
  // The wheel scrolls the list and the drag selects inside it (N34, N36).
  const ref = useRef<DOMElement>(null);
  const { selection } = useMouseTarget(ref, {
    onWheel: (lines) => {
      onOffset?.(Math.max(0, window.offset + (anchor === 'bottom' ? -lines : lines)));
    },
    rows: () => shown.map((row) => row.plain),
    onClick:
      onLink === undefined
        ? undefined
        : (point) => {
            const spans = window.rows[point.y]?.spans;
            const url = spans === undefined ? undefined : linkAt(spans, point.x);
            if (url !== undefined) onLink(url);
          },
  });
  const range =
    selection === undefined || isEmptySelection(selection) ? undefined : selectionRange(selection);
  return (
    <Box ref={ref} flexDirection="column" width={width} height={height} overflow="hidden">
      {window.rows.map((row, index) => {
        const text = shown[index]?.text ?? '';
        const mark = shown[index]?.mark ?? '';
        const span = range === undefined ? undefined : rowSpan(range, index, width);
        if (span === undefined && row.spans !== undefined && row.spans.length > 0) {
          const room = mark === '' ? width : width - 1;
          const spans = clipSpans(row.spans, room);
          const free = room - spans.reduce((total, piece) => total + cellWidth(piece.text), 0);
          const fill = row.background !== undefined || mark !== '';
          return (
            <Text
              key={index}
              {...paint(row.color, row.background)}
              bold={row.bold === true}
              wrap="truncate"
            >
              <Spans spans={spans} background={row.background} hyperlinks={hyperlinks} />
              {fill ? `${' '.repeat(Math.max(0, free))}${mark}` : null}
            </Text>
          );
        }
        // A row with a background is drawn to its last cell, so the band is as wide as the list.
        const full = row.background !== undefined && mark === '' ? fit(row.text, width) : text;
        return (
          <Text
            key={index}
            {...paint(row.color, row.background)}
            bold={row.bold === true}
            dimColor={row.dim === true}
            wrap="truncate"
          >
            {span === undefined ? (
              full === '' ? (
                ' '
              ) : (
                full
              )
            ) : (
              <>
                {sliceCells(text, 0, span[0])}
                <Text inverse>{sliceCells(text, span[0], span[1]) || ' '}</Text>
                {sliceCells(text, span[1], width)}
              </>
            )}
          </Text>
        );
      })}
    </Box>
  );
}
