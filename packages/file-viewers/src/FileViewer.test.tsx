// SPDX-License-Identifier: MPL-2.0
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bytesOf, installDomStubs, objectUrls } from './dom.test-support.js';
import { FileViewer, type FileViewerProps, type ViewerNotice } from './FileViewer.js';
import { DEFAULT_LABELS } from './labels.js';
import { memorySource, type FileOrigin, type FileSource } from './source.js';

beforeEach(installDomStubs);
afterEach(cleanup);

const MIB = 2 ** 20;

/** A source over `files`, with its `read` watched. */
function watched(
  files: Record<string, Uint8Array | string>,
  origin: FileOrigin = 'worktree',
): { source: FileSource; read: ReturnType<typeof vi.fn> } {
  const source = memorySource(files, { origin });
  const read = vi.fn(source.read.bind(source));
  return { source: { ...source, origin, read }, read };
}

function open(props: Omit<FileViewerProps, 'onNotice'>): {
  notices: ViewerNotice[];
  container: HTMLElement;
} {
  const notices: ViewerNotice[] = [];
  const { container } = render(
    <FileViewer
      {...props}
      onNotice={(notice) => {
        notices.push(notice);
      }}
    />,
  );
  return { notices, container };
}

const hasEditor = (container: HTMLElement): boolean =>
  container.querySelector('.cm-content') !== null;

describe('a file of the worktree', () => {
  it('shows a text in the code viewer, with the language', async () => {
    const { source } = watched({ 'src/a.ts': 'const a = 1;\n' });
    const { container, notices } = open({ source, path: 'src/a.ts' });
    expect(screen.getByText(DEFAULT_LABELS.loading)).toBeTruthy();
    await waitFor(() => {
      expect(hasEditor(container)).toBe(true);
    });
    expect(screen.getByText('typescript')).toBeTruthy();
    expect(container.textContent).toContain('const a = 1;');
    expect(notices).toEqual([]);
  });

  it('turns an unknown file that looks like text into text, and a binary one into a message', async () => {
    const { source } = watched({
      'data.zzz': 'plain words',
      'blob.zzz': new Uint8Array([1, 0, 2, 0, 3]),
    });
    const text = open({ source, path: 'data.zzz' });
    await waitFor(() => {
      expect(hasEditor(text.container)).toBe(true);
    });
    cleanup();
    const binary = open({ source, path: 'blob.zzz' });
    expect(await screen.findByText(DEFAULT_LABELS.unsupported.binary)).toBeTruthy();
    expect(binary.notices).toEqual([
      { code: 'unsupported', path: 'blob.zzz', origin: 'worktree', detail: 'binary' },
    ]);
  });

  it('asks the host to save the file, with its path, when the host gave Save As', async () => {
    const { source } = watched({ 'src/a.ts': 'x' });
    const onSaveAs = vi.fn();
    open({ source, path: 'src/a.ts', onSaveAs });
    fireEvent.click(await screen.findByRole('button', { name: DEFAULT_LABELS.saveAs }));
    expect(onSaveAs).toHaveBeenCalledWith('src/a.ts');
  });

  it('has no Save As when the host gave none', async () => {
    const { source } = watched({ 'src/a.ts': 'x' });
    const { container } = open({ source, path: 'src/a.ts' });
    await waitFor(() => {
      expect(hasEditor(container)).toBe(true);
    });
    expect(screen.queryByRole('button', { name: DEFAULT_LABELS.saveAs })).toBeNull();
  });

  it('shows a picture from an object URL', async () => {
    const { source } = watched({ 'img/a.png': bytesOf('png') });
    open({ source, path: 'img/a.png' });
    const img = await screen.findByRole('img', { name: 'a.png' });
    expect(img.getAttribute('src')).toBe('blob:test/1');
  });

  it('shows an SVG as a picture, with a switch to its source', async () => {
    const { source } = watched({ 'a.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
    const { container } = open({ source, path: 'a.svg' });
    await screen.findByRole('img', { name: 'a.svg' });
    const toSource = screen.getByRole('button', { name: DEFAULT_LABELS.image.showSource });
    expect(toSource.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toSource);
    await waitFor(() => {
      expect(hasEditor(container)).toBe(true);
    });
    expect(screen.queryByRole('img', { name: 'a.svg' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: DEFAULT_LABELS.image.showImage }));
    expect(await screen.findByRole('img', { name: 'a.svg' })).toBeTruthy();
  });

  it('shows Markdown as a page and gives its web links to the host', async () => {
    const { source } = watched({ 'README.md': '# Hello\n\n[site](https://example.com/x)\n' });
    const onOpenLink = vi.fn();
    open({ source, path: 'README.md', onOpenLink });
    expect(await screen.findByRole('heading', { name: 'Hello' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'site' }));
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/x');
  });

  it('opens Markdown as its source when the setting says so', async () => {
    const { source } = watched({ 'README.md': '# Hello\n' });
    const { container } = open({ source, path: 'README.md', settings: { markdown: 'source' } });
    await waitFor(() => {
      expect(hasEditor(container)).toBe(true);
    });
    expect(screen.queryByRole('heading', { name: 'Hello' })).toBeNull();
  });

  it('says the host gave no PDF worker when it gave no PDF config', async () => {
    const { source } = watched({ 'a.pdf': bytesOf('%PDF-1.7') });
    open({ source, path: 'a.pdf' });
    expect(await screen.findByText(DEFAULT_LABELS.pdf.notConfigured)).toBeTruthy();
  });
});

describe('a file that is not shown', () => {
  it('says an Office document is not shown, offers Save As and does not read the file', async () => {
    const { source, read } = watched({ 'a.docx': 'x' });
    const onSaveAs = vi.fn();
    const { notices } = open({ source, path: 'a.docx', onSaveAs });
    expect(await screen.findByText(DEFAULT_LABELS.unsupported.document)).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
    expect(notices).toEqual([
      { code: 'unsupported', path: 'a.docx', origin: 'worktree', detail: 'document' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: DEFAULT_LABELS.saveAs }));
    expect(onSaveAs).toHaveBeenCalledWith('a.docx');
  });

  it('says a media file is not played here', async () => {
    const { source } = watched({ 'a.mp4': 'x' });
    open({ source, path: 'a.mp4' });
    expect(await screen.findByText(DEFAULT_LABELS.unsupported.media)).toBeTruthy();
  });

  it('refuses a file over the limit of its kind, by the limits setting, without reading it', async () => {
    const { source, read } = watched({ 'big.ts': new Uint8Array(2 * MIB).fill(97) });
    const { notices } = open({ source, path: 'big.ts', settings: { limits: 'strict' } });
    expect(await screen.findByText(/too big to open here \(2\.0 MiB\)/)).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
    expect(notices).toEqual([
      { code: 'too-large', path: 'big.ts', origin: 'worktree', detail: 'too-large' },
    ]);
  });

  it('says so when the file cannot be read', async () => {
    const { source } = watched({});
    const { notices } = open({ source, path: 'nope.ts' });
    expect((await screen.findByRole('alert')).textContent).toBe(DEFAULT_LABELS.readFailed);
    expect(notices).toEqual([
      { code: 'read-failed', path: 'nope.ts', origin: 'worktree', detail: 'no such file: nope.ts' },
    ]);
  });

  it('says so when the path is a directory', async () => {
    const { source } = watched({ 'dir/a.ts': 'x' });
    const { notices } = open({ source, path: 'dir' });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(notices[0]?.code).toBe('read-failed');
  });
});

describe('a file from outside the worktree', () => {
  it('is shown in an isolated frame, with a banner, and the host is told', async () => {
    const { source } = watched({ '/data/note.txt': 'hello <b>there</b>' }, 'external');
    const { container, notices } = open({ source, path: '/data/note.txt' });
    const frame = await screen.findByTitle(DEFAULT_LABELS.external.frameTitle);
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('');
    const doc = frame.getAttribute('srcdoc') ?? '';
    expect(doc).toContain('Content-Security-Policy');
    expect(doc).toContain('hello');
    expect(doc).toContain('&lt;b&gt;there&lt;/b&gt;');
    expect(doc).not.toContain('<b>');
    expect(screen.getByRole('note').textContent).toBe(DEFAULT_LABELS.external.framed);
    expect(hasEditor(container)).toBe(false);
    expect(notices).toEqual([
      { code: 'external-framed', path: '/data/note.txt', origin: 'external' },
    ]);
  });

  it('shows Markdown in the frame as a page without any address, and a script as text', async () => {
    const { source } = watched(
      { '/data/a.md': '# T\n\n[x](https://example.com)\n\n<script>alert(1)</script>\n' },
      'external',
    );
    open({ source, path: '/data/a.md' });
    const doc =
      (await screen.findByTitle(DEFAULT_LABELS.external.frameTitle)).getAttribute('srcdoc') ?? '';
    expect(doc).toContain('<h1>T</h1>');
    expect(doc).not.toMatch(/<script/i);
    expect(doc).not.toMatch(/href=/i);
  });

  it('shows a picture in the frame as a data address, never as a blob of the page', async () => {
    const { source } = watched({ '/data/a.png': bytesOf('png') }, 'external');
    open({ source, path: '/data/a.png' });
    const doc =
      (await screen.findByTitle(DEFAULT_LABELS.external.frameTitle)).getAttribute('srcdoc') ?? '';
    expect(doc).toContain('<img src="data:image/png;base64,');
    expect(objectUrls.create).not.toHaveBeenCalled();
  });

  it('is not drawn when a PDF: a message and Save As, and the file is not even read', async () => {
    const { source, read } = watched({ '/data/a.pdf': bytesOf('%PDF-1.7') }, 'external');
    const onSaveAs = vi.fn();
    const { notices } = open({ source, path: '/data/a.pdf', onSaveAs });
    expect(await screen.findByText(DEFAULT_LABELS.external.pdfBlocked)).toBeTruthy();
    expect(screen.queryByTitle(DEFAULT_LABELS.external.frameTitle)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(notices).toEqual([
      { code: 'external-pdf-blocked', path: '/data/a.pdf', origin: 'external' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: DEFAULT_LABELS.saveAs }));
    expect(onSaveAs).toHaveBeenCalledWith('/data/a.pdf');
  });

  it('is not shown, and not read, with external: block', async () => {
    const { source, read } = watched({ '/data/note.txt': 'secret' }, 'external');
    const { notices } = open({ source, path: '/data/note.txt', settings: { external: 'block' } });
    expect(await screen.findByText(DEFAULT_LABELS.external.blocked)).toBeTruthy();
    expect(screen.queryByTitle(DEFAULT_LABELS.external.frameTitle)).toBeNull();
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(notices).toEqual([
      { code: 'external-blocked', path: '/data/note.txt', origin: 'external' },
    ]);
  });

  it('is shown like a file of the worktree with external: inline, with no notice', async () => {
    const { source } = watched({ '/data/a.ts': 'const a = 1;' }, 'external');
    const { container, notices } = open({
      source,
      path: '/data/a.ts',
      settings: { external: 'inline' },
    });
    await waitFor(() => {
      expect(hasEditor(container)).toBe(true);
    });
    expect(container.querySelector('iframe')).toBeNull();
    expect(notices).toEqual([]);
  });

  it('still says a kind that is not shown is not shown, and does not frame it', async () => {
    const { source } = watched({ '/data/a.docx': 'x' }, 'external');
    const { notices } = open({ source, path: '/data/a.docx' });
    expect(await screen.findByText(DEFAULT_LABELS.unsupported.document)).toBeTruthy();
    expect(screen.queryByTitle(DEFAULT_LABELS.external.frameTitle)).toBeNull();
    expect(notices).toEqual([
      { code: 'unsupported', path: '/data/a.docx', origin: 'external', detail: 'document' },
    ]);
  });
});

describe('the words', () => {
  it('come from the labels the host gave, over the English ones', async () => {
    const { source } = watched({ 'a.docx': 'x' });
    open({ source, path: 'a.docx', labels: { unsupported: { document: 'Sem Office aqui.' } } });
    expect(await screen.findByText('Sem Office aqui.')).toBeTruthy();
  });
});
