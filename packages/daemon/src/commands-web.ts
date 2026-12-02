// SPDX-License-Identifier: MPL-2.0
import { API_ROUTES, WebCodeSchema } from '@otheater/protocol';
import { readApiToken, readDiscovery } from './api/files.js';
import type { OpenUrl } from './api/web/open-browser.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import type { WEB_OPEN_MODES } from './config.js';
import { dataPaths } from './paths.js';

export type WebOpenMode = (typeof WEB_OPEN_MODES)[number];

export interface WebCommandSeams {
  /** The `fetch` that reaches the daemon; tests give their own. */
  readonly fetch?: typeof fetch;
  /** Opens the address in the browser of the system; tests give a fake (no browser is ever opened). */
  readonly openUrl: OpenUrl;
}

/**
 * `ot web` (Phase 12, P4, D4/N388). The web interface cannot read the token file, and the token
 * must not travel in an address, so this asks the running daemon for a one-use code
 * (`POST /v1/web/codes`, with the token) and opens `http://127.0.0.1:<port>/?code=<code>`; the page
 * trades the code for its cookie. [proposta] `web.open`: `auto` opens the browser and prints the
 * address only when it could not; `print` only prints it; `off` does nothing and says so. The code
 * is never logged and is good once, for `web.session.code_ttl`.
 */
export async function runWebCommand(
  context: CommandContext,
  mode: WebOpenMode,
  seams: WebCommandSeams,
): Promise<number> {
  if (mode === 'off') {
    context.err(context.t('web.off'));
    return EXIT_FAILED;
  }
  const paths = dataPaths(context.dataDir);
  const discovery = await readDiscovery(paths.apiDiscovery);
  if (discovery.kind !== 'live') {
    context.err(context.t('web.noApi'));
    return EXIT_FAILED;
  }
  const token = await readApiToken(paths.apiToken);
  if (token === undefined) {
    context.err(context.t('web.noToken'));
    return EXIT_FAILED;
  }
  const route = API_ROUTES.createWebCode;
  const fetchImpl = seams.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${discovery.info.url}${route.path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    context.err(context.t('web.unreachable', { url: discovery.info.url }));
    return EXIT_FAILED;
  }
  // `web.serve: off` mounts no route: the daemon answers a 404.
  if (response.status === 404) {
    context.err(context.t('web.serveOff'));
    return EXIT_FAILED;
  }
  if (response.status === 401 || response.status === 403) {
    context.err(context.t('web.rejected', { status: response.status }));
    return EXIT_FAILED;
  }
  if (!response.ok) {
    context.err(context.t('web.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  const parsed = WebCodeSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) {
    context.err(context.t('web.failed', { status: response.status }));
    return EXIT_FAILED;
  }
  const address = `${discovery.info.url}/?code=${encodeURIComponent(parsed.data.code)}`;
  const seconds = Math.max(1, Math.round(parsed.data.expiresInMs / 1000));
  if (mode === 'print') {
    context.out(context.t('web.printed', { url: address, seconds }));
    return EXIT_OK;
  }
  try {
    await seams.openUrl(address);
  } catch {
    context.out(context.t('web.openFailed', { url: address, seconds }));
    return EXIT_OK;
  }
  context.out(context.t('web.opened', { seconds }));
  return EXIT_OK;
}
