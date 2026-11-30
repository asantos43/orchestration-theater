// SPDX-License-Identifier: MPL-2.0

/**
 * The path of the script of a `code` step (Phase 9b, P2). [proposta] It is always relative to the
 * folder of the task or of the workflow, and it never leaves it: no absolute path (POSIX, Windows
 * drive or UNC), no `..` segment (with `/` or `\`), no NUL. The same check runs when the definition
 * is validated and again, with the folder in hand, when the step runs.
 */

/** Why a path is refused, or `null` when it is a safe relative path. */
export function relativePathProblem(path: string): string | null {
  if (path.length === 0) return 'the path is empty';
  if (path.includes('\0')) return 'the path has a NUL character';
  if (path.startsWith('/') || path.startsWith('\\')) return 'the path is absolute';
  if (/^[A-Za-z]:/.test(path)) return 'the path has a drive letter';
  if (path.startsWith('~')) return 'the path starts with ~';
  const segments = path.split(/[\\/]/);
  if (segments.includes('..')) return 'the path has a `..` segment';
  if (segments.every((segment) => segment === '' || segment === '.')) {
    return 'the path names no file';
  }
  return null;
}

/** True when {@link relativePathProblem} finds nothing. */
export function isSafeRelativePath(path: string): boolean {
  return relativePathProblem(path) === null;
}
