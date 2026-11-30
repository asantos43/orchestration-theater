// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { isSafeRelativePath, relativePathProblem } from './code-path.js';

describe('relativePathProblem', () => {
  it('accepts a relative path inside the folder', () => {
    for (const path of [
      'run.js',
      'scripts/run.js',
      './scripts/run.js',
      'a/b/c.sh',
      'dir\\run.py',
    ]) {
      expect(relativePathProblem(path)).toBeNull();
      expect(isSafeRelativePath(path)).toBe(true);
    }
  });

  it('refuses a .. segment, with / or \\', () => {
    for (const path of ['../x.js', 'a/../../x.js', 'a/..', '..\\x.js', 'a\\..\\..\\x.js', '..']) {
      expect(relativePathProblem(path)).toMatch(/\.\./);
    }
  });

  it('allows a name that only contains two dots', () => {
    expect(relativePathProblem('a..b.js')).toBeNull();
    expect(relativePathProblem('..hidden.js')).toBeNull();
  });

  it('refuses absolute paths: POSIX, Windows drive, UNC and root-relative', () => {
    for (const path of [
      '/etc/x.js',
      '\\\\server\\share\\x.js',
      '\\x.js',
      'C:\\x.js',
      'c:/x.js',
      'C:x.js',
    ]) {
      expect(relativePathProblem(path)).not.toBeNull();
      expect(isSafeRelativePath(path)).toBe(false);
    }
  });

  it('refuses ~, NUL, an empty path and a path that names no file', () => {
    for (const path of ['~/x.js', 'a\0b.js', '', '.', './', '//']) {
      expect(relativePathProblem(path)).not.toBeNull();
    }
  });
});
