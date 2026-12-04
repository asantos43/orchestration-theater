// SPDX-License-Identifier: MPL-2.0
import { Lexer, type Token, type Tokens } from 'marked';
import {
  breakLine,
  breakSpans,
  cellWidth,
  clip,
  highlightLines,
  languageOfTag,
} from '@otheater/client';
import { codeListSpans } from './code-colors.js';
import type { ListLine, ListSpan } from '../layout/scroll-list.js';
import { TOKEN } from '../layout/theme.js';

/**
 * Markdown as the rows of the chat (issue #566): bold, italic, struck text, code, links, headings,
 * lists (with tasks), quotes, code blocks, rules and tables, with what a terminal can draw. The
 * parser is `marked` (its lexer only: no HTML is made, and raw HTML in the text is shown as text).
 * A single line break is a break (`breaks`), as the Director writes in a chat and not in a file.
 */

type Style = Omit<ListSpan, 'text'>;
type Row = ListSpan[];

const LEXER_OPTIONS = { gfm: true, breaks: true } as const;
const CODE_BAR = '│ ';
const QUOTE_BAR = '▎ ';
const BULLET = '• ';
const COLUMN_GAP = ' │ ';
/** Below this many cells a column of a table is not narrowed: the table becomes a list instead. */
const MIN_COLUMN = 3;

/** How the markdown is drawn: `highlight` colours the code blocks by their language (N424). */
export interface MarkdownOptions {
  readonly highlight?: boolean | undefined;
}

/** The rows of `source` at `width` cells: each with its plain text and its styled spans. */
export function markdownLines(
  source: string,
  width: number,
  options: MarkdownOptions = {},
): ListLine[] {
  const room = Math.max(1, width);
  const highlight = options.highlight ?? true;
  const rows = trimBlank(blocks(new Lexer(LEXER_OPTIONS).lex(source), room, highlight));
  return rows.length === 0 ? [{ text: '' }] : rows.map(lineOf);
}

function lineOf(row: Row): ListLine {
  const spans = merge(row);
  return { text: spans.map((span) => span.text).join(''), spans };
}

/** Joins the spans next to each other that have the same style, and drops the empty ones. */
function merge(row: Row): ListSpan[] {
  const out: ListSpan[] = [];
  for (const span of row) {
    if (span.text === '') continue;
    const last = out.at(-1);
    if (last !== undefined && sameStyle(last, span)) {
      out[out.length - 1] = { ...last, text: last.text + span.text };
    } else {
      out.push(span);
    }
  }
  return out;
}

function sameStyle(a: Style, b: Style): boolean {
  return (
    a.color === b.color &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikethrough === b.strikethrough &&
    a.dim === b.dim &&
    a.background === b.background &&
    a.url === b.url
  );
}

const isBlank = (row: Row): boolean => row.every((span) => span.text.trim() === '');

function trimBlank(rows: Row[]): Row[] {
  let start = 0;
  let end = rows.length;
  while (start < end && isBlank(rows[start] ?? [])) start += 1;
  while (end > start && isBlank(rows[end - 1] ?? [])) end -= 1;
  return rows.slice(start, end);
}

// ---- Blocks ------------------------------------------------------------------------------------

function blocks(tokens: readonly Token[], width: number, highlight: boolean): Row[] {
  const rows: Row[] = [];
  for (const token of tokens) {
    if (token.type === 'space') {
      // A blank line of the source keeps the blocks apart, once.
      if (rows.length > 0 && !isBlank(rows.at(-1) ?? [])) rows.push([]);
      continue;
    }
    rows.push(...block(token, width, highlight));
  }
  return rows;
}

function block(token: Token, width: number, highlight: boolean): Row[] {
  switch (token.type) {
    case 'paragraph':
    case 'text': {
      const inner = (token as Tokens.Paragraph | Tokens.Text).tokens;
      return wrapSpans(
        inner === undefined ? [{ text: (token as Tokens.Text).text }] : inline(inner, {}),
        width,
      );
    }
    case 'heading': {
      const heading = token as Tokens.Heading;
      return wrapSpans(inline(heading.tokens, { bold: true, color: TOKEN.accent }), width);
    }
    case 'code':
      return codeBlock(token as Tokens.Code, width, highlight);
    case 'blockquote': {
      const quote = token as Tokens.Blockquote;
      const room = Math.max(1, width - cellWidth(QUOTE_BAR));
      return blocks(quote.tokens, room, highlight).map((row) => [
        { text: QUOTE_BAR, color: TOKEN.border },
        ...row.map((span) => ({ ...span, italic: true })),
      ]);
    }
    case 'list':
      return list(token as Tokens.List, width, highlight);
    case 'table':
      return table(token as Tokens.Table, width);
    case 'hr':
      return [[{ text: '─'.repeat(width), color: TOKEN.border }]];
    case 'checkbox':
    case 'def':
      return [];
    default:
      // Raw HTML and what the parser could not name: the text as it came.
      return ('text' in token && typeof token.text === 'string' ? token.text : token.raw)
        .replace(/\n+$/, '')
        .split('\n')
        .flatMap((line) => wrapSpans([{ text: line }], width));
  }
}

/**
 * A code block behind its bar: in the colour of code, or coloured by the language of its tag with
 * `highlight` (N424) [proposta], where a token with no colour keeps the colour of code.
 */
function codeBlock(code: Tokens.Code, width: number, highlight: boolean): Row[] {
  const room = Math.max(1, width - cellWidth(CODE_BAR));
  const bar: ListSpan = { text: CODE_BAR, color: TOKEN.border };
  const head: Row[] =
    code.lang === undefined || code.lang === '' ? [] : [[bar, { text: code.lang, dim: true }]];
  const language = highlight ? languageOfTag(code.lang) : undefined;
  if (language === undefined) {
    return [
      ...head,
      ...code.text
        .split('\n')
        .flatMap((line) => breakLine(line, room))
        .map((piece): Row => [bar, { text: piece, color: TOKEN.info }]),
    ];
  }
  return [
    ...head,
    ...highlightLines(code.text, language)
      .flatMap((line) => breakSpans(line, room))
      .map((piece): Row => [bar, ...codeListSpans(piece, TOKEN.info)]),
  ];
}

function list(token: Tokens.List, width: number, highlight: boolean): Row[] {
  const start = typeof token.start === 'number' ? token.start : 1;
  const markers = token.items.map((item, at) => {
    const base = token.ordered ? `${String(start + at)}. ` : BULLET;
    return item.task ? `${base}${item.checked === true ? '☑' : '☐'} ` : base;
  });
  const markerWidth = Math.max(...markers.map(cellWidth));
  const room = Math.max(1, width - markerWidth);
  const indent = ' '.repeat(markerWidth);
  const rows: Row[] = [];
  token.items.forEach((item, at) => {
    const body = trimBlank(blocks(item.tokens, room, highlight));
    const marker = (markers[at] ?? BULLET).padEnd(markerWidth);
    (body.length === 0 ? [[]] : body).forEach((row, line) => {
      rows.push([line === 0 ? { text: marker, color: TOKEN.accent } : { text: indent }, ...row]);
    });
    if (token.loose && at < token.items.length - 1) rows.push([]);
  });
  return rows;
}

// ---- Tables ------------------------------------------------------------------------------------

function cellSpans(cell: Tokens.TableCell, header: boolean): Row {
  const spans = inline(cell.tokens, header ? { bold: true } : {});
  return spans.map((span) => ({ ...span, text: span.text.replaceAll('\n', ' ') }));
}

const rowWidth = (row: Row): number => row.reduce((total, span) => total + cellWidth(span.text), 0);

function table(token: Tokens.Table, width: number): Row[] {
  const header = token.header.map((cell) => cellSpans(cell, true));
  const body = token.rows.map((row) => row.map((cell) => cellSpans(cell, false)));
  const count = header.length;
  const gaps = cellWidth(COLUMN_GAP) * Math.max(0, count - 1);
  const widths = header.map((cell, column) =>
    Math.max(1, rowWidth(cell), ...body.map((row) => rowWidth(row[column] ?? []))),
  );
  if (gaps + MIN_COLUMN * count > width) return tableAsList(header, body, width);
  // The widest columns give up cells until the table fits.
  while (widths.reduce((a, b) => a + b, 0) + gaps > width) {
    const widest = widths.indexOf(Math.max(...widths));
    widths[widest] = Math.max(MIN_COLUMN, (widths[widest] ?? MIN_COLUMN) - 1);
  }
  const gap: ListSpan = { text: COLUMN_GAP, color: TOKEN.border };
  const line = (cells: readonly Row[]): Row =>
    widths.flatMap((cellWidthOf, column) => [
      ...(column === 0 ? [] : [gap]),
      ...pad(cells[column] ?? [], cellWidthOf, token.align[column] ?? null),
    ]);
  const rule: Row = [
    {
      text: widths.map((cellWidthOf) => '─'.repeat(cellWidthOf)).join('─┼─'),
      color: TOKEN.border,
    },
  ];
  return [line(header), rule, ...body.map(line)];
}

/** A table too wide for the chat: each row as `header: value` lines, a blank line between rows. */
function tableAsList(
  header: readonly Row[],
  body: readonly (readonly Row[])[],
  width: number,
): Row[] {
  const rows: Row[] = [];
  body.forEach((cells, at) => {
    if (at > 0) rows.push([]);
    header.forEach((title, column) => {
      rows.push(
        ...wrapSpans([...title, { text: ': ', bold: true }, ...(cells[column] ?? [])], width),
      );
    });
  });
  return rows;
}

function pad(cell: Row, width: number, align: 'left' | 'right' | 'center' | null): Row {
  const clipped = clipSpans(cell, width);
  const free = width - rowWidth(clipped);
  const left = align === 'right' ? free : align === 'center' ? Math.floor(free / 2) : 0;
  return [{ text: ' '.repeat(left) }, ...clipped, { text: ' '.repeat(free - left) }];
}

/** The spans cut to `width` cells, with an ellipsis when something was left out. */
function clipSpans(row: Row, width: number): Row {
  if (rowWidth(row) <= width) return row;
  const out: Row = [];
  let left = Math.max(0, width - 1);
  for (const span of row) {
    if (left <= 0) break;
    const piece = clip(span.text, left);
    out.push({ ...span, text: piece });
    left -= cellWidth(piece);
  }
  return [...out, { text: '…', dim: true }];
}

// ---- Inline ------------------------------------------------------------------------------------

function inline(tokens: readonly Token[], style: Style): Row {
  return tokens.flatMap((token): Row => {
    switch (token.type) {
      case 'text': {
        const text = token as Tokens.Text;
        return text.tokens === undefined
          ? [{ ...style, text: text.text }]
          : inline(text.tokens, style);
      }
      case 'escape':
        return [{ ...style, text: (token as Tokens.Escape).text }];
      case 'strong':
        return inline((token as Tokens.Strong).tokens, { ...style, bold: true });
      case 'em':
        return inline((token as Tokens.Em).tokens, { ...style, italic: true });
      case 'del':
        return inline((token as Tokens.Del).tokens, { ...style, strikethrough: true });
      case 'codespan':
        return [{ ...style, text: (token as Tokens.Codespan).text, color: TOKEN.info }];
      case 'br':
        return [{ text: '\n' }];
      case 'link': {
        const link = token as Tokens.Link;
        const url = link.href === '' ? undefined : link.href;
        const label = inline(link.tokens, {
          ...style,
          underline: true,
          color: TOKEN.accent,
          url,
        });
        const shown = label.map((span) => span.text).join('');
        // The address is shown after the label when they differ, so it is seen before it is opened
        // (#570: a click on the label or on the address opens it).
        return shown === link.href || url === undefined
          ? label
          : [
              ...label,
              { text: ' (', dim: true },
              { text: link.href, dim: true, url },
              { text: ')', dim: true },
            ];
      }
      case 'image': {
        const image = token as Tokens.Image;
        return [{ ...style, text: `[${image.text === '' ? '·' : image.text}]`, dim: true }];
      }
      case 'checkbox':
        return [];
      default:
        return [
          {
            ...style,
            text: 'text' in token && typeof token.text === 'string' ? token.text : token.raw,
          },
        ];
    }
  });
}

// ---- Wrapping ----------------------------------------------------------------------------------

type Piece = ListSpan;
type Item =
  | { readonly kind: 'word'; readonly pieces: Piece[] }
  | { readonly kind: 'space' }
  | { readonly kind: 'break' };

/** Splits the spans into words (each made of styled pieces), spaces and line breaks. */
function items(spans: Row): Item[] {
  const out: Item[] = [];
  let word: Piece[] | undefined;
  const close = (): void => {
    if (word !== undefined) out.push({ kind: 'word', pieces: word });
    word = undefined;
  };
  for (const span of spans) {
    for (const part of span.text.split(/(\n| +)/)) {
      if (part === '') continue;
      if (part === '\n') {
        close();
        out.push({ kind: 'break' });
      } else if (part.trim() === '') {
        close();
        if (out.at(-1)?.kind !== 'space') out.push({ kind: 'space' });
      } else {
        word ??= [];
        word.push({ ...span, text: part });
      }
    }
  }
  close();
  return out;
}

/** Breaks styled text into rows of at most `width` cells, at spaces where it can and inside a word where it must. */
function wrapSpans(spans: Row, width: number): Row[] {
  const rows: Row[] = [];
  let row: Row = [];
  let used = 0;
  let space = false;
  const flush = (): void => {
    rows.push(row);
    row = [];
    used = 0;
    space = false;
  };
  for (const item of items(spans)) {
    if (item.kind === 'break') {
      flush();
      continue;
    }
    if (item.kind === 'space') {
      space = used > 0;
      continue;
    }
    const size = rowWidth(item.pieces);
    if (used > 0 && used + (space ? 1 : 0) + size > width) flush();
    if (used > 0 && space) {
      row.push({ text: ' ' });
      used += 1;
    }
    space = false;
    for (const piece of item.pieces) {
      let rest = piece.text;
      while (rest !== '') {
        if (used >= width) flush();
        const head = clip(rest, width - used) || rest.slice(0, 1);
        row.push({ ...piece, text: head });
        used += cellWidth(head);
        rest = rest.slice(head.length);
      }
    }
  }
  flush();
  return rows;
}
