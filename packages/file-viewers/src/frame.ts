// SPDX-License-Identifier: MPL-2.0
import { escapeHtml, highlightToHtml } from './highlight.js';
import type { Language } from './kind.js';
import { renderMarkdown } from './markdown.js';

/**
 * The documents of the isolated frame, for a file outside the worktree. Each one is static: no script, no link
 * that goes anywhere, no form, and a Content-Security-Policy that allows nothing but its own style and a picture
 * handed over by a `blob:` or `data:` address. The frame itself (`SandboxFrame`) has `sandbox=""`: an opaque origin, no
 * script, no form, no navigation of the page, no plug-in, no popup.
 */

/**
 * The policy of every document of the frame. `default-src 'none'` closes everything (network included), and only a
 * picture (`img-src`) and the inline style are opened again. There is no `script-src`: no script runs, and the
 * sandbox forbids it too.
 */
export const FRAME_CSP = [
  "default-src 'none'",
  'img-src blob: data:',
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

/** The tokens of the app the frame takes (the host's `:root` tokens: `--bg`, `--panel`, `--text`...). */
export interface FrameTheme {
  bg: string;
  panel: string;
  text: string;
  muted: string;
  faint: string;
  line: string;
  accent: string;
  ok: string;
  warn: string;
  err: string;
  info: string;
  sys: string;
  mono: string;
  sans: string;
}

/** The light theme of the mockup: used when the page has no value for a token (a test, or a host with other names). */
export const FALLBACK_THEME: FrameTheme = {
  bg: '#ffffff',
  panel: '#f6f7f9',
  text: '#1c2128',
  muted: '#59636e',
  faint: '#818b98',
  line: '#d1d9e0',
  accent: '#0b57d0',
  ok: '#1a7f37',
  warn: '#9a6700',
  err: '#cf222e',
  info: '#0969da',
  sys: '#8250df',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  sans: 'system-ui, -apple-system, Segoe UI, sans-serif',
};

/** Whether a value is safe to write inside a CSS declaration: no way to close it, open a block or a comment, or call a function that fetches. */
const SAFE_VALUE = /^[#a-zA-Z0-9 ,.%()'"/_-]+$/;

function safe(value: string, fallback: string): string {
  const trimmed = value.trim();
  return trimmed !== '' &&
    SAFE_VALUE.test(trimmed) &&
    !/url\s*\(|expression\s*\(|\/\*/i.test(trimmed)
    ? trimmed
    : fallback;
}

/** The tokens of the app as they are on `element` (the theme in force: light, dark), with the fallback for what is missing. */
export function readTheme(element: Element): FrameTheme {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  const read = (name: string, fallback: string): string =>
    safe(style?.getPropertyValue(`--${name}`) ?? '', fallback);
  return {
    bg: read('bg', FALLBACK_THEME.bg),
    panel: read('panel', FALLBACK_THEME.panel),
    text: read('text', FALLBACK_THEME.text),
    muted: read('muted', FALLBACK_THEME.muted),
    faint: read('faint', FALLBACK_THEME.faint),
    line: read('line', FALLBACK_THEME.line),
    accent: read('accent', FALLBACK_THEME.accent),
    ok: read('ok', FALLBACK_THEME.ok),
    warn: read('warn', FALLBACK_THEME.warn),
    err: read('err', FALLBACK_THEME.err),
    info: read('info', FALLBACK_THEME.info),
    sys: read('sys', FALLBACK_THEME.sys),
    mono: read('mono', FALLBACK_THEME.mono),
    sans: read('sans', FALLBACK_THEME.sans),
  };
}

function styleSheet(theme: FrameTheme): string {
  const t: FrameTheme = { ...FALLBACK_THEME };
  for (const key of Object.keys(FALLBACK_THEME) as (keyof FrameTheme)[]) {
    t[key] = safe(theme[key], FALLBACK_THEME[key]);
  }
  return `
html,body{margin:0;background:${t.bg};color:${t.text};font:13px/1.5 ${t.sans}}
body{padding:0}
.fv-code{margin:0;padding:8px 0;font:12px/1.6 ${t.mono};counter-reset:fv-line;overflow:auto}
.fv-code.fv-wrap .fv-lc{white-space:pre-wrap;word-break:break-word}
.fv-line{display:flex;counter-increment:fv-line}
.fv-line::before{content:counter(fv-line);flex:none;min-width:3.5em;padding:0 12px 0 8px;text-align:right;color:${t.faint};user-select:none}
.fv-lc{white-space:pre;min-width:0}
.tok-keyword,.tok-operator.tok-keyword{color:${t.accent}}
.tok-atom,.tok-bool,.tok-number,.tok-literal{color:${t.warn}}
.tok-string,.tok-url,.tok-inserted{color:${t.ok}}
.tok-comment,.tok-meta{color:${t.faint}}
.tok-comment{font-style:italic}
.tok-typeName,.tok-className,.tok-namespace{color:${t.sys}}
.tok-propertyName,.tok-macroName,.tok-labelName{color:${t.info}}
.tok-operator,.tok-punctuation{color:${t.muted}}
.tok-link{color:${t.info};text-decoration:underline}
.tok-heading,.tok-strong{font-weight:700}
.tok-emphasis{font-style:italic}
.tok-deleted,.tok-invalid{color:${t.err}}
.fv-doc{max-width:46em;margin:0 auto;padding:16px 20px;line-height:1.6}
.fv-doc h1,.fv-doc h2{border-bottom:1px solid ${t.line};padding-bottom:.2em}
.fv-doc pre{background:${t.panel};border:1px solid ${t.line};border-radius:6px;padding:10px;overflow:auto;font:12px/1.5 ${t.mono}}
.fv-doc code{font:12px ${t.mono};background:${t.panel};padding:.1em .3em;border-radius:4px}
.fv-doc pre code{background:none;padding:0}
.fv-doc blockquote{margin:0;padding:0 1em;color:${t.muted};border-left:3px solid ${t.line}}
.fv-doc table{border-collapse:collapse}
.fv-doc th,.fv-doc td{border:1px solid ${t.line};padding:4px 8px}
.fv-doc a{color:${t.info}}
.fv-md-image{color:${t.muted};font-style:italic}
.fv-pic{display:flex;align-items:center;justify-content:center;min-height:100vh;padding:12px;box-sizing:border-box;background:repeating-conic-gradient(${t.line} 0% 25%,transparent 0% 50%) 0 0/16px 16px}
.fv-pic img{max-width:100%;max-height:calc(100vh - 24px)}
`.trim();
}

/** A whole document for the frame: the policy first, then the style, then the body (already escaped by the builders below). */
export function frameDocument(body: string, theme: FrameTheme = FALLBACK_THEME): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeHtml(FRAME_CSP)}"><meta name="referrer" content="no-referrer"><style>${styleSheet(theme)}</style></head><body>${body}</body></html>`;
}

/** A text or source file: numbered lines, with the colours of its language. */
export function textFrame(
  text: string,
  language: Language,
  theme: FrameTheme = FALLBACK_THEME,
  options: { wrap?: boolean } = {},
): string {
  const cls = options.wrap === true ? 'fv-code fv-wrap' : 'fv-code';
  return frameDocument(`<div class="${cls}">${highlightToHtml(text, language)}</div>`, theme);
}

/** A Markdown file as a page. Raw HTML in it is text, a picture is its description, and a link keeps no address (only a hint). */
export function markdownFrame(text: string, theme: FrameTheme = FALLBACK_THEME): string {
  return frameDocument(
    `<article class="fv-doc">${renderMarkdown(text, { links: 'none' })}</article>`,
    theme,
  );
}

/**
 * The bytes of a picture as a `data:` address. The frame has an opaque origin and cannot load a `blob:` address of the
 * page, so a picture reaches it as data.
 */
export function imageDataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
}

/** A picture, by an address the host made (`blob:` or `data:`). Any other address is refused: the frame has no way to load it. */
export function imageFrame(
  address: string,
  alt: string,
  theme: FrameTheme = FALLBACK_THEME,
): string {
  if (!/^(blob:|data:image\/[a-z0-9.+-]+;base64,)/i.test(address)) {
    return frameDocument('', theme);
  }
  return frameDocument(
    `<div class="fv-pic"><img src="${escapeHtml(address)}" alt="${escapeHtml(alt)}"></div>`,
    theme,
  );
}
