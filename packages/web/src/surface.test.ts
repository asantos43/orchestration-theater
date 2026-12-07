// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { readSurface, rememberSurface, type SurfaceStorage } from './surface.js';

function memoryStorage(initial: Record<string, string> = {}): SurfaceStorage & {
  readonly values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const throwing: SurfaceStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

describe('the surface of the page', () => {
  it('is `web` when nothing says otherwise', () => {
    expect(readSurface('', memoryStorage())).toBe('web');
    expect(readSurface('?data=sample', memoryStorage())).toBe('web');
    expect(readSurface('?surface=other', memoryStorage())).toBe('web');
  });

  it('is `desktop` with `?surface=desktop`, among other parameters', () => {
    expect(readSurface('?surface=desktop', memoryStorage())).toBe('desktop');
    expect(readSurface('?data=sample&surface=desktop', memoryStorage())).toBe('desktop');
  });

  it('keeps `desktop` in the session, and an address without the parameter reads it back', () => {
    const storage = memoryStorage();
    rememberSurface('?code=abc&surface=desktop', storage);
    expect(readSurface('', storage)).toBe('desktop');
    // An address with no parameter leaves what is kept.
    rememberSurface('?other=1', storage);
    expect(readSurface('?other=1', storage)).toBe('desktop');
  });

  it('lets an explicit `surface=web` win over the kept one and clear it', () => {
    const storage = memoryStorage();
    rememberSurface('?surface=desktop', storage);
    expect(readSurface('?surface=web', storage)).toBe('web');
    rememberSurface('?surface=web', storage);
    expect(readSurface('', storage)).toBe('web');
  });

  it('works with no storage and with a storage that throws', () => {
    expect(readSurface('', undefined)).toBe('web');
    expect(readSurface('?surface=desktop', undefined)).toBe('desktop');
    expect(readSurface('', throwing)).toBe('web');
    expect(() => {
      rememberSurface('?surface=desktop', throwing);
      rememberSurface('?surface=desktop', undefined);
    }).not.toThrow();
  });
});
