// SPDX-License-Identifier: MPL-2.0
import { cellWidth, clip } from '@otheater/client';
import { Box } from 'ink';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from '../layout/themed-text.js';
import { TOKEN, type TokenName } from '../layout/palette.js';

/**
 * The lines the layout variants of the mockup (N403) draw, as data: each line is a list of
 * segments with a role of colour. The models build them (and the tests compare their text with the
 * grid of the mockup, `docs/framework-ideas/mockup/tui-render.cjs`); `StyledLines` paints them.
 */

export interface Seg {
  readonly text: string;
  /** The role of the colour (`TOKEN` name); no role is the text of the screen. */
  readonly tone?: TokenName | undefined;
  readonly bold?: boolean | undefined;
  readonly dim?: boolean | undefined;
}

export type Line = readonly Seg[];

/** The translator the models take: the `t` of i18next, or any function with this shape. */
export type Say = (key: string, params?: Record<string, unknown>) => string;

/** The translator of the screen as a `Say` (stable while the language does not change). */
export function useSay(): Say {
  const { t } = useTranslation();
  return useCallback<Say>((key, params) => (params === undefined ? t(key) : t(key, params)), [t]);
}

export function seg(text: string, tone?: TokenName, extra?: Pick<Seg, 'bold' | 'dim'>): Seg {
  return { text, tone, ...extra };
}

export function lineText(line: Line): string {
  return line.map((part) => part.text).join('');
}

export function lineWidth(line: Line): number {
  return cellWidth(lineText(line));
}

/** The line cut to `width` cells (never wider), keeping the roles of what stays. */
export function clipLine(line: Line, width: number): Line {
  const out: Seg[] = [];
  let left = width;
  for (const part of line) {
    if (left <= 0) break;
    const size = cellWidth(part.text);
    if (size <= left) {
      out.push(part);
      left -= size;
    } else {
      out.push({ ...part, text: clip(part.text, left) });
      left = 0;
    }
  }
  return out;
}

/** The line in exactly `width` cells: cut when longer, padded on the right when shorter. */
export function fitLine(line: Line, width: number): Line {
  const cut = clipLine(line, width);
  const pad = width - lineWidth(cut);
  return pad > 0 ? [...cut, { text: ' '.repeat(pad) }] : cut;
}

/** `left` and `right` in one line of `width` cells, the `right` against the edge (cut `left` if needed). */
export function spread(left: Line, right: Line, width: number): Line {
  const rightWidth = lineWidth(right);
  if (rightWidth >= width) return clipLine(right, width);
  const room = Math.max(0, width - rightWidth - 1);
  const head = clipLine(left, room);
  const gap = width - lineWidth(head) - rightWidth;
  return [...head, { text: ' '.repeat(gap) }, ...right];
}

/** A frame of the mockup's shape (`╭─ title ──╮`, `│ … │`, `╰──╯`) around `inner`, `width` cells wide. */
export function frameLines(
  title: Line,
  inner: readonly Line[],
  width: number,
  tone: TokenName = 'border',
): Line[] {
  const border = (text: string): Seg => ({ text, tone });
  const room = Math.max(0, width - 2);
  const head = clipLine(title, Math.max(0, room - 3));
  const dashes = Math.max(0, room - 3 - lineWidth(head));
  const top: Line = [border('╭─ '), ...head, border(` ${'─'.repeat(dashes)}╮`)];
  const rows = inner.map((line): Line => [
    border('│ '),
    ...fitLine(line, Math.max(0, room - 2)),
    border(' │'),
  ]);
  return [fitLine(top, width), ...rows, [border(`╰${'─'.repeat(room)}╯`)]];
}

/** The lines on the screen, one `Text` per line. */
export function StyledLines(props: { readonly lines: readonly Line[] }): ReactNode {
  return (
    <Box flexDirection="column">
      {props.lines.map((line, index) => (
        <Text key={index} wrap="truncate">
          {line.length === 0
            ? ' '
            : line.map((part, at) => (
                <Text
                  key={at}
                  {...(part.tone === undefined ? {} : { color: TOKEN[part.tone] })}
                  {...(part.bold === true ? { bold: true } : {})}
                  {...(part.dim === true ? { dimColor: true } : {})}
                >
                  {part.text}
                </Text>
              ))}
        </Text>
      ))}
    </Box>
  );
}
