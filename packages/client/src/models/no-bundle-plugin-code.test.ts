// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * No code of a bundle or of a plugin runs in the models (P5 of Phase 12) [proposta]. The models and
 * the API wrappers of the tabs Bundles and Plugins moved from the TUI to the client; the guards that
 * the TUI keeps (`no-bundle-code.test.ts`, `no-plugin-code.test.ts`) read only what stayed there.
 * This guard reads the moved sources and fails if one of them could load, spawn or evaluate
 * anything, or touch a Node built-in (the client also runs in a browser).
 */

const here = dirname(fileURLToPath(import.meta.url));
const FILES = [
  'bundles/api.ts',
  'bundles/model.ts',
  'tabs/plugins/api.ts',
  'tabs/plugins/model.ts',
];
const sources = FILES.map((name) => ({ name, text: readFileSync(join(here, name), 'utf8') }));

function imported(text: string): string[] {
  return [...text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');
}

describe('the moved sources of the tabs Bundles and Plugins', () => {
  it('are there to be read', () => {
    expect(sources.map((source) => source.name)).toEqual(FILES);
    for (const { name, text } of sources) expect(text.length, name).toBeGreaterThan(0);
  });

  it('import only the protocol, zod and the client itself, with no Node built-in', () => {
    for (const { name, text } of sources) {
      for (const module of imported(text)) {
        const ok = module.startsWith('.') || module === '@otheater/protocol' || module === 'zod';
        expect(ok, `${name} imports ${module}`).toBe(true);
      }
    }
  });

  it('do not spawn, evaluate or load code', () => {
    const forbidden = [
      /\bchild_process\b/,
      /\bworker_threads\b/,
      /\bnode:/,
      /\beval\s*\(/,
      /\bnew Function\b/,
      /\bimport\s*\(/,
      /\brequire\s*\(/,
      /\bprocess\.env\b/,
    ];
    for (const { name, text } of sources) {
      for (const pattern of forbidden)
        expect(text, `${name} matches ${String(pattern)}`).not.toMatch(pattern);
    }
  });
});
