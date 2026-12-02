// SPDX-License-Identifier: MPL-2.0
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FALLBACK_THEME,
  FRAME_CSP,
  frameDocument,
  imageDataUrl,
  imageFrame,
  markdownFrame,
  readTheme,
  textFrame,
} from './frame.js';

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
});

describe('FRAME_CSP', () => {
  it('closes everything and opens only a picture and the inline style', () => {
    expect(FRAME_CSP).toContain("default-src 'none'");
    expect(FRAME_CSP).toContain('img-src blob: data:');
    expect(FRAME_CSP).not.toContain('script-src');
    expect(FRAME_CSP).not.toMatch(/https?:|\*/);
    expect(FRAME_CSP).toContain("form-action 'none'");
    expect(FRAME_CSP).toContain("base-uri 'none'");
  });
});

describe('the documents of the frame', () => {
  const documents = (): string[] => [
    frameDocument('<p>x</p>'),
    textFrame('<script>alert(1)</script>\nline 2', 'html'),
    textFrame('a long line', 'plain', FALLBACK_THEME, { wrap: true }),
    markdownFrame(
      '# T\n\n[a](https://example.com)\n\n<script>alert(1)</script>\n\n![x](https://example.com/p.png)',
    ),
    imageFrame('data:image/png;base64,AAAA', 'a "picture"'),
  ];

  it('each have the policy as the first thing in the head, with no script, link or form', () => {
    for (const html of documents()) {
      expect(html).toMatch(
        /^<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/,
      );
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<form/i);
      expect(html).not.toMatch(/<link/i);
      expect(html).not.toMatch(/\bhref=/i);
      expect(html).not.toMatch(/\son[a-z]+=/i);
    }
  });

  it('parse with the policy in the head as a meta tag', () => {
    const doc = new DOMParser().parseFromString(frameDocument('<p>x</p>'), 'text/html');
    const meta = doc.querySelector('meta[http-equiv="Content-Security-Policy"]');
    expect(meta?.getAttribute('content')).toBe(FRAME_CSP);
  });

  it('show a text as text, with its lines', () => {
    const html = textFrame('<b>a</b>\nb', 'plain');
    expect(html).toContain('&lt;b&gt;a&lt;/b&gt;');
    expect(html.match(/class="fv-line"/g)).toHaveLength(2);
    expect(html).not.toContain('class="fv-code fv-wrap"');
    expect(textFrame('a', 'plain', FALLBACK_THEME, { wrap: true })).toContain('fv-code fv-wrap');
  });

  it('show a Markdown file with no address and no picture', () => {
    const html = markdownFrame('[a](https://example.com)\n\n![x](https://example.com/p.png)');
    expect(html).not.toContain('example.com/p.png');
    expect(html).not.toContain('<img');
    expect(html).toContain('title="https://example.com"');
  });
});

describe('imageDataUrl and imageFrame', () => {
  it('turns bytes into a base64 data address', () => {
    expect(imageDataUrl(new Uint8Array([72, 105]), 'image/png')).toBe('data:image/png;base64,SGk=');
  });

  it('turns a big picture into an address without a stack overflow', () => {
    const url = imageDataUrl(new Uint8Array(200_000).fill(7), 'image/png');
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    expect(url.length).toBeGreaterThan(260_000);
  });

  it('shows a blob or data picture, with the description escaped', () => {
    const html = imageFrame('blob:http://x/1', '"><b>');
    expect(html).toContain('<img src="blob:http://x/1" alt="&quot;&gt;&lt;b&gt;">');
    expect(imageFrame('data:image/png;base64,AAAA', 'a')).toContain(
      '<img src="data:image/png;base64,AAAA"',
    );
  });

  it('refuses any other address', () => {
    for (const address of [
      'https://example.com/a.png',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html;base64,AAAA',
      '/relative.png',
    ]) {
      const html = imageFrame(address, 'x');
      expect(html).not.toContain('<img');
      expect(html).not.toContain(address);
    }
  });
});

describe('readTheme', () => {
  // The happy-dom of the tests does not resolve custom properties in `getComputedStyle`: a real browser gives the value
  // set on `:root` (or inherited), so the test hands `readTheme` that value.
  beforeEach(() => {
    vi.spyOn(document.defaultView ?? window, 'getComputedStyle').mockImplementation(
      () =>
        ({
          getPropertyValue: (name: string) => document.documentElement.style.getPropertyValue(name),
        }) as unknown as CSSStyleDeclaration,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is the fallback for a token the page does not have', () => {
    expect(readTheme(document.body)).toEqual(FALLBACK_THEME);
  });

  it('takes the tokens of the page', () => {
    document.documentElement.style.setProperty('--bg', '#101010');
    document.documentElement.style.setProperty('--text', 'rgb(1, 2, 3)');
    const theme = readTheme(document.body);
    expect(theme.bg).toBe('#101010');
    expect(theme.text).toBe('rgb(1, 2, 3)');
    expect(theme.panel).toBe(FALLBACK_THEME.panel);
  });

  it('falls back for a value that could break out of a declaration or fetch something', () => {
    document.documentElement.style.setProperty('--bg', 'url(https://example.com/x)');
    document.documentElement.style.setProperty('--text', 'red; } body { display: none');
    document.documentElement.style.setProperty('--line', '/* x */ red');
    const theme = readTheme(document.body);
    expect(theme.bg).toBe(FALLBACK_THEME.bg);
    expect(theme.text).toBe(FALLBACK_THEME.text);
    expect(theme.line).toBe(FALLBACK_THEME.line);
  });

  it('keeps an unsafe value of a given theme out of the style of the document', () => {
    const html = frameDocument('', {
      ...FALLBACK_THEME,
      bg: 'url(https://example.com/x)',
      text: 'red;}',
    });
    expect(html).not.toContain('example.com');
    expect(html).not.toContain('red;}');
  });
});
