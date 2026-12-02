// SPDX-License-Identifier: MPL-2.0

/*
 * Where the data of the app comes from (P2b of docs/32). [proposta] No daemon key: this is a
 * choice of the build and of the address, not of the person.
 *
 *  - `api`: the app is served by the daemon (P4) and reads its API with the session cookie.
 *  - `sample`: the example data of the mockup (`sample.ts`), with no daemon: `vite dev` and the
 *    fidelity comparison (`packages/web/fidelity`).
 */

export const DATA_MODES = ['api', 'sample'] as const;
export type DataMode = (typeof DATA_MODES)[number];

/** The query parameter that forces the mode, e.g. `?data=sample`. */
export const DATA_MODE_PARAM = 'data';

export interface DataModeInput {
  /** `location.search`. */
  readonly search: string;
  /** `import.meta.env.VITE_OT_DATA`, set when the bundle is built or `vite dev` starts. */
  readonly env?: string | undefined;
  /** `import.meta.env.DEV`: true under `vite dev`. */
  readonly dev?: boolean | undefined;
}

function asMode(value: string | null | undefined): DataMode | undefined {
  return DATA_MODES.find((mode) => mode === value);
}

/**
 * The first that says something wins: the `?data=` parameter, then `VITE_OT_DATA`, then `sample`
 * under `vite dev` and `api` in a built bundle (the one the daemon serves).
 */
export function resolveDataMode(input: DataModeInput): DataMode {
  const fromUrl = asMode(new URLSearchParams(input.search).get(DATA_MODE_PARAM));
  if (fromUrl !== undefined) return fromUrl;
  const fromEnv = asMode(input.env);
  if (fromEnv !== undefined) return fromEnv;
  return input.dev === true ? 'sample' : 'api';
}
