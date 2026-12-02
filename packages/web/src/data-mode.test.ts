// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { resolveDataMode } from './data-mode.js';

describe('the data mode', () => {
  it('is api in a built bundle and sample under vite dev', () => {
    expect(resolveDataMode({ search: '', dev: false })).toBe('api');
    expect(resolveDataMode({ search: '', dev: true })).toBe('sample');
    expect(resolveDataMode({ search: '' })).toBe('api');
  });

  it('follows VITE_OT_DATA over the default', () => {
    expect(resolveDataMode({ search: '', env: 'sample', dev: false })).toBe('sample');
    expect(resolveDataMode({ search: '', env: 'api', dev: true })).toBe('api');
  });

  it('follows ?data= over everything else', () => {
    expect(resolveDataMode({ search: '?data=sample', env: 'api', dev: false })).toBe('sample');
    expect(resolveDataMode({ search: '?code=abc&data=api', env: 'sample', dev: true })).toBe('api');
  });

  it('ignores a value it does not know', () => {
    expect(resolveDataMode({ search: '?data=other', env: 'nope', dev: false })).toBe('api');
    expect(resolveDataMode({ search: '?data=', dev: true })).toBe('sample');
  });
});
