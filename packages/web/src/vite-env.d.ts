// SPDX-License-Identifier: MPL-2.0
/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** [proposta] Where the data comes from (`api` or `sample`); see `data-mode.ts` (P2b of docs/32). */
  readonly VITE_OT_DATA?: string;
}

/*
 * [proposta] What `vite.config.ts` defines for the screen "Sobre o OTheater" (Phase 13, P12). In
 * vitest and in a build that does not define them they do not exist: always read them with
 * `typeof X === 'string'` (see `about/about-info.ts`).
 */
declare const __OT_WEB_VERSION__: string | undefined;
declare const __OT_WEB_COMMIT__: string | undefined;
declare const __OT_WEB_BUILD_TIME__: string | undefined;
