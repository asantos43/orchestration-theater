// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useReducer } from 'react';
import type { WorktreeFileSource } from './file-source.js';
import {
  ancestorsOf,
  EMPTY_TREE,
  ROOT,
  treeReducer,
  treeRows,
  type TreeAction,
  type TreeRow,
} from './tree.js';

/*
 * The tree of the Files tab over a `WorktreeFileSource` (P12c of docs/32): the root is read when the
 * source is given, a folder when it is opened, and the next page of a folder when the person asks.
 */

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Reads one page of one folder and tells the reducer; never rejects. */
async function readFolder(
  source: WorktreeFileSource,
  dispatch: (action: TreeAction) => void,
  path: string,
  after: string | undefined,
  epoch: number,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  try {
    const list = await source.listPage(path, after);
    if (isCurrent()) dispatch({ type: 'page', path, epoch, list, append: after !== undefined });
  } catch (error) {
    if (isCurrent()) dispatch({ type: 'failed', path, epoch, message: messageOf(error) });
  }
}

export interface WorktreeTree {
  readonly rows: readonly TreeRow[];
  /** Opens a closed folder (reading it the first time) or closes an open one. */
  toggle(path: string): void;
  /** Reads the next page of a folder. */
  loadMore(path: string): void;
  /** Tries again a folder that failed. */
  retry(path: string): void;
  /** Starts over: every folder closed, the root read again. */
  reload(): void;
  /** Opens the folders that hold `path`, reading the ones not read yet. */
  reveal(path: string): Promise<void>;
}

export function useWorktreeTree(source: WorktreeFileSource | undefined): WorktreeTree {
  const [state, dispatch] = useReducer(treeReducer, EMPTY_TREE);

  useEffect(() => {
    if (source === undefined) return undefined;
    let current = true;
    dispatch({ type: 'loading', path: ROOT, more: false });
    void readFolder(source, dispatch, ROOT, undefined, state.epoch, () => current);
    return () => {
      current = false;
    };
  }, [source, state.epoch]);

  const load = useCallback(
    async (path: string, more: boolean): Promise<void> => {
      if (source === undefined) return;
      const after = more ? (state.folders[path]?.nextCursor ?? undefined) : undefined;
      if (more && after === undefined) return;
      dispatch({ type: 'loading', path, more });
      await readFolder(source, dispatch, path, after, state.epoch);
    },
    [source, state.epoch, state.folders],
  );

  const toggle = useCallback(
    (path: string) => {
      const opening = !state.expanded.includes(path);
      dispatch({ type: 'toggle', path });
      if (opening && state.folders[path] === undefined) void load(path, false);
    },
    [load, state.expanded, state.folders],
  );

  const loadMore = useCallback(
    (path: string) => {
      void load(path, true);
    },
    [load],
  );

  const retry = useCallback(
    (path: string) => {
      void load(path, false);
    },
    [load],
  );

  const reload = useCallback(() => {
    dispatch({ type: 'reset' });
  }, []);

  const reveal = useCallback(
    async (path: string): Promise<void> => {
      for (const folder of ancestorsOf(path)) {
        dispatch({ type: 'expand', path: folder });
        if (state.folders[folder] === undefined) await load(folder, false);
      }
    },
    [load, state.folders],
  );

  return { rows: treeRows(state), toggle, loadMore, retry, reload, reveal };
}
