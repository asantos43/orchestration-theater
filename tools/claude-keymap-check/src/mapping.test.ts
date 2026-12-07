// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_UI_REGISTRY } from '@otheater/client';
import { describe, expect, it } from 'vitest';
import { ACTION_ROWS, matchesId } from './mapping.js';

describe('action mapping', () => {
  it('points only to entries that exist in the registry', () => {
    for (const row of ACTION_ROWS) {
      if (row.entry !== null)
        expect(DEFAULT_UI_REGISTRY.entry(row.entry), row.claude).toBeDefined();
    }
  });

  it('names each action and each entry once', () => {
    const names = ACTION_ROWS.map((row) => row.claude);
    expect(new Set(names).size).toBe(names.length);
    const entries = ACTION_ROWS.flatMap((row) => (row.entry === null ? [] : [row.entry]));
    expect(new Set(entries).size).toBe(entries.length);
  });

  it('gives every id a source', () => {
    for (const row of ACTION_ROWS) {
      for (const id of row.ids)
        expect(id, row.claude).toMatch(/^(?:menu|defaults|registry|commands):/);
    }
  });

  it('matches an id exactly or by a pattern with a star', () => {
    expect(matchesId(['registry:a'], 'registry:a')).toBe(true);
    expect(matchesId(['registry:a'], 'registry:ab')).toBe(false);
    expect(matchesId(['registry:*_toggle'], 'registry:some_code_name_toggle')).toBe(true);
    expect(matchesId(['registry:*_toggle'], 'defaults:some_code_name_toggle')).toBe(false);
    expect(matchesId(['registry:*_toggle'], 'registry:_toggle')).toBe(true);
  });
});
