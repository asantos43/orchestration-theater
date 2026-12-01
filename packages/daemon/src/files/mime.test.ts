// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { looksBinary, mimeFromName, mimeOf, SNIFF_BYTES } from './mime.js';

describe('the type of a file', () => {
  it('reads the type from the name, case aside', () => {
    expect(mimeFromName('a.ts')).toEqual({ mime: 'text/typescript', binary: false });
    expect(mimeFromName('README.MD')).toEqual({ mime: 'text/markdown', binary: false });
    expect(mimeFromName('logo.png')).toEqual({ mime: 'image/png', binary: true });
    expect(mimeFromName('doc.pdf')).toEqual({ mime: 'application/pdf', binary: true });
  });

  it('treats an svg as text with an image type', () => {
    expect(mimeFromName('icon.svg')).toEqual({ mime: 'image/svg+xml', binary: false });
  });

  it('says nothing for a name with no known extension, or a dotfile', () => {
    expect(mimeFromName('Makefile')).toBeNull();
    expect(mimeFromName('.gitignore')).toBeNull();
    expect(mimeFromName('a.unknownext')).toBeNull();
  });

  it('decides an unknown name by a NUL in the first bytes', () => {
    expect(mimeOf('Makefile', Buffer.from('all:\n'))).toEqual({
      mime: 'text/plain',
      binary: false,
    });
    expect(mimeOf('blob', Buffer.from([1, 0, 2]))).toEqual({
      mime: 'application/octet-stream',
      binary: true,
    });
  });

  it('lets the name win over the bytes, and looks only at the first bytes', () => {
    expect(mimeOf('a.png', Buffer.from('text'))).toEqual({ mime: 'image/png', binary: true });
    const late = Buffer.alloc(SNIFF_BYTES + 10, 0x61);
    late[SNIFF_BYTES + 5] = 0;
    expect(looksBinary(late)).toBe(false);
    late[10] = 0;
    expect(looksBinary(late)).toBe(true);
  });
});
