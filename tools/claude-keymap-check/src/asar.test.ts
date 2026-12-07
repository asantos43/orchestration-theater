// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { AsarError, bufferSource, parseAsar } from './asar.js';
import { buildAsar } from './synthetic-asar.js';

describe('asar reader', () => {
  const archive = parseAsar(
    bufferSource(
      buildAsar({
        'package.json': '{"version":"1.2.3"}',
        'a/b/main.js': 'console.log(1)',
        'z.txt': 'zz',
      }),
    ),
  );

  it('lists the packed files with / separators', () => {
    expect([...archive.paths].sort()).toEqual(['a/b/main.js', 'package.json', 'z.txt']);
  });

  it('reads a file by path', () => {
    expect(archive.read('a/b/main.js').toString('utf8')).toBe('console.log(1)');
    expect(archive.read('z.txt').toString('utf8')).toBe('zz');
    expect(archive.has('package.json')).toBe(true);
    expect(archive.has('nope.js')).toBe(false);
  });

  it('refuses a path that is not in the archive', () => {
    expect(() => archive.read('nope.js')).toThrow(AsarError);
  });

  it('refuses bytes that are not an archive', () => {
    expect(() => parseAsar(bufferSource(Buffer.from('not an asar at all')))).toThrow(AsarError);
    expect(() => parseAsar(bufferSource(Buffer.alloc(4)))).toThrow(AsarError);
  });

  it('skips unpacked files and links', () => {
    const json = JSON.stringify({
      files: {
        'a.js': { size: 1, offset: '0' },
        'u.node': { size: 9, unpacked: true },
        'l.js': { link: 'a.js' },
      },
    });
    const body = Buffer.from(json, 'utf8');
    const padded = (body.length + 3) & ~3;
    const header = Buffer.alloc(16 + padded);
    header.writeUInt32LE(4, 0);
    header.writeUInt32LE(8 + padded, 4);
    header.writeUInt32LE(4 + padded, 8);
    header.writeUInt32LE(body.length, 12);
    body.copy(header, 16);
    const parsed = parseAsar(bufferSource(Buffer.concat([header, Buffer.from('x')])));
    expect(parsed.paths).toEqual(['a.js']);
  });
});
