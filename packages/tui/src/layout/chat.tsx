// SPDX-License-Identifier: MPL-2.0
import { Box, type DOMElement } from 'ink';
import { useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from './themed-text.js';
import { useMouseTarget, type DragInfo } from '../mouse/index.js';
import { edgeMargin, frameInner, useDensity } from './density-context.js';
import { Frame } from './frame.js';
import { ScrollList, type ListLine } from './scroll-list.js';
import {
  breakLine,
  breakSpans,
  wrapText,
  type ChatColorsMode,
  type CodeSpan,
  type ChatLinksMode,
  type ChatMarkdownMode,
  type TurnRow,
  type TurnRowTone,
} from '@otheater/client';
import { markdownLines } from '../chat/markdown.js';
import { chatColors } from '../chat/chat-colors.js';
import { codeListSpans } from '../chat/code-colors.js';
import { TOKEN } from './theme.js';

/** A line under the output of a command: how it ended, what was left out, what became of it. */
export interface ChatTerminalNote {
  readonly text: string;
  readonly tone: 'ok' | 'warn' | 'error' | 'dim';
}

/**
 * A `!` command as a block (P18): the command, its output as the `terminal_snippet` holds it and a
 * few notes. `ChatMessage.text` has the same things as plain text, for what is not drawn as a block.
 */
export interface ChatTerminal {
  readonly header: string;
  readonly output: readonly string[];
  readonly notes: readonly ChatTerminalNote[];
}

/** One message of the chat as the layout draws it; `chat/lines.ts` makes them from the chat state. */
export interface ChatMessage {
  readonly id: string;
  readonly who: 'you' | 'director' | 'system';
  /** `09:12`. */
  readonly at: string;
  readonly text: string;
  /** The message is a `!` command: drawn as a block, not as wrapped text. */
  readonly terminal?: ChatTerminal | undefined;
  /** The message is a live turn of the Director (#570): drawn as rows, not as wrapped text. */
  readonly turn?: readonly TurnRow[] | undefined;
  /** The footer of the reply that closed a turn (#570): duration, time, tokens and cost. */
  readonly footer?: string | undefined;
}

export interface ChatProps {
  readonly width: number;
  readonly height: number;
  readonly focused: boolean;
  /** The border has the focus (Tab, then the arrows). */
  readonly edgeFocused: boolean;
  /** The handle of the border is drawn: there is a panel beside the chat. */
  readonly resizable: boolean;
  /** Bottom label of the frame (`◂ 56 col ▸ ^←/^→`), when the width can be changed. */
  readonly widthLabel: string | undefined;
  readonly title: string;
  readonly stateLine: string;
  readonly messages: readonly ChatMessage[];
  /** What the chat says while it has no message; without it, "Nothing said yet." */
  readonly empty?: string | undefined;
  readonly offset: number;
  readonly onOffset: (offset: number) => void;
  /** The border is dragged with the mouse (N34): the same width action as the keys of the border. */
  readonly onResizeDrag?: ((drag: DragInfo) => void) | undefined;
  /** The chat is pressed with the mouse: it takes the focus. */
  readonly onFocus?: (() => void) | undefined;
  readonly input: ReactNode;
  /** Rows the input region takes (the text box, the decision card, the suggestions). */
  readonly inputRows?: number | undefined;
  /** [P22d] A block drawn between the top separator and the messages (the Actors of the turn). */
  readonly header?: ReactNode;
  /** Rows the `header` takes; the messages have that much less room. */
  readonly headerRows?: number | undefined;
  /** `ui.chat.markdown` (issue #566): which messages are drawn as markdown; `director` when absent. */
  readonly markdown?: ChatMarkdownMode | undefined;
  /** `ui.chat.colors` (issue #570, N422); `auto` when absent. */
  readonly colors?: ChatColorsMode | undefined;
  /** `ui.chat.highlight` (issue #570, N424): the code blocks coloured by language; on when absent. */
  readonly highlight?: boolean | undefined;
  /** `ui.chat.links` (issue #570, N422): `click` hands the address of a clicked link to `onLink`. */
  readonly links?: ChatLinksMode | undefined;
  readonly onLink?: ((url: string) => void) | undefined;
}

/** Whether a message of `who` is drawn as markdown under `mode` (the system lines never are). */
export function isMarkdown(mode: ChatMarkdownMode, who: ChatMessage['who']): boolean {
  return mode === 'all' ? who !== 'system' : mode === 'director' && who === 'director';
}

/** Rows of the input region when nothing is open: the text box of one line, and its status line. */
export const INPUT_ROWS = 2;

const NOTE_COLOR: Readonly<Record<ChatTerminalNote['tone'], string | undefined>> = {
  ok: TOKEN.ok,
  warn: TOKEN.warn,
  error: TOKEN.error,
  dim: undefined,
};

/** The rows of a `!` command: its line, the output behind a bar on its own background, then the notes. */
export function terminalLines(terminal: ChatTerminal, width: number): readonly ListLine[] {
  const bar = '│ ';
  const room = Math.max(1, width - bar.length);
  return [
    ...wrapText(terminal.header, width).map((text) => ({ text, bold: true, color: TOKEN.accent })),
    ...terminal.output.flatMap((line) =>
      breakLine(line, room).map((text) => ({
        text: `${bar}${text}`,
        background: TOKEN.codeBackground,
      })),
    ),
    ...terminal.notes.flatMap((note) =>
      wrapText(note.text, width).map((text) => ({
        text,
        color: NOTE_COLOR[note.tone],
        dim: note.tone === 'dim',
      })),
    ),
  ];
}

/** The mark of a row by its state (#570): green done, red failed, yellow running or waiting [proposta]. */
const TURN_COLOR: Readonly<Record<TurnRowTone, string | undefined>> = {
  ok: TOKEN.ok,
  run: TOKEN.warn,
  fail: TOKEN.error,
  wait: TOKEN.warn,
  dim: TOKEN.dim,
  plain: undefined,
  // A diff (N423): added green, removed red, the `@@` heads in the accent [proposta].
  add: TOKEN.ok,
  del: TOKEN.error,
  hunk: TOKEN.accent,
};

/**
 * The rows of a live turn of the Director (#570): each row behind its mark, indented by its depth,
 * the lines that wrap aligned under the text. The text rows are the reply as it streams.
 */
export function turnLines(rows: readonly TurnRow[], width: number): readonly ListLine[] {
  return rows.flatMap((row) => {
    const lead = `${'  '.repeat(row.depth)}${row.mark === '' ? '' : `${row.mark} `}`;
    const room = Math.max(1, width - lead.length);
    const color = TURN_COLOR[row.tone];
    if (row.code !== undefined) return codeRowLines(row, row.code, lead, room, color);
    return row.text.split('\n').flatMap((part, partAt) =>
      (row.verbatim === true ? breakLine(part, room) : wrapText(part, room)).map((text, at) => ({
        text: `${partAt === 0 && at === 0 ? lead : ' '.repeat(lead.length)}${text}`,
        color,
      })),
    );
  });
}

/**
 * A diff line with its syntax colours (N424): its mark (`+`, `-`, space) in the colour of the line,
 * then the code by its tokens, a token with no colour in the colour of the line; broken where the
 * width ends, keeping every space.
 */
function codeRowLines(
  row: TurnRow,
  code: readonly CodeSpan[],
  lead: string,
  room: number,
  color: string | undefined,
): readonly ListLine[] {
  const mark = Array.from(row.text)[0] ?? '';
  const spans = [{ text: mark, classes: '' }, ...code];
  return breakSpans(spans, room).map((piece, at) => {
    const pieces = codeListSpans(piece, color);
    const head = at === 0 ? lead : ' '.repeat(lead.length);
    const all = [{ text: head }, ...pieces];
    return { text: all.map((span) => span.text).join(''), color, spans: all };
  });
}

const WHO_COLOR: Readonly<Record<ChatMessage['who'], string>> = {
  you: TOKEN.you,
  director: TOKEN.accent,
  system: TOKEN.sys,
};

/** Rows left to the messages in a chat of `height` rows. */
export function chatMessageRows(
  height: number,
  inputRows: number = INPUT_ROWS,
  headerRows = 0,
): number {
  return Math.max(0, height - 6 - inputRows - headerRows);
}

/** The chat in full height: title, state, the messages (a window over the list), and the input. */
export function Chat(props: ChatProps): ReactNode {
  const { t } = useTranslation();
  const { pad } = useDensity();
  const inner = Math.max(1, frameInner(props.width, pad));
  const rows = chatMessageRows(props.height, props.inputRows, props.headerRows ?? 0);
  const { messages } = props;
  const markdown = props.markdown ?? 'director';
  const colors = props.colors ?? 'auto';
  const highlight = props.highlight ?? true;
  const lines = useMemo(
    () =>
      (index: number, width: number): readonly ListLine[] => {
        const message = messages[index];
        if (message === undefined) return [{ text: '' }];
        const body: readonly ListLine[] = [
          {
            text: `${t(`layout.chat.who.${message.who}`)} · ${message.at}`,
            color: WHO_COLOR[message.who],
            bold: true,
          },
          ...(message.terminal !== undefined
            ? terminalLines(message.terminal, width)
            : message.turn !== undefined
              ? turnLines(message.turn, width)
              : isMarkdown(markdown, message.who)
                ? markdownLines(message.text, width, { highlight })
                : wrapText(message.text, width).map((text) => ({ text }))),
          ...(message.footer === undefined
            ? []
            : wrapText(message.footer, width).map((text) => ({ text, color: TOKEN.dim }))),
        ];
        // The message of the Producer on its own background, apart from the replies (#570).
        const banded =
          message.who === 'you'
            ? body.map((line) => ({ ...line, background: TOKEN.youBackground }))
            : body;
        return [...chatColors(banded, colors), { text: '' }];
      },
    [messages, t, markdown, colors, highlight],
  );
  // The right border is what the mouse drags to widen or narrow the chat.
  const edgeRef = useRef<DOMElement>(null);
  useMouseTarget(
    edgeRef,
    { onDrag: props.onResizeDrag },
    { enabled: props.resizable && props.onResizeDrag !== undefined },
  );
  const handleRows = Math.min(6, Math.max(0, props.height - 2));
  return (
    <Frame
      width={props.width}
      height={props.height}
      active={props.focused}
      title={t('layout.chat.title')}
      bottomLabel={props.widthLabel}
      edgeRef={edgeRef}
      pad={pad}
      onPress={props.onFocus}
      handle={
        props.resizable
          ? {
              from: Math.max(0, Math.floor((props.height - 2 - handleRows) / 2)),
              rows: handleRows,
              active: props.edgeFocused,
            }
          : undefined
      }
    >
      <Text bold wrap="truncate">
        {props.title}
      </Text>
      <Text dimColor wrap="truncate">
        {props.stateLine}
      </Text>
      <Box {...edgeMargin(pad)}>
        <Text color={TOKEN.border} wrap="truncate">
          {'─'.repeat(inner + 2 * pad)}
        </Text>
      </Box>
      {props.header}
      {messages.length === 0 ? (
        <Box height={rows} flexDirection="column">
          <Text dimColor wrap="truncate">
            {props.empty ?? t('layout.chat.empty')}
          </Text>
        </Box>
      ) : (
        <ScrollList
          count={messages.length}
          width={inner}
          height={rows}
          offset={props.offset}
          lines={lines}
          onOffset={props.onOffset}
          onLink={props.links === 'click' ? props.onLink : undefined}
          hyperlinks={props.links === 'osc8'}
        />
      )}
      <Box {...edgeMargin(pad)}>
        <Text color={TOKEN.border} wrap="truncate">
          {'─'.repeat(inner + 2 * pad)}
        </Text>
      </Box>
      {props.input}
    </Frame>
  );
}
