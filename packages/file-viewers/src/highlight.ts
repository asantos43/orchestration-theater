// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/codeTheme.ts 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: the language table is kept (minus SCSS, Sass and Less), but the colours are CSS classes (`tok-*`,
// from `classHighlighter`) styled by styles.css with the tokens of the app, instead of the `--wsnp-*` and
// `--vscode-*` variables; the editable extensions (editor, history, find) are gone; `highlightToHtml` is new, for the
// isolated frame, which has no editor.
import { cpp } from '@codemirror/lang-cpp';
import { css } from '@codemirror/lang-css';
import { go } from '@codemirror/lang-go';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { php } from '@codemirror/lang-php';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { StreamLanguage, type Language as CMLanguage } from '@codemirror/language';
import { clojure } from '@codemirror/legacy-modes/mode/clojure';
import { cmake } from '@codemirror/legacy-modes/mode/cmake';
import { csharp, dart, kotlin, scala } from '@codemirror/legacy-modes/mode/clike';
import { diff } from '@codemirror/legacy-modes/mode/diff';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { erlang } from '@codemirror/legacy-modes/mode/erlang';
import { groovy } from '@codemirror/legacy-modes/mode/groovy';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { julia } from '@codemirror/legacy-modes/mode/julia';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { pascal } from '@codemirror/legacy-modes/mode/pascal';
import { perl } from '@codemirror/legacy-modes/mode/perl';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { protobuf } from '@codemirror/legacy-modes/mode/protobuf';
import { r } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import type { Extension } from '@codemirror/state';
import type { Language } from './kind.js';

/** What a language gives: the extension for the editor, and the parser for `highlightToHtml`. */
export interface LanguageSource {
  language: CMLanguage;
  extension: Extension;
}

const stream = (parser: Parameters<typeof StreamLanguage.define>[0]): LanguageSource => {
  const language = StreamLanguage.define(parser);
  return { language, extension: language };
};
const support = (s: { language: CMLanguage; extension: Extension }): LanguageSource => ({
  language: s.language,
  extension: s.extension,
});

const languages: Record<Exclude<Language, 'plain'>, () => LanguageSource> = {
  json: () => support(json()),
  html: () => support(html()),
  css: () => support(css()),
  javascript: () => support(javascript()),
  typescript: () => support(javascript({ typescript: true })),
  jsx: () => support(javascript({ jsx: true })),
  tsx: () => support(javascript({ jsx: true, typescript: true })),
  xml: () => support(xml()),
  markdown: () => support(markdown()),
  yaml: () => support(yaml()),
  python: () => support(python()),
  c: () => support(cpp()),
  cpp: () => support(cpp()),
  java: () => support(java()),
  rust: () => support(rust()),
  go: () => support(go()),
  php: () => support(php()),
  sql: () => support(sql()),
  // The languages CodeMirror has no parser of its own for come from its stream modes.
  kotlin: () => stream(kotlin),
  scala: () => stream(scala),
  csharp: () => stream(csharp),
  dart: () => stream(dart),
  swift: () => stream(swift),
  ruby: () => stream(ruby),
  perl: () => stream(perl),
  lua: () => stream(lua),
  r: () => stream(r),
  groovy: () => stream(groovy),
  haskell: () => stream(haskell),
  julia: () => stream(julia),
  clojure: () => stream(clojure),
  erlang: () => stream(erlang),
  shell: () => stream(shell),
  powershell: () => stream(powerShell),
  toml: () => stream(toml),
  properties: () => stream(properties),
  dockerfile: () => stream(dockerFile),
  cmake: () => stream(cmake),
  diff: () => stream(diff),
  protobuf: () => stream(protobuf),
  pascal: () => stream(pascal),
};

const cache = new Map<Language, LanguageSource>();

/** The language of a file as CodeMirror knows it, or `null` for plain text. Made once and kept. */
export function languageSource(language: Language): LanguageSource | null {
  if (language === 'plain') return null;
  let made = cache.get(language);
  if (made === undefined) {
    made = languages[language]();
    cache.set(language, made);
  }
  return made;
}

/** The extension of an editor for `language` (an empty one for plain text). */
export const languageExtension = (language: Language): Extension =>
  languageSource(language)?.extension ?? [];

/** The classes `highlightCode` and the editor give the tokens: `tok-keyword`, `tok-string`... (styles.css). */
export { classHighlighter };

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for HTML, in content and in attributes. */
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/**
 * The text as numbered lines of HTML, with the tokens in `tok-*` spans. It is static markup, with no script and no
 * link, for the isolated frame (the editor is not used there). Anything the parser cannot read comes out as plain
 * escaped text.
 */
export function highlightToHtml(text: string, language: Language): string {
  const source = languageSource(language);
  const lines: string[] = [];
  let current = '';
  const putText = (chunk: string, classes: string): void => {
    const escaped = escapeHtml(chunk);
    current += classes === '' ? escaped : `<span class="${escapeHtml(classes)}">${escaped}</span>`;
  };
  const putBreak = (): void => {
    lines.push(current);
    current = '';
  };
  if (source === null) {
    const parts = text.split(/\r\n|\r|\n/);
    for (const part of parts) lines.push(escapeHtml(part));
  } else {
    try {
      const tree = source.language.parser.parse(text);
      highlightCode(text, tree, classHighlighter, putText, putBreak);
      lines.push(current);
    } catch {
      lines.length = 0;
      for (const part of text.split(/\r\n|\r|\n/)) lines.push(escapeHtml(part));
    }
  }
  return lines
    .map((line) => `<div class="fv-line"><span class="fv-lc">${line}</span></div>`)
    .join('');
}
