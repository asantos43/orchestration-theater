// SPDX-License-Identifier: MPL-2.0
import type { Parser } from '@lezer/common';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import { parser as cpp } from '@lezer/cpp';
import { parser as css } from '@lezer/css';
import { parser as go } from '@lezer/go';
import { parser as html } from '@lezer/html';
import { parser as java } from '@lezer/java';
import { parser as javascript } from '@lezer/javascript';
import { parser as json } from '@lezer/json';
import { parser as markdown } from '@lezer/markdown';
import { parser as php } from '@lezer/php';
import { parser as python } from '@lezer/python';
import { parser as rust } from '@lezer/rust';
import { parser as xml } from '@lezer/xml';
import { parser as yaml } from '@lezer/yaml';
import { cellWidth, clip } from '../layout/text.js';

/**
 * Syntax colours for the chat (issue #570, part 5, N424) [proposta]: the code blocks of the
 * Director's markdown and the lines of a diff, in the TUI and in the web. The parsers are Lezer's
 * own (the grammars the web's code viewer uses through CodeMirror), with no editor around them,
 * so the TUI can use them too. A token comes with the classes of `classHighlighter` (`tok-keyword`,
 * `tok-string`...): the web styles them, the TUI turns them into colours of its theme.
 */

/** A piece of a line: its text and its classes (`''` when it has none). */
export interface CodeSpan {
  readonly text: string;
  readonly classes: string;
}

/** The languages the chat colours [proposta]: those Lezer has a grammar for. */
export const CODE_LANGUAGES = [
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'css',
  'html',
  'xml',
  'yaml',
  'markdown',
  'python',
  'rust',
  'go',
  'java',
  'cpp',
  'php',
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

const made = new Map<CodeLanguage, Parser>();

function parserOf(language: CodeLanguage): Parser {
  let parser = made.get(language);
  if (parser !== undefined) return parser;
  switch (language) {
    case 'javascript':
      parser = javascript;
      break;
    case 'typescript':
      parser = javascript.configure({ dialect: 'ts' });
      break;
    case 'jsx':
      parser = javascript.configure({ dialect: 'jsx' });
      break;
    case 'tsx':
      parser = javascript.configure({ dialect: 'jsx ts' });
      break;
    case 'json':
      parser = json;
      break;
    case 'css':
      parser = css;
      break;
    case 'html':
      parser = html;
      break;
    case 'xml':
      parser = xml;
      break;
    case 'yaml':
      parser = yaml;
      break;
    case 'markdown':
      parser = markdown;
      break;
    case 'python':
      parser = python;
      break;
    case 'rust':
      parser = rust;
      break;
    case 'go':
      parser = go;
      break;
    case 'java':
      parser = java;
      break;
    case 'cpp':
      parser = cpp;
      break;
    case 'php':
      parser = php;
      break;
  }
  made.set(language, parser);
  return parser;
}

/** The names and extensions that mean each language (the tag of a code block, the end of a path). */
const ALIASES: Readonly<Record<string, CodeLanguage>> = {
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  jsx: 'jsx',
  tsx: 'tsx',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  python: 'python',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  java: 'java',
  c: 'cpp',
  h: 'cpp',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  'c++': 'cpp',
  php: 'php',
};

/** The language of the tag of a code block (`ts`, `Python`), or `undefined`. */
export function languageOfTag(tag: string | undefined): CodeLanguage | undefined {
  if (tag === undefined) return undefined;
  const name = tag.trim().split(/\s/)[0]?.toLowerCase() ?? '';
  return ALIASES[name];
}

/** The language of a file by its extension, or `undefined`. */
export function languageOfPath(path: string): CodeLanguage | undefined {
  const base = path.split(/[\\/]/).at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? undefined : ALIASES[base.slice(dot + 1).toLowerCase()];
}

/** Past this many characters a text is not coloured: it is shown as it is. */
export const MAX_HIGHLIGHT = 64 * 1024;

const plainLines = (text: string): CodeSpan[][] =>
  text.split('\n').map((line) => (line === '' ? [] : [{ text: line, classes: '' }]));

/**
 * The lines of `text` as coloured spans, one list per line (as many as `text.split('\n')`). With no
 * language, past {@link MAX_HIGHLIGHT}, or when the parser fails, the lines come with no class.
 */
export function highlightLines(text: string, language: CodeLanguage | undefined): CodeSpan[][] {
  if (language === undefined || text.length > MAX_HIGHLIGHT) return plainLines(text);
  try {
    const tree = parserOf(language).parse(text);
    const lines: CodeSpan[][] = [[]];
    highlightCode(
      text,
      tree,
      classHighlighter,
      (chunk, classes) => {
        lines.at(-1)?.push({ text: chunk, classes });
      },
      () => {
        lines.push([]);
      },
    );
    return lines;
  } catch {
    return plainLines(text);
  }
}

/**
 * Breaks a line of spans into pieces of at most `width` cells, exactly where the width ends and
 * keeping every space (as `breakLine` does for plain text). An empty line is one empty piece.
 */
export function breakSpans(spans: readonly CodeSpan[], width: number): CodeSpan[][] {
  const limit = Math.max(1, width);
  const pieces: CodeSpan[][] = [[]];
  let used = 0;
  for (const span of spans) {
    let rest = span.text;
    while (rest !== '') {
      const room = limit - used;
      const head = clip(rest, room);
      if (head === '') {
        // A character wider than an empty line would never advance: it takes the line alone.
        if (used === 0) {
          const char = Array.from(rest)[0] ?? '';
          pieces.at(-1)?.push({ text: char, classes: span.classes });
          rest = rest.slice(char.length);
        }
        pieces.push([]);
        used = 0;
        continue;
      }
      pieces.at(-1)?.push({ text: head, classes: span.classes });
      used += cellWidth(head);
      rest = rest.slice(head.length);
      if (rest !== '') {
        pieces.push([]);
        used = 0;
      }
    }
  }
  return pieces;
}
