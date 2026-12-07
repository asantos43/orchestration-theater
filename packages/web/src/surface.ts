// SPDX-License-Identifier: MPL-2.0

/*
 * The surface the page runs in (Phase 13, P3): `web` in a browser tab, `desktop` in the window of
 * the app. The shell opens the page with `?surface=desktop` (`ot web --json --surface desktop`);
 * the keys, the palette and the help then follow the `desktop` keymap. The parameter stays in the
 * address (only `code` is taken out of it), and the page also keeps it in the session of the
 * browser so a reload to an address without it, or a navigation inside the app, does not lose it.
 * Without the parameter, and without a kept value, the surface is `web` and nothing changes.
 */

export type WebSurface = 'web' | 'desktop';

/** The query parameter the shell adds to the address. */
export const SURFACE_PARAM = 'surface';

const STORAGE_KEY = 'otheater.web.surface';

/** The subset of `sessionStorage` the page uses; a test passes its own. */
export interface SurfaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserSession(): SurfaceStorage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

function fromSearch(search: string): WebSurface | undefined {
  const value = new URLSearchParams(search).get(SURFACE_PARAM);
  return value === 'desktop' || value === 'web' ? value : undefined;
}

function fromStorage(storage: SurfaceStorage | undefined): WebSurface | undefined {
  try {
    const value = storage?.getItem(STORAGE_KEY);
    return value === 'desktop' ? value : undefined; // `web` is the default, kept or not
  } catch {
    return undefined;
  }
}

/**
 * The surface of the page: the one in the address (`surface=desktop` or `surface=web`) wins, then
 * the one kept in the session of the browser, then `web`. Any other value is ignored.
 */
export function readSurface(
  search: string,
  storage: SurfaceStorage | undefined = browserSession(),
): WebSurface {
  return fromSearch(search) ?? fromStorage(storage) ?? 'web';
}

/**
 * Keeps the surface of the address in the session of the browser: `desktop` is kept, `web` clears
 * the kept one (an explicit `surface=web` is the way back), and an address without the parameter
 * leaves what is kept. A storage that is missing or throws is ignored.
 */
export function rememberSurface(
  search: string,
  storage: SurfaceStorage | undefined = browserSession(),
): void {
  const surface = fromSearch(search);
  if (surface === undefined) return;
  try {
    storage?.setItem(STORAGE_KEY, surface);
  } catch {
    // Without a session storage the address alone carries the surface.
  }
}
