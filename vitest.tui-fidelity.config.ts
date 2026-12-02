// SPDX-License-Identifier: MPL-2.0
import { defineConfig } from 'vitest/config';
import { alias } from './vitest.config.ts';

// The comparison of the TUI with the mockup (Phase 12, P22a; docs/32): the files
// `packages/tui/fidelity/*.fidelity.tsx` render the four screens of `docs/framework-ideas/mockup/tui.html`
// over `ink-testing-library` and compare them cell by cell. It is run by vitest because the TUI is
// TypeScript with JSX and the workspace packages are found by the same aliases as in the tests, but it
// is not part of `pnpm test` (the files are outside `src/`): `pnpm test:tui-fidelity` and the job
// `tui-fidelity` of the CI run it, and the report goes to `packages/tui/fidelity/out/`.
export default defineConfig({
  resolve: { alias },
  test: {
    name: 'tui-fidelity',
    include: ['packages/tui/fidelity/**/*.fidelity.tsx'],
    // Four screens, each with a fake daemon: slower on a cold start.
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
