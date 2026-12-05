// SPDX-License-Identifier: MPL-2.0
import { WEB_SESSION_COOKIE, type WebSessionRejectReason } from '@otheater/protocol';
import type { Logger } from '../../logger.js';
import type { SituationSink } from '../../situations.js';
import { ApiFailure, type ApiHandlers } from '../handlers.js';
import type { PairThrottle } from '../pair-throttle.js';
import { webSecurityHeaders } from './headers.js';
import { WebSessions } from './sessions.js';
import { serveStaticFile, webNotBuiltResponse } from './static.js';

export { resolveWebDist, expandHomePath } from './dist.js';
export { contentSecurityPolicy, webSecurityHeaders } from './headers.js';
export { WebSessions } from './sessions.js';
export { resolveStaticFile, staticSegments } from './static.js';

/**
 * The web side of the API (Phase 12, P4, D4/N388): the files of the interface on the same port, and
 * the sign-in by a one-use code that becomes a cookie. `ApiServer` asks it three things: is this a
 * request for a file (then only `Host` is checked), is this the sign-in (no credential but the code),
 * and does this cookie hold a session (the credential of everything else, with an `Origin` equal to
 * the daemon's own). Everything the page asks of the API goes through the same guard as before.
 */

export interface WebGatewayOptions {
  /** `web.session.ttl`, `web.session.code_ttl`, `web.session.max` (ms, ms, count). */
  readonly sessionTtlMs: number;
  readonly codeTtlMs: number;
  readonly maxSessions: number;
  /** The folder of the build (`realpath`), or `undefined`: `/` then answers the "not built" page. */
  readonly distDir: string | undefined;
  /** `api.rejection_events.every`: the window of the rate limit of `web.session.rejected`, in ms. */
  readonly rejectionWindowMs: number;
  readonly now: () => number;
  readonly logger: Logger;
  readonly situations?: SituationSink;
  /** The limit by window of the redeems, shared with the device and the extension (P21c, A5). */
  readonly pairThrottle?: PairThrottle;
  /** The random source of the codes and cookies; a test passes a counter. */
  readonly random?: (size: number) => Buffer;
}

const SIGN_IN_PATH = '/v1/web/session';

/** The paths that are the API (or the scrape) and never a file of the interface. */
function isApiPath(pathname: string): boolean {
  return pathname === '/v1' || pathname.startsWith('/v1/') || pathname === '/metrics';
}

export class WebGateway {
  readonly sessions: WebSessions;
  readonly #options: WebGatewayOptions;
  readonly #rejections = new Map<WebSessionRejectReason, { lastAt: number; suppressed: number }>();
  #port = 0;

  constructor(options: WebGatewayOptions) {
    this.#options = options;
    this.sessions = new WebSessions({
      ttlMs: options.sessionTtlMs,
      codeTtlMs: options.codeTtlMs,
      max: options.maxSessions,
      now: options.now,
      ...(options.random === undefined ? {} : { random: options.random }),
      onEnded: (reason, count) => {
        options.situations?.record('web.session.closed', { reason, count });
        options.logger.info({ reason, count }, 'web sessions ended');
      },
    });
  }

  /** Called by the server once it listens: the port is what the origin and the policy are made of. */
  attach(port: number): void {
    this.#port = port;
  }

  get distDir(): string | undefined {
    return this.#options.distDir;
  }

  /** `http://127.0.0.1:<port>` and `http://localhost:<port>`: the origins of the page itself. */
  isOwnOrigin(origin: string | null): boolean {
    return (
      origin === `http://127.0.0.1:${String(this.#port)}` ||
      origin === `http://localhost:${String(this.#port)}`
    );
  }

  /** A `GET` or `HEAD` outside the API: a file of the interface (or the page of a build that is missing). */
  isStaticRequest(request: Request): boolean {
    if (request.method !== 'GET' && request.method !== 'HEAD') return false;
    return !isApiPath(new URL(request.url).pathname);
  }

  /** `POST /v1/web/session`: the one route that needs neither the token nor a cookie. */
  isSignIn(request: Request): boolean {
    return request.method === 'POST' && new URL(request.url).pathname === SIGN_IN_PATH;
  }

  /** The value of the session cookie of the request, if it carries one. */
  cookieOf(request: Request): string | undefined {
    const header = request.headers.get('cookie');
    if (header === null) return undefined;
    for (const part of header.split(';')) {
      const at = part.indexOf('=');
      if (at < 0) continue;
      if (part.slice(0, at).trim() === WEB_SESSION_COOKIE) {
        const value = part.slice(at + 1).trim();
        return value === '' ? undefined : value;
      }
    }
    return undefined;
  }

  /** The file (or the "not built" page) a static request asks for. */
  async serve(request: Request): Promise<Response> {
    const headers = webSecurityHeaders(this.#port);
    const root = this.#options.distDir;
    if (root === undefined) return webNotBuiltResponse(request.method, headers);
    return serveStaticFile(root, new URL(request.url).pathname, request.method, headers);
  }

  /**
   * `web.session.rejected`, at most once per reason and window, with the count of the ones held back
   * (the same rule as `api.client_rejected`). Never the code, the cookie or the origin sent.
   */
  recordRejected(reason: WebSessionRejectReason): void {
    const { now, rejectionWindowMs, logger, situations } = this.#options;
    const at = now();
    const state = this.#rejections.get(reason);
    if (state === undefined || at - state.lastAt >= rejectionWindowMs) {
      const suppressed = state?.suppressed ?? 0;
      this.#rejections.set(reason, { lastAt: at, suppressed: 0 });
      logger.warn({ reason }, 'a web sign-in was rejected');
      situations?.record('web.session.rejected', { reason, suppressed });
    } else {
      state.suppressed += 1;
      logger.debug({ reason }, 'a web sign-in was rejected');
    }
  }

  /** The `Set-Cookie` of a session: `HttpOnly; SameSite=Strict; Path=/`. [proposta] No `Secure`: it is HTTP on the loopback. */
  #setCookie(value: string, maxAgeSeconds: number): string {
    return `${WEB_SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${String(maxAgeSeconds)}`;
  }

  /** The three routes of `/v1/web`. None is held by the recovery gate: they touch no orchestration state. */
  register(handlers: ApiHandlers): void {
    const { situations } = this.#options;
    handlers.register(
      'createWebCode',
      () => ({ code: this.sessions.issueCode(), expiresInMs: this.sessions.codeTtlMs }),
      { command: false },
    );
    handlers.register(
      'createWebSession',
      ({ body, request }) => {
        const origin = request.headers.get('origin');
        if (origin !== null && !this.isOwnOrigin(origin)) {
          this.recordRejected('bad_origin');
          throw new ApiFailure('forbidden', 'The Origin is not allowed');
        }
        // The window of the failed redeems, shared with the device and the extension (P21c, A5).
        this.#options.pairThrottle?.guard('web');
        const result = this.sessions.redeem(body.code);
        if (!result.ok) {
          this.#options.pairThrottle?.failed();
          this.recordRejected(result.reason);
          throw new ApiFailure('unauthorized', 'The code is not valid', {
            details: { reason: result.reason },
          });
        }
        situations?.record('web.session.opened', { ttlMs: result.ttlMs, active: result.active });
        this.#options.logger.info({ active: result.active }, 'a web session was opened');
        return new Response(JSON.stringify({ created: true, expiresInMs: result.ttlMs }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'set-cookie': this.#setCookie(result.cookie, Math.floor(result.ttlMs / 1000)),
          },
        });
      },
      { command: false },
    );
    handlers.register(
      'deleteWebSession',
      ({ request }) => {
        // With the cookie: this session. With the token only (`ot`, a script): every web session.
        const cookie = this.cookieOf(request);
        if (cookie !== undefined) this.sessions.end(cookie);
        else this.sessions.endAll('logout');
        return new Response(JSON.stringify({ ended: true }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'set-cookie': this.#setCookie('', 0),
          },
        });
      },
      { command: false },
    );
  }
}
