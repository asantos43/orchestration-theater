// SPDX-License-Identifier: MPL-2.0

/*
 * The URL of a scenario on the web (P10 of docs/32): `#/s/<id>`. [proposta] The route is in the
 * hash, not in the path: the daemon serves one page for every path, and a hash never reaches the
 * server, so the id of a scenario stays out of its access log and the link survives a reload and a
 * paste. The browser's own history (back and forward, `Alt+Left` and `Alt+Right`) walks the
 * scenarios that were chosen.
 */

const PREFIX = '#/s/';

/** The hash that opens this scenario. */
export function scenarioHash(id: string): string {
  return PREFIX + encodeURIComponent(id);
}

/** The id of the scenario a hash opens, or `undefined` when the hash is not a scenario route. */
export function scenarioIdFromHash(hash: string): string | undefined {
  if (!hash.startsWith(PREFIX)) return undefined;
  const raw = hash.slice(PREFIX.length);
  if (raw === '') return undefined;
  try {
    const id = decodeURIComponent(raw);
    return id === '' ? undefined : id;
  } catch {
    // A malformed escape (`%E0%A4%A`): not a route.
    return undefined;
  }
}

/** The link that opens this scenario on this page (`copyLink`): the page's address with the route. */
export function scenarioLink(
  location: Pick<Location, 'origin' | 'pathname' | 'search'>,
  id: string,
): string {
  return location.origin + location.pathname + location.search + scenarioHash(id);
}
