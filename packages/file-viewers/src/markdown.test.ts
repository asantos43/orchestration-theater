// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { isSafeLink, renderMarkdown } from './markdown.js';

describe('renderMarkdown', () => {
  it('renders headings, lists, code and tables', () => {
    const html = renderMarkdown(
      '# Title\n\n- one\n- two\n\n`code`\n\n| a | b |\n| - | - |\n| 1 | 2 |\n',
    );
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<table>');
  });

  it('shows raw HTML as text, never as markup', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
  });

  it('keeps the address of a web or mail link', () => {
    expect(renderMarkdown('[a](https://example.com/x)')).toContain(
      '<a href="https://example.com/x">a</a>',
    );
    expect(renderMarkdown('[a](mailto:me@example.com)')).toContain('href="mailto:me@example.com"');
  });

  it('keeps no address for a link that is not a web or mail one', () => {
    for (const target of ['/etc/passwd', '../x.md', '#anchor', 'ftp://example.com/x']) {
      const html = renderMarkdown(`[a](${target})`);
      expect(html).toContain('<a>a</a>');
      expect(html).not.toContain('href');
    }
  });

  it('does not make a link of a javascript: or file: address', () => {
    for (const target of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x']) {
      const html = renderMarkdown(`[a](${target})`);
      expect(html).not.toContain('<a');
      expect(html).not.toContain('href');
    }
  });

  it('does not load a picture: its description takes its place', () => {
    const html = renderMarkdown('![a cat](https://example.com/cat.png)');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('example.com');
    expect(html).toContain('<span class="fv-md-image">a cat</span>');
    expect(renderMarkdown('![](x.png)')).toContain('<span class="fv-md-image">·</span>');
  });

  it('escapes the description of a picture', () => {
    expect(renderMarkdown('![<b>](x.png)')).not.toContain('<b>');
  });

  it('with links: none keeps a hint, never a link', () => {
    const html = renderMarkdown('[a](https://example.com/x)', { links: 'none' });
    expect(html).not.toContain('href');
    expect(html).toContain('title="https://example.com/x"');
  });
});

describe('breaks (the messages of the chat, issue #566)', () => {
  it('makes a single line break a break only when asked, and keeps the safety of the rest', () => {
    expect(renderMarkdown('a\nb')).not.toContain('<br>');
    expect(renderMarkdown('a\nb', { breaks: true })).toContain('<br>');
    const html = renderMarkdown('<b>x</b>\n[a](javascript:alert(1))', { breaks: true });
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('javascript:');
  });
});

describe('highlight (the code blocks of the chat, N424)', () => {
  it('puts the HTML the function gives in the block, and leaves the block when it gives none', () => {
    const highlight = (code: string, lang: string | undefined): string | undefined =>
      lang === 'ts' ? `<span class="tok-keyword">${code}</span>` : undefined;
    expect(renderMarkdown('```ts\nconst\n```', { highlight })).toBe(
      '<pre><code class="language-ts"><span class="tok-keyword">const</span>\n</code></pre>\n',
    );
    expect(renderMarkdown('```sh\n<ls>\n```', { highlight })).toBe(
      '<pre><code class="language-sh">&lt;ls&gt;\n</code></pre>\n',
    );
    expect(renderMarkdown('```ts\nconst\n```')).toBe(
      '<pre><code class="language-ts">const\n</code></pre>\n',
    );
  });
});

describe('isSafeLink', () => {
  it('accepts web and mail addresses only', () => {
    expect(isSafeLink('https://example.com')).toBe(true);
    expect(isSafeLink('HTTP://example.com')).toBe(true);
    expect(isSafeLink('mailto:me@example.com')).toBe(true);
    expect(isSafeLink('javascript:alert(1)')).toBe(false);
    expect(isSafeLink('file:///etc/passwd')).toBe(false);
    expect(isSafeLink('/relative')).toBe(false);
    expect(isSafeLink('')).toBe(false);
  });
});
