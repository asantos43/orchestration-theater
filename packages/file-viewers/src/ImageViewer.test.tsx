// SPDX-License-Identifier: MPL-2.0
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bytesOf, installDomStubs, objectUrls } from './dom.test-support.js';
import { ImageViewer } from './ImageViewer.js';
import { DEFAULT_LABELS } from './labels.js';

beforeEach(installDomStubs);
afterEach(cleanup);

const draw = (): ReturnType<typeof render> =>
  render(
    <ImageViewer
      bytes={bytesOf('abc')}
      mediaType="image/png"
      name="a.png"
      labels={DEFAULT_LABELS}
    />,
  );

function loaded(img: HTMLElement, width: number, height: number): void {
  Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
  fireEvent.load(img);
}

describe('ImageViewer', () => {
  it('shows the picture from an object URL and lets it go when it leaves', () => {
    const { unmount } = draw();
    const img = screen.getByRole('img', { name: 'a.png' });
    expect(img.getAttribute('src')).toBe('blob:test/1');
    unmount();
    expect(objectUrls.revoke).toHaveBeenCalledWith('blob:test/1');
  });

  it('says its size once it is loaded', async () => {
    draw();
    loaded(screen.getByRole('img', { name: 'a.png' }), 40, 20);
    expect(await screen.findByText('40 × 20 px, 3 B')).toBeTruthy();
  });

  it('says so when the picture cannot be drawn', async () => {
    draw();
    fireEvent.error(screen.getByRole('img', { name: 'a.png' }));
    expect(await screen.findByText(DEFAULT_LABELS.image.broken)).toBeTruthy();
  });

  it('zooms to the actual size with the 0 key', async () => {
    const { container } = draw();
    loaded(screen.getByRole('img', { name: 'a.png' }), 40, 20);
    await screen.findByText('40 × 20 px, 3 B');
    const box = screen.getByLabelText<HTMLSelectElement>(DEFAULT_LABELS.zoom.box);
    expect(box.value).toBe('auto');
    const scroller = container.querySelector('.fv-pic-scroll');
    if (scroller === null) throw new Error('no scroll area');
    fireEvent.keyDown(scroller, { key: '0' });
    expect(screen.getByLabelText<HTMLSelectElement>(DEFAULT_LABELS.zoom.box).value).toBe('1');
  });

  it('calls Save As only when the host gave it', () => {
    const { unmount } = draw();
    expect(screen.queryByRole('button', { name: DEFAULT_LABELS.saveAs })).toBeNull();
    unmount();
    let saved = 0;
    render(
      <ImageViewer
        bytes={bytesOf('abc')}
        mediaType="image/png"
        name="a.png"
        labels={DEFAULT_LABELS}
        onSaveAs={() => {
          saved += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: DEFAULT_LABELS.saveAs }));
    expect(saved).toBe(1);
  });
});
