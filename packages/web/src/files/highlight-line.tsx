// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';

/*
 * The line highlighter of the mockup's example screen (docs/framework-ideas/mockup/app.html,
 * `hi`): a regex that tells comments, strings, keywords and numbers, drawn with the `sx-*` classes.
 * Only the `sample` data mode uses it; the real files go through `@otheater/file-viewers`
 * (CodeMirror), which is the highlighter of the product.
 */

const TOKEN =
  /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|\b(export|class|const|let|async|await|return|import|from|private|constructor|new|interface|static|describe|it|expect)\b|\b(\d+)\b/g;

export function highlightLine(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(TOKEN)) {
    const at = match.index;
    if (at > last) out.push(line.slice(last, at));
    const [text, comment, string, keyword] = match;
    const className =
      comment !== undefined
        ? 'sx-c'
        : string !== undefined
          ? 'sx-s'
          : keyword !== undefined
            ? 'sx-k'
            : 'sx-n';
    out.push(
      <span key={at} className={className}>
        {text}
      </span>,
    );
    last = at + text.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}
