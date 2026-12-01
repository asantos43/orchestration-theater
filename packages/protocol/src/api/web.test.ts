// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { API_ROUTES } from './registry.js';
import { WebCodeSchema, WebSessionRequestSchema, WEB_SESSION_COOKIE } from './web.js';

describe('the routes of the web sign-in (Phase 12, P4)', () => {
  it('are in the registry, under /v1/web', () => {
    expect(API_ROUTES.createWebCode).toMatchObject({ method: 'POST', path: '/v1/web/codes' });
    expect(API_ROUTES.createWebSession).toMatchObject({ method: 'POST', path: '/v1/web/session' });
    expect(API_ROUTES.deleteWebSession).toMatchObject({
      method: 'DELETE',
      path: '/v1/web/session',
    });
  });

  it('name the cookie, and keep the code out of any answer but its own', () => {
    expect(WEB_SESSION_COOKIE).toBe('ot_session');
    expect(Object.keys(API_ROUTES.createWebSession.response.shape)).toEqual([
      'created',
      'expiresInMs',
    ]);
    expect(Object.keys(WebCodeSchema.shape)).toEqual(['code', 'expiresInMs']);
  });

  it('take a code of 16 to 256 characters and nothing else', () => {
    expect(WebSessionRequestSchema.safeParse({ code: 'x'.repeat(16) }).success).toBe(true);
    expect(WebSessionRequestSchema.safeParse({ code: 'short' }).success).toBe(false);
    expect(WebSessionRequestSchema.safeParse({ code: 'x'.repeat(16), more: 1 }).success).toBe(
      false,
    );
  });
});
