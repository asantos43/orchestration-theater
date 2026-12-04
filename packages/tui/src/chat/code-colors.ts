// SPDX-License-Identifier: MPL-2.0
import type { CodeSpan } from '@otheater/client';
import type { ListSpan } from '../layout/scroll-list.js';
import { TOKEN } from '../layout/theme.js';

/**
 * The syntax colours of the chat in the TUI (`ui.chat.highlight`, issue #570, N424) [proposta]: the
 * classes of Lezer's `classHighlighter` (`tok-keyword`, `tok-string`...) as roles of the theme, the
 * same pairs the web's code viewer uses. A class with no colour here (operators, punctuation,
 * names) is drawn in the colour of its line.
 */
const CLASS_COLOR: Readonly<Record<string, string>> = {
  'tok-keyword': TOKEN.accent,
  'tok-atom': TOKEN.warn,
  'tok-bool': TOKEN.warn,
  'tok-number': TOKEN.warn,
  'tok-literal': TOKEN.warn,
  'tok-string': TOKEN.ok,
  'tok-string2': TOKEN.ok,
  'tok-url': TOKEN.ok,
  'tok-inserted': TOKEN.ok,
  'tok-comment': TOKEN.dim,
  'tok-meta': TOKEN.dim,
  'tok-typeName': TOKEN.sys,
  'tok-className': TOKEN.sys,
  'tok-namespace': TOKEN.sys,
  'tok-propertyName': TOKEN.info,
  'tok-macroName': TOKEN.info,
  'tok-labelName': TOKEN.info,
  'tok-deleted': TOKEN.error,
  'tok-invalid': TOKEN.error,
};

/** The colour of a token by its classes (the first that has one), or `undefined`. */
export function tokenColor(classes: string): string | undefined {
  if (classes === '') return undefined;
  for (const name of classes.split(' ')) {
    const color = CLASS_COLOR[name];
    if (color !== undefined) return color;
  }
  return undefined;
}

/** Spans of code as spans of a row: a token with a colour in it, the others in `base`. */
export function codeListSpans(spans: readonly CodeSpan[], base: string | undefined): ListSpan[] {
  return spans.map((span) => {
    const color = tokenColor(span.classes) ?? base;
    const italic = span.classes.split(' ').includes('tok-comment');
    return {
      text: span.text,
      ...(color === undefined ? {} : { color }),
      ...(italic ? { italic: true } : {}),
    };
  });
}
