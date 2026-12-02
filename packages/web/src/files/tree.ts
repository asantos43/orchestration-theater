// SPDX-License-Identifier: MPL-2.0
import type { ApiFileEntry, ApiFileList } from '@otheater/protocol';

/*
 * The model of the tree of the Files tab (P12c of docs/32): the worktree is listed one folder at a
 * time, each folder in pages (cursor `nextCursor`), and only the folders the person opened are
 * read. A pure reducer and a flattening to rows, so the pane only draws and the behavior is tested
 * with no DOM.
 */

/** The path of the root of the worktree. */
export const ROOT = '';

export interface Folder {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly items: readonly ApiFileEntry[];
  /** The cursor of the next page, or `null` when the folder is complete. */
  readonly nextCursor: string | null;
  /** The next page is being read. */
  readonly loadingMore: boolean;
  /** Why the last read failed (the folder keeps the pages it has). */
  readonly error?: string;
}

export interface TreeState {
  /** Bumped by a reset: an answer of an older generation is ignored. */
  readonly epoch: number;
  readonly folders: Readonly<Record<string, Folder>>;
  /** The folders the person opened (the root is always open). */
  readonly expanded: readonly string[];
}

export const EMPTY_TREE: TreeState = { epoch: 0, folders: {}, expanded: [] };

export type TreeAction =
  | { type: 'reset' }
  | { type: 'loading'; path: string; more: boolean }
  | { type: 'page'; path: string; epoch: number; list: ApiFileList; append: boolean }
  | { type: 'failed'; path: string; epoch: number; message: string }
  | { type: 'expand'; path: string }
  | { type: 'toggle'; path: string };

export function treeReducer(state: TreeState, action: TreeAction): TreeState {
  switch (action.type) {
    case 'reset':
      return { epoch: state.epoch + 1, folders: {}, expanded: [] };
    case 'loading': {
      const known = state.folders[action.path];
      const folder: Folder =
        action.more && known !== undefined
          ? { ...known, loadingMore: true }
          : { status: 'loading', items: [], nextCursor: null, loadingMore: false };
      return { ...state, folders: { ...state.folders, [action.path]: folder } };
    }
    case 'page': {
      if (action.epoch !== state.epoch) return state;
      const known = state.folders[action.path];
      const before = action.append && known !== undefined ? known.items : [];
      const folder: Folder = {
        status: 'ready',
        items: [...before, ...action.list.items],
        nextCursor: action.list.nextCursor,
        loadingMore: false,
      };
      return { ...state, folders: { ...state.folders, [action.path]: folder } };
    }
    case 'failed': {
      if (action.epoch !== state.epoch) return state;
      const known = state.folders[action.path];
      const folder: Folder = {
        status: known !== undefined && known.items.length > 0 ? 'ready' : 'failed',
        items: known?.items ?? [],
        nextCursor: known?.nextCursor ?? null,
        loadingMore: false,
        error: action.message,
      };
      return { ...state, folders: { ...state.folders, [action.path]: folder } };
    }
    case 'expand':
      return state.expanded.includes(action.path)
        ? state
        : { ...state, expanded: [...state.expanded, action.path] };
    case 'toggle':
      return {
        ...state,
        expanded: state.expanded.includes(action.path)
          ? state.expanded.filter((path) => path !== action.path)
          : [...state.expanded, action.path],
      };
  }
}

export type TreeRow =
  | {
      readonly type: 'entry';
      readonly path: string;
      readonly name: string;
      readonly kind: ApiFileEntry['kind'];
      readonly mime: string | null;
      readonly depth: number;
      readonly expanded: boolean;
    }
  | {
      readonly type: 'status';
      readonly key: string;
      readonly parent: string;
      readonly status: 'loading' | 'failed' | 'empty';
      readonly depth: number;
      readonly error?: string;
    }
  | {
      readonly type: 'more';
      readonly key: string;
      readonly parent: string;
      readonly loading: boolean;
      readonly depth: number;
    };

/** The rows the tree draws, top to bottom: a folder's entries, then (if it is open) its own, deeper. */
export function treeRows(state: TreeState): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (path: string, depth: number): void => {
    const folder = state.folders[path];
    if (folder === undefined || folder.status === 'loading') {
      rows.push({
        type: 'status',
        key: `${path}\0loading`,
        parent: path,
        status: 'loading',
        depth,
      });
      return;
    }
    if (folder.status === 'failed') {
      rows.push({
        type: 'status',
        key: `${path}\0failed`,
        parent: path,
        status: 'failed',
        depth,
        ...(folder.error === undefined ? {} : { error: folder.error }),
      });
      return;
    }
    if (folder.items.length === 0) {
      rows.push({ type: 'status', key: `${path}\0empty`, parent: path, status: 'empty', depth });
      return;
    }
    for (const item of folder.items) {
      const isDir = item.kind === 'dir';
      const expanded = isDir && state.expanded.includes(item.path);
      rows.push({
        type: 'entry',
        path: item.path,
        name: item.name,
        kind: item.kind,
        mime: item.mime,
        depth,
        expanded,
      });
      if (expanded) walk(item.path, depth + 1);
    }
    if (folder.nextCursor !== null) {
      rows.push({
        type: 'more',
        key: `${path}\0more`,
        parent: path,
        loading: folder.loadingMore,
        depth,
      });
    }
  };
  walk(ROOT, 0);
  return rows;
}

/** The folders that hold `path`, from the outermost: `a/b/c.ts` is `['a', 'a/b']`. */
export function ancestorsOf(path: string): string[] {
  const parts = path.split('/').filter((part) => part !== '');
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'));
}

/** The glyph of a row, as the mockup draws it: `▾`/`▸` folders, `▨` pictures, `▤` PDFs, `·` the rest. */
export function glyphOf(row: Extract<TreeRow, { type: 'entry' }>): string {
  if (row.kind === 'dir') return row.expanded ? '▾' : '▸';
  if (row.mime?.startsWith('image/') === true) return '▨';
  if (row.mime === 'application/pdf') return '▤';
  return '·';
}
