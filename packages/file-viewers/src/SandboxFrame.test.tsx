// SPDX-License-Identifier: MPL-2.0
// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_THEME } from './frame.js';
import { SandboxFrame } from './SandboxFrame.js';

afterEach(cleanup);

describe('SandboxFrame', () => {
  it('is an iframe with an empty sandbox, no permission and no referrer', () => {
    render(<SandboxFrame title="outside" build={() => '<p>x</p>'} />);
    const frame = screen.getByTitle('outside');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.hasAttribute('allow')).toBe(false);
    expect(frame.hasAttribute('src')).toBe(false);
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('gives the document it built from the theme of the page, in srcdoc', () => {
    const build = vi.fn((theme: { bg: string }) => `<p>${theme.bg}</p>`);
    render(<SandboxFrame title="outside" build={build} />);
    expect(screen.getByTitle('outside').getAttribute('srcdoc')).toBe(`<p>${FALLBACK_THEME.bg}</p>`);
    expect(build).toHaveBeenCalled();
  });
});
