// SPDX-License-Identifier: MPL-2.0

/**
 * The client of the documentation server of the example bundle tech-docs (Phase 11c, P16). The
 * server is a small HTTP service that keeps pages:
 *
 * - `PUT /pages/<slug>` with `{title, markdown}` creates or replaces the page and answers
 *   `{id, slug, url, revision}`;
 * - `DELETE /pages/<id>` takes the page back and answers `{removed: true}`;
 * - `GET /pages` answers `{pages: [{id, slug, title, url, revision}]}`.
 *
 * Every call carries `Authorization: Bearer <token>`. Which server and which token is the target
 * the scenario picked (`plugins.docs_publish.target`): the daemon hands the secrets of that target
 * to the process, as `DOCS_SERVER_URL` and `DOCS_SERVER_TOKEN`. [proposta] The example talks only
 * to the loopback, so it can never reach a server on the network by a wrong secret; a real
 * plugin would drop {@link isLoopbackHost}.
 */

export const URL_SECRET = 'DOCS_SERVER_URL';
export const TOKEN_SECRET = 'DOCS_SERVER_TOKEN';

/** The longest a call to the server may take. */
const CALL_TIMEOUT_MS = 10_000;

export type Env = Readonly<Record<string, string | undefined>>;
export type Fetch = typeof fetch;

export interface DocsServerSettings {
  /** The base address of the server, with no trailing slash. */
  readonly url: string;
  readonly token: string;
}

export interface DocsPage {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly url: string;
  readonly revision: number;
}

/** `localhost`, any `127.x.x.x` and `::1`. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Reads the two secrets of the target from the environment of the process. Throws, with the name
 * of what is missing and never its value, when a secret is absent or the address is not a loopback
 * http address.
 */
export function readSettings(env: Env): DocsServerSettings {
  const address = env[URL_SECRET];
  const token = env[TOKEN_SECRET];
  if (address === undefined || address === '') {
    throw new Error(`${URL_SECRET} is not set: set the secrets of the target of the scenario`);
  }
  if (token === undefined || token === '') {
    throw new Error(`${TOKEN_SECRET} is not set: set the secrets of the target of the scenario`);
  }
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error(`${URL_SECRET} is not an address`);
  }
  if (url.protocol !== 'http:' || !isLoopbackHost(url.hostname)) {
    throw new Error(
      `${URL_SECRET} must be an http address on the loopback (this plugin is an example)`,
    );
  }
  return { url: url.origin, token };
}

function fieldOf(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[name]
    : undefined;
}

function asPage(value: unknown): DocsPage {
  const id = fieldOf(value, 'id');
  const slug = fieldOf(value, 'slug');
  const url = fieldOf(value, 'url');
  const revision = fieldOf(value, 'revision');
  if (typeof id !== 'string' || typeof slug !== 'string' || typeof url !== 'string') {
    throw new Error('the documentation server answered a page that is not {id, slug, url}');
  }
  const title = fieldOf(value, 'title');
  return {
    id,
    slug,
    title: typeof title === 'string' ? title : slug,
    url,
    revision: typeof revision === 'number' ? revision : 1,
  };
}

export class DocsClient {
  readonly #settings: DocsServerSettings;
  readonly #fetch: Fetch;

  constructor(settings: DocsServerSettings, fetchImpl: Fetch = fetch) {
    this.#settings = settings;
    this.#fetch = fetchImpl;
  }

  /** Creates the page, or replaces the one with the same slug. */
  async publish(page: {
    readonly slug: string;
    readonly title: string;
    readonly markdown: string;
  }): Promise<DocsPage> {
    const body = await this.#call('PUT', `/pages/${encodeURIComponent(page.slug)}`, {
      title: page.title,
      markdown: page.markdown,
    });
    return asPage(body);
  }

  /** Takes a page back by its id; an id the server does not know is an error. */
  async unpublish(id: string): Promise<{ readonly removed: boolean }> {
    const body = await this.#call('DELETE', `/pages/${encodeURIComponent(id)}`);
    return { removed: fieldOf(body, 'removed') === true };
  }

  async list(): Promise<readonly DocsPage[]> {
    const body = await this.#call('GET', '/pages');
    const pages = fieldOf(body, 'pages');
    if (!Array.isArray(pages))
      throw new Error('the documentation server did not answer a list of pages');
    return pages.map(asPage);
  }

  async #call(method: string, path: string, payload?: unknown): Promise<unknown> {
    const response = await this.#fetch(`${this.#settings.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.#settings.token}`,
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      // The message of the server only: never the request, which carries the token.
      throw new Error(
        `the documentation server answered ${String(response.status)}: ${text.slice(0, 200)}`,
      );
    }
    return text === '' ? {} : (JSON.parse(text) as unknown);
  }
}
