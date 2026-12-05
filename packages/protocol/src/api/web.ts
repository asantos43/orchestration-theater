// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { defineRoute, defineRoutes } from './route.js';

/**
 * How the web interface signs in (Phase 12, P4; docs/32, D4, N388). The browser cannot read the
 * token file, and the token must never travel in a URL, so the daemon trades a one-use code for a
 * session cookie: `ot web` asks for the code with the token (`POST /v1/web/codes`), opens
 * `http://127.0.0.1:<port>/?code=...`, and the page trades the code for the cookie
 * (`POST /v1/web/session`). The cookie is `HttpOnly; SameSite=Strict; Path=/`, and a request that
 * carries it (and no `Authorization`) must also carry an `Origin` equal to the daemon's own.
 * [proposta] The names, the fields and the lengths.
 */

/** The name of the session cookie. [proposta] */
export const WEB_SESSION_COOKIE = 'ot_session';

/** What `POST /v1/web/codes` answers: the one-use code and how long it is good for. */
export const WebCodeSchema = z.strictObject({
  code: z.string().min(16).max(256),
  /** Milliseconds the code is good for, from the answer (`web.session.code_ttl`). */
  expiresInMs: z.int().min(1),
});
export type WebCode = z.infer<typeof WebCodeSchema>;

export const createWebCode = defineRoute({
  id: 'createWebCode',
  scope: 'owner',
  method: 'POST',
  path: '/v1/web/codes',
  summary: 'One-use code to open the web interface (default 60 s); the page trades it for a cookie',
  response: WebCodeSchema,
});

/** The body of `POST /v1/web/session`: the code `ot web` got. */
export const WebSessionRequestSchema = z.strictObject({ code: WebCodeSchema.shape.code });
export type WebSessionRequest = z.infer<typeof WebSessionRequestSchema>;

/**
 * What `POST /v1/web/session` answers. The cookie itself is in `Set-Cookie`, never in the body.
 * `expiresInMs` is the life of the cookie (`web.session.ttl`).
 */
export const WebSessionSchema = z.strictObject({
  created: z.literal(true),
  expiresInMs: z.int().min(1),
});
export type WebSession = z.infer<typeof WebSessionSchema>;

/**
 * The route that needs no `Authorization` and no cookie: the code in the body is the credential.
 * An expired, used or unknown code is `unauthorized`; a foreign `Origin` is `forbidden`.
 */
export const createWebSession = defineRoute({
  id: 'createWebSession',
  scope: 'owner',
  method: 'POST',
  path: '/v1/web/session',
  summary:
    'Trade a one-use code for the session cookie (HttpOnly, SameSite=Strict); needs no token',
  body: WebSessionRequestSchema,
  response: WebSessionSchema,
  errors: ['rate_limited'],
});

/** What `DELETE /v1/web/session` answers. */
export const WebSessionEndedSchema = z.strictObject({ ended: z.literal(true) });
export type WebSessionEnded = z.infer<typeof WebSessionEndedSchema>;

export const deleteWebSession = defineRoute({
  id: 'deleteWebSession',
  scope: 'owner',
  method: 'DELETE',
  path: '/v1/web/session',
  summary: 'End the session of the cookie; the cookie is cleared',
  response: WebSessionEndedSchema,
});

export const WEB_ROUTES = defineRoutes(createWebCode, createWebSession, deleteWebSession);
