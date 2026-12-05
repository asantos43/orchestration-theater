// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/markdown.ts 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: the parser is `marked` (MIT, no dependencies) and not `markdown-it` (whose `argparse` is PSF-2.0, outside the
// license policy for a bundled package); a second renderer (`links: 'none'`) for the isolated frame, where a link keeps no
// address at all.
import { Marked, type Tokens } from 'marked';
import { escapeHtml } from './highlight.js';

/**
 * Markdown to HTML for the formatted view. A file is not to be trusted, so: raw HTML in it is shown as text, a link keeps
 * its address only when it is a web address or a mail address (never `javascript:`, `file:` or a path), and a picture is
 * not loaded (nothing leaves the computer, and a path in the file is not one the page can reach): its description is shown
 * in its place.
 */
function make(links: 'safe' | 'none', breaks: boolean, highlight?: CodeHighlight): Marked {
  return new Marked({
    gfm: true,
    breaks,
    renderer: {
      code: (token: Tokens.Code): string | false => {
        const html = highlight?.(token.text, token.lang);
        if (html === undefined) return false;
        const lang = (token.lang ?? '').trim().split(/\s/)[0] ?? '';
        const attr = lang === '' ? '' : ` class="language-${escapeHtml(lang)}"`;
        // The same shape as the parser's own block, with its last line break.
        return `<pre><code${attr}>${html}\n</code></pre>\n`;
      },
      html: (token: Tokens.HTML | Tokens.Tag): string => escapeHtml(token.text),
      image: (token: Tokens.Image): string => {
        const alt = escapeHtml(unescapeHtml(token.text));
        return `<span class="fv-md-image">${alt === '' ? '·' : alt}</span>`;
      },
      link(token: Tokens.Link): string {
        const inner = this.parser.parseInline(token.tokens);
        const href = token.href;
        if (DANGEROUS_LINK.test(href)) return inner;
        if (links === 'safe' && SAFE_LINK.test(href))
          return `<a href="${escapeHtml(href)}">${inner}</a>`;
        // The address is kept as a hint (a tooltip), never as a link: nothing in the frame can be followed.
        return links === 'none' && href !== ''
          ? `<a title="${escapeHtml(href)}">${inner}</a>`
          : `<a>${inner}</a>`;
      },
    },
  });
}

const SAFE_LINK = /^(https?:|mailto:)/i;
/** The addresses that are never made a link, not even a link with no address: the text stays, alone. */
const DANGEROUS_LINK = /^\s*(javascript|vbscript|file|data):/i;

/** The text of a picture comes escaped from the parser; it is escaped once, by us. */
function unescapeHtml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

/**
 * The HTML of the code of a code block, already escaped (with its `<span class="tok-…">`), or
 * `undefined` to leave the block as the parser makes it (issue #570, N424).
 */
export type CodeHighlight = (code: string, lang: string | undefined) => string | undefined;

const renderers = new Map<string, Marked>();
const highlighted = new WeakMap<CodeHighlight, Map<string, Marked>>();

/**
 * The HTML of a Markdown text. `links: 'safe'` (the default) keeps web and mail addresses; `'none'` keeps none.
 * `breaks: true` makes a single line break a break (a message of a chat, issue #566); a file keeps the rule of Markdown.
 * `highlight` colours the code blocks (the chat, N424).
 */
export function renderMarkdown(
  text: string,
  options: { links?: 'safe' | 'none'; breaks?: boolean; highlight?: CodeHighlight } = {},
): string {
  const links = options.links === 'none' ? 'none' : 'safe';
  const breaks = options.breaks === true;
  const key = `${links}|${String(breaks)}`;
  const { highlight } = options;
  let cache = renderers;
  if (highlight !== undefined) {
    cache = highlighted.get(highlight) ?? new Map<string, Marked>();
    highlighted.set(highlight, cache);
  }
  let renderer = cache.get(key);
  if (renderer === undefined) {
    renderer = make(links, breaks, highlight);
    cache.set(key, renderer);
  }
  return renderer.parse(text, { async: false });
}

/** Whether an address of a link is one the host may be asked to open (web or mail). */
export const isSafeLink = (href: string): boolean => SAFE_LINK.test(href);
