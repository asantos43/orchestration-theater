// SPDX-License-Identifier: MPL-2.0
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// What the screen "Sobre o OTheater" says about this build (Phase 13, P12). [proposta] The version
// is the `package.json` one unless `OT_WEB_VERSION` says otherwise; the commit and the time of the
// build only exist when the build sets `OT_WEB_COMMIT` and `OT_WEB_BUILD_TIME` (the release sets all three:
// dist-sea, dist-install-sh and dist-setup, P7b), and the screen reads a missing one as unknown.
const packageJson = JSON.parse(readFileSync(`${import.meta.dirname}/package.json`, 'utf8')) as {
  version: string;
};
const optional = (value: string | undefined): string =>
  value === undefined || value === '' ? 'undefined' : JSON.stringify(value);

// The web app is a static bundle (Phase 12, P2): `vite build` writes `dist/`, which the daemon
// serves (P4). The workspace packages are read from their sources, so `pnpm dev` and `pnpm build`
// work on a fresh checkout, with no `tsc -b` before them (the same choice as vitest.config.ts).
export default defineConfig({
  plugins: [react()],
  define: {
    __OT_WEB_VERSION__: optional(process.env.OT_WEB_VERSION ?? packageJson.version),
    __OT_WEB_COMMIT__: optional(process.env.OT_WEB_COMMIT),
    __OT_WEB_BUILD_TIME__: optional(process.env.OT_WEB_BUILD_TIME),
  },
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
