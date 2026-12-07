// SPDX-License-Identifier: MPL-2.0

/**
 * The lock of the window to the origin of the daemon (Phase 13, P5; docs/33). The page is the web
 * interface of the daemon and nothing else: a navigation to any other origin never happens in the
 * window. A link to a site (`http:` or `https:`) goes to the browser of the system; any other
 * scheme (`file:`, `javascript:`, `data:`, `otheater:`...) goes nowhere.
 */

/** What to do with an address the window was asked to open. */
export type NavigationAction =
  /** It is the daemon's page: the window follows it. */
  | 'allow'
  /** It is a site: the window stays and the system browser opens it. */
  | 'external'
  /** It is neither: nothing happens. */
  | 'block';

/** The origin (`http://127.0.0.1:41500`) of an `http:` or `https:` address, or `undefined`. */
export function originOf(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
  return parsed.origin;
}

/** Whether `url` is an address the system browser may open. */
export function isWebUrl(url: string): boolean {
  return originOf(url) !== undefined;
}

/**
 * The decision for `target`. `allowedOrigin` is the origin of the daemon the window loaded; while
 * it is not known (the window has loaded nothing) every address is `external` or `block`, never `allow`.
 */
export function decideNavigation(
  allowedOrigin: string | undefined,
  target: string,
): NavigationAction {
  const origin = originOf(target);
  if (origin === undefined) return 'block';
  return origin === allowedOrigin ? 'allow' : 'external';
}

/**
 * What a blocked address was, by kind, for `desktop.navigation_blocked`: never the address itself.
 * `other` is any other scheme, and an address that does not parse.
 */
export function navigationKind(url: string): 'file' | 'data' | 'javascript' | 'otheater' | 'other' {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return 'other';
  }
  switch (protocol) {
    case 'file:':
      return 'file';
    case 'data:':
      return 'data';
    case 'javascript:':
      return 'javascript';
    case 'otheater:':
      return 'otheater';
    default:
      return 'other';
  }
}
