// SPDX-License-Identifier: MPL-2.0
import type { ChatColorsMode } from '@otheater/client';
import type { ListLine, ListSpan } from '../layout/scroll-list.js';
import { TOKEN } from '../layout/theme.js';

/**
 * The colours of the chat (`ui.chat.colors`, issue #570, N422) [proposta]. `auto` leaves the rows as
 * they are made, in the colours of `ui.theme`. `mono` takes out every colour and background, so
 * what tells the pieces apart is bold, italic and underline. `high-contrast` keeps the colours but
 * drops the faded text (the SGR `dim` and the role `dim` become the strong text) and draws the
 * backgrounds in the stronger ones of the theme.
 */

/** In `high-contrast`, the role a faded or weak role is drawn with. */
const STRONGER: Readonly<Record<string, string>> = {
  [TOKEN.dim]: TOKEN.strong,
  [TOKEN.hint]: TOKEN.strong,
  [TOKEN.border]: TOKEN.text,
  [TOKEN.youBackground]: TOKEN.selected,
  [TOKEN.codeBackground]: TOKEN.keyBackground,
};

/** One colour (a text colour or a background) under `mode`; `undefined` is "not painted". */
export function chatColor(mode: ChatColorsMode, color: string | undefined): string | undefined {
  if (color === undefined || mode === 'auto') return color;
  if (mode === 'mono') return undefined;
  return STRONGER[color] ?? color;
}

function styled<T extends ListSpan | ListLine>(mode: ChatColorsMode, piece: T): T {
  const color = chatColor(mode, piece.color);
  const background = chatColor(mode, piece.background);
  const rest: Record<string, unknown> = { ...piece };
  delete rest.color;
  delete rest.background;
  return {
    ...rest,
    ...(color === undefined ? {} : { color }),
    ...(background === undefined ? {} : { background }),
    ...(mode === 'high-contrast' && piece.dim === true ? { dim: false } : {}),
  } as T;
}

/** The rows of a message under `mode` (`auto` returns them as they are). */
export function chatColors(lines: readonly ListLine[], mode: ChatColorsMode): readonly ListLine[] {
  if (mode === 'auto') return lines;
  return lines.map((line) => {
    const next = styled(mode, line);
    return line.spans === undefined
      ? next
      : { ...next, spans: line.spans.map((span) => styled(mode, span)) };
  });
}
