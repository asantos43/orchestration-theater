// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS,
  LIMIT_PRESETS,
  canProbe,
  classify,
  effectiveType,
  extensionKey,
  languageOf,
  looksLikeText,
} from './kind.js';

describe('extensionKey', () => {
  it('is the extension, or the whole name when there is none', () => {
    expect(extensionKey('dir/File.TS')).toBe('ts');
    expect(extensionKey('LICENSE')).toBe('license');
    expect(extensionKey('a.tar.gz')).toBe('gz');
  });
});

describe('effectiveType', () => {
  it('trusts a declared type that says something', () => {
    expect(effectiveType('application/pdf; charset=binary', 'x.txt')).toBe('application/pdf');
  });

  it('lets the extension decide when the declared type is generic or absent', () => {
    expect(effectiveType(undefined, 'a.md')).toBe('text/markdown');
    expect(effectiveType('text/plain', 'a.md')).toBe('text/markdown');
    expect(effectiveType('application/octet-stream', 'a.png')).toBe('image/png');
    expect(effectiveType(undefined, 'a.docx')).toContain('wordprocessingml');
  });

  it('is octet-stream for a name that means nothing', () => {
    expect(effectiveType(undefined, 'data.zzz')).toBe('application/octet-stream');
  });

  it('does not take a file called "bin" or "so" for a binary: those mean something only after a dot', () => {
    expect(effectiveType(undefined, 'bin')).toBe('application/octet-stream');
    expect(effectiveType(undefined, 'a.bin')).toBe('application/x-binary');
  });

  it('does not read a name like "constructor" as a table key', () => {
    expect(effectiveType(undefined, 'constructor')).toBe('application/octet-stream');
    expect(effectiveType(undefined, '__proto__')).toBe('application/octet-stream');
  });
});

describe('languageOf', () => {
  it.each([
    ['a.ts', 'typescript'],
    ['a.tsx', 'tsx'],
    ['a.jsx', 'jsx'],
    ['a.mjs', 'javascript'],
    ['a.json', 'json'],
    ['a.yml', 'yaml'],
    ['a.html', 'html'],
    ['a.css', 'css'],
    ['a.xml', 'xml'],
    ['a.md', 'markdown'],
    ['a.py', 'python'],
    ['a.rs', 'rust'],
    ['a.sh', 'shell'],
    ['Dockerfile', 'dockerfile'],
    ['a.unknownext', 'plain'],
    ['a.scss', 'plain'],
  ] as const)('%s is %s', (name, language) => {
    expect(languageOf(undefined, name)).toBe(language);
  });
});

describe('classify', () => {
  it('shows text and code as text, with the language', () => {
    expect(classify(undefined, 'a.ts', 10)).toEqual({
      kind: 'text',
      mediaType: 'text/typescript',
      language: 'typescript',
    });
    expect(classify('text/plain', 'README', 10)).toMatchObject({ kind: 'text', language: 'plain' });
  });

  it('shows a picture, and an SVG as a picture that also has a source', () => {
    expect(classify(undefined, 'a.png', 10)).toEqual({
      kind: 'image',
      mediaType: 'image/png',
      svg: false,
    });
    expect(classify(undefined, 'a.svg', 10)).toEqual({
      kind: 'image',
      mediaType: 'image/svg+xml',
      svg: true,
    });
  });

  it('shows a PDF', () => {
    expect(classify(undefined, 'a.pdf', 10)).toEqual({ kind: 'pdf', mediaType: 'application/pdf' });
  });

  it.each([
    ['a.docx', 'document'],
    ['a.xlsx', 'document'],
    ['a.odt', 'document'],
    ['a.mp4', 'media'],
    ['a.mp3', 'media'],
    ['a.woff2', 'font'],
    ['a.zip', 'archive'],
    ['a.exe', 'binary'],
    ['a.sqlite', 'binary'],
    ['a.unknownext', 'unknown'],
  ] as const)('does not show %s (%s)', (name, reason) => {
    expect(classify(undefined, name, 10)).toMatchObject({ kind: 'unsupported', reason });
  });

  it('refuses what is over the limit of its kind', () => {
    const { text, log, binary } = DEFAULT_LIMITS;
    expect(classify(undefined, 'a.ts', text)).toMatchObject({ kind: 'text' });
    expect(classify(undefined, 'a.ts', text + 1)).toMatchObject({ reason: 'too-large' });
    expect(classify(undefined, 'a.log', log)).toMatchObject({ kind: 'text' });
    expect(classify(undefined, 'a.log', log + 1)).toMatchObject({ reason: 'too-large' });
    expect(classify(undefined, 'a.png', binary)).toMatchObject({ kind: 'image' });
    expect(classify(undefined, 'a.png', binary + 1)).toMatchObject({ reason: 'too-large' });
    expect(classify(undefined, 'a.pdf', binary + 1)).toMatchObject({ reason: 'too-large' });
    expect(classify(undefined, 'a.svg', text + 1)).toMatchObject({ reason: 'too-large' });
  });

  it('has presets that go from strict to generous', () => {
    expect(LIMIT_PRESETS.standard).toEqual(DEFAULT_LIMITS);
    expect(LIMIT_PRESETS.strict.text).toBeLessThan(LIMIT_PRESETS.standard.text);
    expect(LIMIT_PRESETS.generous.text).toBeGreaterThan(LIMIT_PRESETS.standard.text);
    expect(
      classify(undefined, 'a.ts', LIMIT_PRESETS.standard.text, LIMIT_PRESETS.strict),
    ).toMatchObject({
      reason: 'too-large',
    });
  });
});

describe('canProbe and looksLikeText', () => {
  it('probes a small file of no known kind, and nothing else', () => {
    expect(canProbe(undefined, 'data.zzz', 100)).toBe(true);
    expect(canProbe(undefined, 'data.zzz', DEFAULT_LIMITS.text + 1)).toBe(false);
    expect(canProbe(undefined, 'a.docx', 100)).toBe(false);
    expect(canProbe(undefined, 'a.ts', 100)).toBe(false);
  });

  it('takes UTF-8 with no NUL for text', () => {
    expect(looksLikeText(new TextEncoder().encode('olá, mundo'))).toBe(true);
    expect(looksLikeText(new Uint8Array([104, 0, 105]))).toBe(false);
    expect(looksLikeText(new Uint8Array([0xff, 0xfe, 0xfd]))).toBe(false);
  });

  it('does not count against a text a character that the end of the sample cuts', () => {
    const bytes = new Uint8Array(9000).fill(97);
    // "é" (2 bytes) straddles the 8192 limit of the sample.
    bytes[8191] = 0xc3;
    bytes[8192] = 0xa9;
    expect(looksLikeText(bytes)).toBe(true);
  });
});
