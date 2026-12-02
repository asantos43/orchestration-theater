// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { baseName, memorySource } from './source.js';

describe('baseName', () => {
  it('takes the last part, whatever the separator', () => {
    expect(baseName('a/b/c.txt')).toBe('c.txt');
    expect(baseName('C:\\work\\c.txt')).toBe('c.txt');
    expect(baseName('c.txt')).toBe('c.txt');
  });

  it('ignores a trailing separator and keeps a path with no name as it is', () => {
    expect(baseName('a/b/')).toBe('b');
    expect(baseName('/')).toBe('/');
  });
});

describe('memorySource', () => {
  const files = {
    'src/a.ts': 'const a = 1;',
    'src/lib/b.md': '# b',
    'c.txt': new Uint8Array([1, 2, 3]),
  };

  it('is of the worktree unless it is told otherwise', () => {
    expect(memorySource(files).origin).toBe('worktree');
    expect(memorySource(files, { origin: 'external' }).origin).toBe('external');
  });

  it('gives the type, size and declared media type of a file', async () => {
    const source = memorySource(files, { mediaTypes: { 'c.txt': 'application/x-thing' } });
    expect(await source.stat('src/a.ts')).toEqual({ path: 'src/a.ts', kind: 'file', size: 12 });
    expect(await source.stat('c.txt')).toEqual({
      path: 'c.txt',
      kind: 'file',
      size: 3,
      mediaType: 'application/x-thing',
    });
  });

  it('knows a directory by its prefix, and rejects a path that is nothing', async () => {
    const source = memorySource(files);
    expect((await source.stat('src')).kind).toBe('directory');
    expect((await source.stat('src/lib/')).kind).toBe('directory');
    await expect(source.stat('nope')).rejects.toThrow('no such file');
    await expect(source.read('nope')).rejects.toThrow('no such file');
  });

  it('reads a copy of the bytes', async () => {
    const source = memorySource(files);
    const first = await source.read('c.txt');
    first[0] = 9;
    expect([...(await source.read('c.txt'))]).toEqual([1, 2, 3]);
    expect(new TextDecoder().decode(await source.read('src/a.ts'))).toBe('const a = 1;');
  });

  it('lists the files and the directories of a directory', async () => {
    const source = memorySource(files);
    const root = await source.list('');
    expect(root.map((e) => [e.name, e.kind])).toEqual([
      ['src', 'directory'],
      ['c.txt', 'file'],
    ]);
    const src = await source.list('src');
    expect(src.map((e) => [e.name, e.path, e.kind])).toEqual([
      ['a.ts', 'src/a.ts', 'file'],
      ['lib', 'src/lib', 'directory'],
    ]);
  });

  it('writes by replacing the entry', async () => {
    const source = memorySource(files);
    await source.write('c.txt', new Uint8Array([7]));
    expect((await source.stat('c.txt')).size).toBe(1);
    await source.write('new.txt', new Uint8Array([1, 2]));
    expect((await source.stat('new.txt')).size).toBe(2);
  });
});
