// SPDX-License-Identifier: MPL-2.0
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The web app is a static bundle (Phase 12, P2): `vite build` writes `dist/`, which the daemon
// serves (P4). The workspace packages are read from their sources, so `pnpm dev` and `pnpm build`
// work on a fresh checkout, with no `tsc -b` before them (the same choice as vitest.config.ts).
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@otheater/client': `${import.meta.dirname}/../client/src/index.ts`,
      '@otheater/core': `${import.meta.dirname}/../core/src/index.ts`,
      // The package's stylesheet first: the second key would also take `.../styles.css`.
      '@otheater/file-viewers/styles.css': `${import.meta.dirname}/../file-viewers/src/styles.css`,
      '@otheater/file-viewers': `${import.meta.dirname}/../file-viewers/src/index.ts`,
      '@otheater/protocol': `${import.meta.dirname}/../protocol/src/index.ts`,
      '@otheater/workflows': `${import.meta.dirname}/../workflows/src/index.ts`,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
});
