// SPDX-License-Identifier: MPL-2.0
import type { ApiFileContent } from '@otheater/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorktreeFileSource } from './file-source.js';

/*
 * The file open in the Files tab (P12c of docs/32): it is read fresh from the daemon each time it is
 * opened (the version and `target.active` are of that moment), and again on `reload` (after a save,
 * a conflict or a retry). The viewers then reuse that read through the source.
 */

export type OpenFile =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'ready'; readonly content: ApiFileContent };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export interface OpenFileHandle {
  /** `undefined` while no file is open. */
  readonly file: OpenFile | undefined;
  /** Reads the file again; resolves with the new read, rejects (and keeps the old state) if it fails. */
  readonly reload: () => Promise<ApiFileContent>;
  /** Tries again after a failed first read. */
  readonly retry: () => void;
}

export function useOpenFile(source: WorktreeFileSource, path: string | undefined): OpenFileHandle {
  const [file, setFile] = useState<OpenFile | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (path === undefined) {
      setFile(undefined);
      return undefined;
    }
    let current = true;
    setFile({ status: 'loading' });
    source.content(path).then(
      (content) => {
        if (current) setFile({ status: 'ready', content });
      },
      (error: unknown) => {
        if (current) setFile({ status: 'failed', message: messageOf(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [source, path, attempt]);

  const now = useRef(path);
  useEffect(() => {
    now.current = path;
  }, [path]);

  const reload = useCallback(async (): Promise<ApiFileContent> => {
    if (path === undefined) throw new Error('no file is open');
    const content = await source.content(path);
    // The person may have opened another file while this read was on its way.
    if (now.current === path) setFile({ status: 'ready', content });
    return content;
  }, [source, path]);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  return { file, reload, retry };
}
