// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearPdfPasswords,
  forgetPdfPassword,
  getPdfPassword,
  pdfPasswordKey,
  rememberPdfPassword,
} from './pdfPasswords.js';

afterEach(clearPdfPasswords);

describe('pdfPasswordKey', () => {
  const bytes = (size: number, fill = 1): Uint8Array => new Uint8Array(size).fill(fill);

  it('is the same for the same file', () => {
    expect(pdfPasswordKey('a.pdf', bytes(100))).toBe(pdfPasswordKey('a.pdf', bytes(100)));
  });

  it('changes with the id, the size and the bytes', () => {
    const base = pdfPasswordKey('a.pdf', bytes(100));
    expect(pdfPasswordKey('b.pdf', bytes(100))).not.toBe(base);
    expect(pdfPasswordKey('a.pdf', bytes(101))).not.toBe(base);
    expect(pdfPasswordKey('a.pdf', bytes(100, 2))).not.toBe(base);
  });

  it('looks at the first and the last 4 KiB of a big file, not the middle', () => {
    const big = bytes(20_000);
    const base = pdfPasswordKey('a.pdf', big);
    const middle = big.slice();
    middle[10_000] = 9;
    expect(pdfPasswordKey('a.pdf', middle)).toBe(base);
    const head = big.slice();
    head[0] = 9;
    expect(pdfPasswordKey('a.pdf', head)).not.toBe(base);
    const tail = big.slice();
    tail[19_999] = 9;
    expect(pdfPasswordKey('a.pdf', tail)).not.toBe(base);
  });
});

describe('the remembered passwords', () => {
  it('remembers, forgets and ignores the empty one', () => {
    rememberPdfPassword('k', 'secret');
    expect(getPdfPassword('k')).toBe('secret');
    rememberPdfPassword('k', '');
    expect(getPdfPassword('k')).toBe('secret');
    forgetPdfPassword('k');
    expect(getPdfPassword('k')).toBeUndefined();
  });

  it('keeps at most 32, dropping the oldest, and a read renews an entry', () => {
    for (let i = 0; i < 32; i++) rememberPdfPassword(`k${String(i)}`, 'p');
    expect(getPdfPassword('k0')).toBe('p');
    rememberPdfPassword('k32', 'p');
    expect(getPdfPassword('k0')).toBe('p');
    expect(getPdfPassword('k1')).toBeUndefined();
    expect(getPdfPassword('k32')).toBe('p');
  });

  it('clears them all', () => {
    rememberPdfPassword('a', 'p');
    rememberPdfPassword('b', 'p');
    clearPdfPasswords();
    expect(getPdfPassword('a')).toBeUndefined();
    expect(getPdfPassword('b')).toBeUndefined();
  });
});
