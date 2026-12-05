// SPDX-License-Identifier: MPL-2.0
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

/**
 * Bundles the extension into `dist/extension/` (Phase 12, P17 part a): `node build.ts`, from this
 * folder, with the repo's own esbuild and no other tool. The folder is what "Load unpacked" takes
 * in `opera://extensions` (developer mode) or `chrome://extensions`. [proposta] No minification: the
 * code is small and a stack trace in the worker's console is worth more than a few kilobytes.
 */
const root = import.meta.dirname;
const out = path.join(root, 'dist', 'extension');
mkdirSync(out, { recursive: true });

await build({
  entryPoints: {
    background: path.join(root, 'src', 'background.ts'),
    popup: path.join(root, 'src', 'popup.ts'),
  },
  outdir: out,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome116',
  sourcemap: false,
  logLevel: 'info',
});

copyFileSync(path.join(root, 'manifest.json'), path.join(out, 'manifest.json'));
copyFileSync(path.join(root, 'src', 'popup.html'), path.join(out, 'popup.html'));
