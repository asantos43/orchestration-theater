// SPDX-License-Identifier: MPL-2.0
import { API_ROUTES, WebCodeSchema } from '@otheater/protocol';
import { readApiToken, readDiscovery } from './api/files.js';
import type { OpenUrl } from './api/web/open-browser.js';
import { EXIT_FAILED, EXIT_OK, type CommandContext } from './commands.js';
import type { WEB_OPEN_MODES } from './config.js';
import { dataPaths } from './paths.js';

export type WebOpenMode = (typeof WEB_OPEN_MODES)[number];

/**
 * The surface the page runs in (Phase 13, P2). `desktop` is the app: the web page learns it from
 * `surface=desktop` in the address of the code and shows the keys of the desktop. [proposta] Only
 * these two values; `web` is the same as saying nothing.
 */
export const WEB_SURFACES = ['web', 'desktop'] as const;
export type WebSurface = (typeof WEB_SURFACES)[number];

/** What `ot web` can be asked beyond the mode of `web.open`. */
export interface WebCommandOptions {
  /** `--json`: one JSON line with `{ url, expiresAt }`, no browser, whatever `web.open` says. */
  readonly json?: boolean;
  /** `--surface`: `desktop` adds `surface=desktop` to the address. */
  readonly surface?: WebSurface;
}

export interface WebCommandSeams {
  /** The `fetch` that reaches the daemon; tests give their own. */
  readonly fetch?: typeof fetch;
  /** Opens the address in the browser of the system; tests give a fake (no browser is ever opened). */
  readonly openUrl: OpenUrl;
  /** The clock of `expiresAt` in `--json` (epoch milliseconds); tests give their own. */
  readonly now?: () => number;
}

/**
 * `ot web` (Phase 12, P4, D4/N388). The web interface cannot read the token file, and the token
 * must not travel in an address, so this asks the running daemon for a one-use code
 * (`POST /v1/web/codes`, with the token) and opens `http://127.0.0.1:<port>/?code=<code>`; the page
 * trades the code for its cookie. [proposta] `web.open`: `auto` opens the browser and prints the
 * address only when it could not; `print` only prints it; `off` does nothing and says so. The code
 * is never logged and is good once, for `web.session.code_ttl`.
 *
 * Phase 13, P2 (docs/33): `--json` is for the shell of the desktop app, which calls the `ot` that
 * sits next to it and never reads the token. [proposta] It prints exactly one line on the standard
 * output, `{ "url", "expiresAt", "dataDir" }` (the address with the code, when the code stops being good,
 * ISO 8601, and the data folder of the daemon, where the app leaves its presence file for the
 * updates, P8b: the app does not repeat the logic that finds it), opens nothing and ignores `web.open` (the shell decides what to show). A failure is
 * also one line on the standard output, `{ "error": { "code", "message" } }`, with exit code 1; the
 * `code` is one of {@link WEB_JSON_ERROR_CODES}, for the shell to choose its message
 * (`app.desktop.no_service`). With `--surface desktop` the address carries `surface=desktop`.
 */
export const WEB_JSON_ERROR_CODES = [
  'no_daemon',
  'no_token',
  'unreachable',
  'serve_off',
  'rejected',
  'failed',
] as const;
export type WebJsonErrorCode = (typeof WEB_JSON_ERROR_CODES)[number];

export async function runWebCommand(
  context: CommandContext,
  mode: WebOpenMode,
  seams: WebCommandSeams,
  options: WebCommandOptions = {},
): Promise<number> {
  const json = options.json === true;
  /** One failure: a line of text on the error output, or the JSON line of `--json`. */
  const fail = (code: WebJsonErrorCode, message: string): number => {
    if (json) context.out(JSON.stringify({ error: { code, message } }));
    else context.err(message);
    return EXIT_FAILED;
  };
  if (mode === 'off' && !json) {
    context.err(context.t('web.off'));
    return EXIT_FAILED;
  }
  const paths = dataPaths(context.dataDir);
  const discovery = await readDiscovery(paths.apiDiscovery);
  if (discovery.kind !== 'live') return fail('no_daemon', context.t('web.noApi'));
  const token = await readApiToken(paths.apiToken);
  if (token === undefined) return fail('no_token', context.t('web.noToken'));
  const route = API_ROUTES.createWebCode;
  const fetchImpl = seams.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${discovery.info.url}${route.path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    return fail('unreachable', context.t('web.unreachable', { url: discovery.info.url }));
  }
  // `web.serve: off` mounts no route: the daemon answers a 404.
  if (response.status === 404) return fail('serve_off', context.t('web.serveOff'));
  if (response.status === 401 || response.status === 403) {
    return fail('rejected', context.t('web.rejected', { status: response.status }));
  }
  if (!response.ok) return fail('failed', context.t('web.failed', { status: response.status }));
  const parsed = WebCodeSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return fail('failed', context.t('web.failed', { status: response.status }));
  const surface = options.surface === 'desktop' ? '&surface=desktop' : '';
  const address = `${discovery.info.url}/?code=${encodeURIComponent(parsed.data.code)}${surface}`;
  if (json) {
    const expiresAt = new Date((seams.now ?? Date.now)() + parsed.data.expiresInMs).toISOString();
    context.out(JSON.stringify({ url: address, expiresAt, dataDir: paths.dataDir }));
    return EXIT_OK;
  }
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
