// SPDX-License-Identifier: MPL-2.0
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStubs } from './dom.test-support.js';
import { DEFAULT_LABELS } from './labels.js';
import { MarkdownViewer } from './MarkdownViewer.js';

beforeEach(installDomStubs);
afterEach(cleanup);

const TEXT = '# Title\n\n[site](https://example.com/x) and [local](/etc/passwd)\n';
const L = DEFAULT_LABELS.markdown;

describe('MarkdownViewer', () => {
  it('shows the formatted page first, with the toggles', () => {
    render(<MarkdownViewer text={TEXT} name="README.md" labels={DEFAULT_LABELS} />);
    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: L.formattedTitle }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: L.sourceTitle }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('hands a web link to the host, and does nothing for a link with no address', () => {
    const onOpenLink = vi.fn();
    render(
      <MarkdownViewer
        text={TEXT}
        name="README.md"
        labels={DEFAULT_LABELS}
        onOpenLink={onOpenLink}
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: 'site' }));
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/x');
    expect(onOpenLink).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('local'));
    expect(onOpenLink).toHaveBeenCalledTimes(1);
  });

  it('does not navigate the page on a link, with or without a host', () => {
    render(<MarkdownViewer text={TEXT} name="README.md" labels={DEFAULT_LABELS} />);
    const notCancelled = fireEvent.click(screen.getByRole('link', { name: 'site' }));
    expect(notCancelled).toBe(false);
  });

  it('switches to the source and back', async () => {
    const { container } = render(
      <MarkdownViewer text={TEXT} name="README.md" labels={DEFAULT_LABELS} />,
    );
    fireEvent.click(screen.getByRole('button', { name: L.sourceTitle }));
    await waitFor(() => {
      expect(container.querySelector('.cm-content')).not.toBeNull();
    });
    expect(screen.getByRole('button', { name: L.sourceTitle }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: L.formattedTitle }));
    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy();
  });

  it('opens as the source when the setting says so', async () => {
    const { container } = render(
      <MarkdownViewer text={TEXT} name="README.md" labels={DEFAULT_LABELS} view="source" />,
    );
    await waitFor(() => {
      expect(container.querySelector('.cm-content')).not.toBeNull();
    });
    expect(screen.queryByRole('heading', { name: 'Title' })).toBeNull();
  });

  it('widens the page', () => {
    const { container } = render(
      <MarkdownViewer text={TEXT} name="README.md" labels={DEFAULT_LABELS} />,
    );
    const article = container.querySelector('article');
    expect(article?.className).toBe('fv-doc');
    fireEvent.click(screen.getByRole('button', { name: L.wideTitle }));
    expect(container.querySelector('article')?.className).toBe('fv-doc fv-wide');
  });

  it('never makes markup of raw HTML', () => {
    const { container } = render(
      <MarkdownViewer
        text={'<img src=x onerror=alert(1)>\n\n<b>bold</b>'}
        name="a.md"
        labels={DEFAULT_LABELS}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('article b')).toBeNull();
  });
});
