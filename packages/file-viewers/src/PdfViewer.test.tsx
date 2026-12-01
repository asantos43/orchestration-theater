// SPDX-License-Identifier: MPL-2.0
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bytesOf, installDomStubs } from './dom.test-support.js';
import { DEFAULT_LABELS } from './labels.js';
import { clearPdfPasswords } from './pdfPasswords.js';
import { PdfViewer, type PdfConfig } from './PdfViewer.js';

const pdfjs = vi.hoisted(() => ({ getDocument: vi.fn() }));

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: pdfjs.getDocument,
  TextLayer: class {
    render(): Promise<void> {
      return Promise.resolve();
    }
    cancel(): void {
      // nothing to cancel
    }
  },
}));

beforeEach(installDomStubs);
afterEach(() => {
  cleanup();
  clearPdfPasswords();
  pdfjs.getDocument.mockReset();
});

const L = DEFAULT_LABELS.pdf;
const CONFIG: PdfConfig = { workerSrc: 'worker.mjs', assetsBase: 'assets/pdfjs/' };
const BYTES = bytesOf('%PDF-1.7 a file');

function fakeDoc(pages: number): unknown {
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    streamTextContent: () => ({}),
  };
  return { numPages: pages, getPage: () => Promise.resolve(page) };
}

/** A loading task that opens at once. */
function openTask(pages: number): unknown {
  return {
    promise: Promise.resolve(fakeDoc(pages)),
    onPassword: undefined,
    destroy: vi.fn(() => Promise.resolve()),
  };
}

type Ask = (submit: (password: string) => void, reason: number) => void;

/** A loading task that asks for a password (reason 1) as soon as the viewer sets `onPassword`, and opens only with `accept` (any other: reason 2). */
function passwordTask(accept: string, pages = 1): { task: unknown; tried: string[] } {
  const tried: string[] = [];
  let open: (doc: unknown) => void = () => undefined;
  let handler: Ask | undefined;
  const ask = (reason: number): void => {
    handler?.((password) => {
      tried.push(password);
      if (password === accept) open(fakeDoc(pages));
      else
        queueMicrotask(() => {
          ask(2);
        });
    }, reason);
  };
  const task = {
    promise: new Promise<unknown>((resolve) => {
      open = resolve;
    }),
    get onPassword(): Ask | undefined {
      return handler;
    },
    set onPassword(value: Ask | undefined) {
      const first = handler === undefined;
      handler = value;
      if (first && value !== undefined) {
        queueMicrotask(() => {
          ask(1);
        });
      }
    },
    destroy: vi.fn(() => Promise.resolve()),
  };
  return { task, tried };
}
const view = (props: { passwords?: 'session' | 'never'; pdf?: PdfConfig | undefined } = {}) =>
  render(
    <PdfViewer
      id="docs/a.pdf"
      bytes={BYTES}
      name="a.pdf"
      labels={DEFAULT_LABELS}
      pdf={'pdf' in props ? props.pdf : CONFIG}
      {...(props.passwords === undefined ? {} : { passwords: props.passwords })}
    />,
  );

async function typeAndOpen(password: string): Promise<void> {
  fireEvent.change(await screen.findByLabelText(L.password), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: L.passwordOpen }));
}

describe('PdfViewer', () => {
  it('says the host gave no worker, and does not load pdf.js, when there is no config', () => {
    view({ pdf: undefined });
    expect(screen.getByText(L.notConfigured)).toBeTruthy();
    expect(pdfjs.getDocument).not.toHaveBeenCalled();
  });

  it('opens the document with nothing active, and one box for each page', async () => {
    pdfjs.getDocument.mockImplementation(() => openTask(3));
    view();
    expect(await screen.findByRole('img', { name: 'Page 3' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Page 1' })).toBeTruthy();
    expect(screen.getByText('of 3')).toBeTruthy();
    const options = pdfjs.getDocument.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(options.enableXfa).toBe(false);
    expect(options.disableAutoFetch).toBe(true);
    expect(options.useSystemFonts).toBe(false);
    expect(options.cMapUrl).toBe('assets/pdfjs/cmaps/');
    expect(options.wasmUrl).toBe('assets/pdfjs/wasm/');
    expect(options.data).toBeInstanceOf(Uint8Array);
  });

  it('gives no data directories when the host gave no base', async () => {
    pdfjs.getDocument.mockImplementation(() => openTask(1));
    view({ pdf: { workerSrc: 'worker.mjs' } });
    await screen.findByRole('img', { name: 'Page 1' });
    const options = pdfjs.getDocument.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(options).not.toHaveProperty('cMapUrl');
  });

  it('says so when the PDF cannot be opened', async () => {
    pdfjs.getDocument.mockImplementation(() => ({
      promise: Promise.reject(new Error('bad pdf')),
      onPassword: undefined,
      destroy: vi.fn(() => Promise.resolve()),
    }));
    view();
    expect(await screen.findByText(L.broken)).toBeTruthy();
  });

  it('asks for the password, asks again for a wrong one, and opens with the right one', async () => {
    const { task, tried } = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => task);
    view();
    expect(await screen.findByText(L.passwordNeeded)).toBeTruthy();
    await typeAndOpen('bad');
    expect((await screen.findByRole('alert')).textContent).toBe(L.passwordWrong);
    await typeAndOpen('good');
    expect(await screen.findByRole('img', { name: 'Page 1' })).toBeTruthy();
    expect(tried).toEqual(['bad', 'good']);
    expect(screen.queryByLabelText(L.password)).toBeNull();
  });

  it('does not send an empty password', async () => {
    const { task, tried } = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => task);
    view();
    await screen.findByLabelText(L.password);
    const open = screen.getByRole<HTMLButtonElement>('button', { name: L.passwordOpen });
    expect(open.disabled).toBe(true);
    expect(tried).toEqual([]);
  });

  it('remembers a right password for the session: the same file opens at once the next time', async () => {
    const first = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => first.task);
    const { unmount } = view();
    await typeAndOpen('good');
    await screen.findByRole('img', { name: 'Page 1' });
    unmount();

    const second = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => second.task);
    view();
    expect(await screen.findByRole('img', { name: 'Page 1' })).toBeTruthy();
    expect(second.tried).toEqual(['good']);
    expect(screen.queryByLabelText(L.password)).toBeNull();
  });

  it('forgets a remembered password that no longer opens the file, and asks again without a "wrong" notice', async () => {
    const first = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => first.task);
    const { unmount } = view();
    await typeAndOpen('good');
    await screen.findByRole('img', { name: 'Page 1' });
    unmount();

    const changed = passwordTask('other');
    pdfjs.getDocument.mockImplementation(() => changed.task);
    view();
    expect(await screen.findByLabelText(L.password)).toBeTruthy();
    expect(changed.tried).toEqual(['good']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('remembers nothing with pdf_passwords: never', async () => {
    const first = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => first.task);
    const { unmount } = view({ passwords: 'never' });
    await typeAndOpen('good');
    await screen.findByRole('img', { name: 'Page 1' });
    unmount();

    const second = passwordTask('good');
    pdfjs.getDocument.mockImplementation(() => second.task);
    view({ passwords: 'never' });
    expect(await screen.findByLabelText(L.password)).toBeTruthy();
    expect(second.tried).toEqual([]);
  });
});
