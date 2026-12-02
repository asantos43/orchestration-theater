// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { escapeHtml, highlightToHtml, languageExtension, languageSource } from './highlight.js';
import type { Language } from './kind.js';

const lines = (html: string): number => (html.match(/class="fv-line"/g) ?? []).length;

describe('escapeHtml', () => {
  it('escapes what can open markup, in content and in attributes', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
});

describe('highlightToHtml', () => {
  it('makes a line of markup for each line of text', () => {
    expect(lines(highlightToHtml('a\nb\nc', 'plain'))).toBe(3);
    expect(lines(highlightToHtml('a\r\nb\rc', 'plain'))).toBe(3);
    expect(lines(highlightToHtml('const a = 1;\nconst b = 2;', 'typescript'))).toBe(2);
  });

  it('puts the tokens of a language in tok-* spans', () => {
    const html = highlightToHtml('const a = "x";', 'typescript');
    expect(html).toContain('tok-keyword');
    expect(html).toContain('tok-string');
  });

  it('never lets the text out as markup, in plain text or in a language', () => {
    const attack = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    for (const language of ['plain', 'html', 'typescript', 'markdown', 'xml', 'shell'] as const) {
      const html = highlightToHtml(attack, language);
      expect(html).not.toContain('<script');
      expect(html).not.toContain('<img');
      expect(html).toContain('&lt;');
    }
    const quoted = highlightToHtml('"><b onmouseover=x>', 'json');
    expect(quoted).not.toContain('<b');
  });

  it('never makes a link or a form', () => {
    const html = highlightToHtml('[a](https://example.com)\n<a href="x">y</a>', 'markdown');
    expect(html).not.toMatch(/<a[\s>]/);
    expect(html).not.toMatch(/<form/);
  });

  it('keeps the text, whatever the language', () => {
    const text = 'x = 1\nif x:\n  print("hi")\n';
    const html = highlightToHtml(text, 'python');
    const plain = html.replace(/<[^>]+>/g, '');
    expect(plain.replace(/&quot;/g, '"')).toContain('print("hi")');
  });
});

describe('the languages', () => {
  const all: Exclude<Language, 'plain'>[] = [
    'json',
    'html',
    'css',
    'javascript',
    'typescript',
    'jsx',
    'tsx',
    'xml',
    'markdown',
    'yaml',
    'python',
    'c',
    'cpp',
    'java',
    'kotlin',
    'scala',
    'csharp',
    'dart',
    'rust',
    'go',
    'swift',
    'php',
    'ruby',
    'perl',
    'lua',
    'r',
    'groovy',
    'haskell',
    'julia',
    'clojure',
    'erlang',
    'shell',
    'powershell',
    'sql',
    'toml',
    'properties',
    'dockerfile',
    'cmake',
    'diff',
    'protobuf',
    'pascal',
  ];

  it('has a parser for every language but plain text, and keeps what it made', () => {
    for (const language of all) {
      const source = languageSource(language);
      expect(source, language).not.toBeNull();
      expect(languageSource(language)).toBe(source);
      expect(lines(highlightToHtml('x\ny', language))).toBe(2);
    }
    expect(languageSource('plain')).toBeNull();
    expect(languageExtension('plain')).toEqual([]);
  });
});
