// SPDX-License-Identifier: MPL-2.0
import { StringDecoder } from 'node:string_decoder';
import type { BangTerminal } from './shell.js';

/** The streams `createBangTerminal` needs (`process.stdin` and `process.stdout` fit; a test gives its own). */
export interface BangStdin {
  readonly isTTY?: boolean | undefined;
  setRawMode?(mode: boolean): unknown;
  ref?(): unknown;
  unref?(): unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  off(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
}

export interface BangStdout {
  readonly columns?: number | undefined;
  readonly rows?: number | undefined;
  write(text: string): unknown;
  on(event: 'resize', listener: () => void): unknown;
  off(event: 'resize', listener: () => void): unknown;
}

/**
 * The terminal of the TUI as the shell of `!` uses it, while Ink is suspended (`suspendTerminal`
 * leaves the keyboard in cooked mode and detached from Ink's reader). [V] Read in `ink/build/ink.js`:
 * `beginSuspend` pauses Ink's input and `endSuspend` takes it back, so what happens between the two
 * is ours: raw mode on, a `data` listener, and the way back in `release`.
 */
export function createBangTerminal(stdin: BangStdin, stdout: BangStdout): BangTerminal {
  return {
    get columns(): number {
      return stdout.columns ?? 80;
    },
    get rows(): number {
      return stdout.rows ?? 24;
    },
    write(text: string): void {
      stdout.write(text);
    },
    takeInput(onData: (data: string) => void): () => void {
      // A chunk may end in the middle of a multi-byte character: the decoder holds the rest.
      const decoder = new StringDecoder('utf8');
      const listener = (chunk: Buffer | string): void => {
        const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
        if (text !== '') onData(text);
      };
      if (stdin.isTTY === true) stdin.setRawMode?.(true);
      stdin.ref?.();
      stdin.on('data', listener);
      stdin.resume();
      return () => {
        stdin.off('data', listener);
        if (stdin.isTTY === true) stdin.setRawMode?.(false);
        stdin.unref?.();
        stdin.pause();
      };
    },
    onResize(listener: () => void): () => void {
      stdout.on('resize', listener);
      return () => {
        stdout.off('resize', listener);
      };
    },
  };
}
