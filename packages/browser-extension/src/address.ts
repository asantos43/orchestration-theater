// SPDX-License-Identifier: MPL-2.0

/**
 * The address of the daemon the extension may talk to (Phase 12, P17 part a). [proposta] Only the
 * loopback: `127.0.0.1` or `localhost`, `http`, with a port. It is the same as the
 * `host_permissions` of the manifest, and the code enforces it too, so a typo or a pasted link to
 * another machine never gets the token of the extension.
 */
export interface DaemonAddress {
  /** `http://127.0.0.1:7777`: no path, no trailing slash. */
  readonly http: string;
  /** `ws://127.0.0.1:7777`. */
  readonly ws: string;
}

const HOSTS = new Set(['127.0.0.1', 'localhost']);

export function parseDaemonAddress(input: string): DaemonAddress | undefined {
  let text = input.trim();
  if (text === '') return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' || !HOSTS.has(url.hostname)) return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  if (url.port === '') return undefined;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return undefined;
  const host = `${url.hostname}:${String(port)}`;
  return { http: `http://${host}`, ws: `ws://${host}` };
}
