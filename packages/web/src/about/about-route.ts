// SPDX-License-Identifier: MPL-2.0

/*
 * The routes of the screen "Sobre o OTheater" (Phase 13, P12): `#/about` is the screen alone (the
 * small window of the app loads it) and `#/about/splash` is the splash of the first opening, which
 * the app shows over the window that is still loading. [proposta] Like `#/quick` they live in the
 * hash, so the same page serves them and the address never reaches the access log. Inside the app of
 * the web, the same screen opens as an overlay and does not touch the address.
 */

export const ABOUT_HASH = '#/about';
export const ABOUT_SPLASH_HASH = '#/about/splash';

/** Which of the two pages of the screen the hash asks for. */
export type AboutRoute = 'window' | 'splash';

/** The page of the About screen the hash asks for (with or without the closing slash), if any. */
export function aboutRouteOf(hash: string): AboutRoute | undefined {
  if (hash === ABOUT_HASH || hash === `${ABOUT_HASH}/`) return 'window';
  if (hash === ABOUT_SPLASH_HASH || hash === `${ABOUT_SPLASH_HASH}/`) return 'splash';
  return undefined;
}
