// SPDX-License-Identifier: MPL-2.0
import { confinePath, ShellToolRefusal, type PathHost } from '@otheater/core';

/**
 * The path of a file of the worktree as the Arquivos panel and `show_file` ask for it (Phase 12,
 * P12b). [proposta] A path is relative to the worktree, with `/` as the separator. An absolute path,
 * a `..` that climbs out and a symlink that leads out are all `outside_worktree`; a name that
 * `app.files.hidden` hides is `hidden`; a path that does not resolve is `not_found`. None of the
 * answers carries the absolute path of the worktree.
 */

export type PathRefusalReason = 'outside_worktree' | 'hidden' | 'not_found' | 'no_worktree';

export class WorktreePathRefusal extends Error {
  readonly reason: PathRefusalReason;

  constructor(reason: PathRefusalReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'WorktreePathRefusal';
    this.reason = reason;
  }
}

export interface ConfinedPath {
  /** The canonical path of the file on disk. Never leaves the daemon. */
  readonly real: string;
  /** The canonical path of the worktree. */
  readonly root: string;
  /** Relative to the worktree, with `/`; empty for the worktree itself. */
  readonly relative: string;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function looksAbsolute(path: string): boolean {
  return path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(path);
}

function segmentsOf(path: string): string[] {
  return path.split(/[\\/]+/).filter((segment) => segment !== '' && segment !== '.');
}

/**
 * Resolves `requested` against `worktree`, confined to it. Throws {@link WorktreePathRefusal}; the
 * path may not exist yet only for the part `confinePath` appends, so a caller that needs the file
 * to be there checks it after.
 */
export async function confineToWorktree(
  host: PathHost,
  worktree: string,
  requested: string,
  hidden: readonly string[],
): Promise<ConfinedPath> {
  if (requested.includes('\0') || looksAbsolute(requested)) {
    throw new WorktreePathRefusal('outside_worktree', 'The path must be inside the worktree');
  }
  let root: string;
  try {
    root = await host.realpath(worktree);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new WorktreePathRefusal('no_worktree', 'The worktree is not on disk any more', {
        cause: error,
      });
    }
    throw error;
  }
  let real: string;
  try {
    real = await confinePath(host, worktree, requested);
  } catch (error) {
    if (error instanceof ShellToolRefusal) {
      if (error.reason === 'path_escapes' || error.reason === 'symlink_escapes') {
        throw new WorktreePathRefusal('outside_worktree', 'The path leaves the worktree', {
          cause: error,
        });
      }
      throw new WorktreePathRefusal('not_found', 'The path does not resolve', { cause: error });
    }
    throw error;
  }
  const relative = real
    .slice(root.length)
    .replace(/^[\\/]+/, '')
    .split(host.sep)
    .join('/');
  const fold = (value: string): string =>
    host.caseInsensitive === true ? value.toLowerCase() : value;
  const hiddenNames = new Set(hidden.map(fold));
  for (const segment of [...segmentsOf(requested), ...segmentsOf(relative)]) {
    if (hiddenNames.has(fold(segment))) {
      throw new WorktreePathRefusal('hidden', 'The path is hidden by app.files.hidden');
    }
  }
  return { real, root, relative };
}

/** True when a name is one `app.files.hidden` hides. */
export function isHiddenName(host: PathHost, name: string, hidden: readonly string[]): boolean {
  const fold = (value: string): string =>
    host.caseInsensitive === true ? value.toLowerCase() : value;
  const wanted = fold(name);
  return hidden.some((item) => fold(item) === wanted);
}
