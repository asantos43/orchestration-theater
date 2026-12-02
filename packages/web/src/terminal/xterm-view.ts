// SPDX-License-Identifier: MPL-2.0

/**
 * The screen of a live terminal session (P13b of docs/32). The panel talks to this interface; the
 * page draws it with xterm.js, loaded when the tab opens, and a test gives a fake one (the DOM of the
 * tests has no canvas).
 */
export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface TerminalView {
  write(data: string): void;
  /** Empties the screen and the scrollback, and moves the cursor home (a session attached again). */
  reset(): void;
  /** Empties the scrollback and keeps the line of the cursor (the "Clear" button). */
  clear(): void;
  focus(): void;
  /** The size that fits the box now, or `undefined` before the box has a size. */
  fit(): TerminalSize | undefined;
  selection(): string;
  clearSelection(): void;
  onData(listener: (data: string) => void): () => void;
  onSelection(listener: () => void): () => void;
  onResize(listener: (size: TerminalSize) => void): () => void;
  dispose(): void;
}

export type CreateTerminalView = (host: HTMLElement) => TerminalView | Promise<TerminalView>;

/** The colors of the screen from the tokens of the page (`--panel-2`, `--text`...), light or dark. */
function themeOf(host: HTMLElement): Record<string, string> {
  const style = getComputedStyle(host);
  const token = (name: string, fallback: string): string => {
    const value = style.getPropertyValue(name).trim();
    return value === '' ? fallback : value;
  };
  const text = token('--text', '#1b1f24');
  const muted = token('--muted', '#5d6672');
  return {
    background: token('--panel-2', '#f1f3f6'),
    foreground: text,
    cursor: text,
    cursorAccent: token('--panel-2', '#f1f3f6'),
    selectionBackground: token('--accent-soft', '#e8ebfb'),
    selectionForeground: text,
    black: muted,
    brightBlack: muted,
    red: token('--err', '#c23b3b'),
    brightRed: token('--err', '#c23b3b'),
    green: token('--ok', '#1f8a5b'),
    brightGreen: token('--ok', '#1f8a5b'),
    yellow: token('--warn', '#b26a00'),
    brightYellow: token('--warn', '#b26a00'),
    blue: token('--accent', '#4a5bd4'),
    brightBlue: token('--accent', '#4a5bd4'),
    magenta: token('--sys', '#6b5bd4'),
    brightMagenta: token('--sys', '#6b5bd4'),
    cyan: token('--info', '#2a78b8'),
    brightCyan: token('--info', '#2a78b8'),
    white: text,
    brightWhite: text,
  };
}

/** The screen drawn by xterm.js 6 and its fit addon, with the colors of the theme of the page. */
export async function createXtermView(host: HTMLElement): Promise<TerminalView> {
  const [{ Terminal }, { FitAddon }] = await Promise.all([
    import('@xterm/xterm'),
    import('@xterm/addon-fit'),
  ]);
  const style = getComputedStyle(host);
  const terminal = new Terminal({
    theme: themeOf(host),
    fontFamily: style.getPropertyValue('--mono').trim() || 'monospace',
    fontSize: 12.5,
    lineHeight: 1.3,
    cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    scrollback: 5000,
    allowProposedApi: false,
  });
  const fitter = new FitAddon();
  terminal.loadAddon(fitter);
  terminal.open(host);

  const fit = (): TerminalSize | undefined => {
    const size = fitter.proposeDimensions();
    if (size === undefined || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) {
      return undefined;
    }
    if (size.cols !== terminal.cols || size.rows !== terminal.rows) fitter.fit();
    return { cols: terminal.cols, rows: terminal.rows };
  };

  // The theme of the page changes by `data-theme` on <html> or by the system's scheme.
  const retheme = (): void => {
    terminal.options.theme = themeOf(host);
  };
  const observer = new MutationObserver(retheme);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const scheme = window.matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change', retheme);
  const resizes = new ResizeObserver(() => {
    fit();
  });
  resizes.observe(host);

  return {
    write: (data) => {
      terminal.write(data);
    },
    reset: () => {
      terminal.reset();
    },
    clear: () => {
      terminal.clear();
    },
    focus: () => {
      terminal.focus();
    },
    fit,
    selection: () => terminal.getSelection(),
    clearSelection: () => {
      terminal.clearSelection();
    },
    onData: (listener) => {
      const sub = terminal.onData(listener);
      return () => {
        sub.dispose();
      };
    },
    onSelection: (listener) => {
      const sub = terminal.onSelectionChange(listener);
      return () => {
        sub.dispose();
      };
    },
    onResize: (listener) => {
      const sub = terminal.onResize(({ cols, rows }) => {
        listener({ cols, rows });
      });
      return () => {
        sub.dispose();
      };
    },
    dispose: () => {
      observer.disconnect();
      scheme.removeEventListener('change', retheme);
      resizes.disconnect();
      terminal.dispose();
    },
  };
}
