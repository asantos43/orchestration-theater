// SPDX-License-Identifier: MPL-2.0
/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** [proposta] Where the data comes from (`api` or `sample`); see `data-mode.ts` (P2b of docs/32). */
  readonly VITE_OT_DATA?: string;
}
