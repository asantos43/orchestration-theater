// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  AnswerPermissionBodySchema,
  AnswerPermissionResultSchema,
  ListPermissionsResultSchema,
  PERMISSION_ROUTES,
  answerPermission,
  listPermissions,
} from './api/permissions.js';
import { API_ROUTES } from './api/registry.js';
import { buildDaemonEvent, validateEventPayload } from './events.js';
import {
  PermissionDeniedPayloadSchema,
  PermissionExpiredPayloadSchema,
  PermissionGrantedPayloadSchema,
  PermissionRequestedPayloadSchema,
} from './permission-events.js';

const requested = {
  requestId: 'q1',
  source: 'direct' as const,
  sessionId: 'direct-1',
  tool: 'Write',
  kind: 'edit',
  paths: ['a.txt'],
  pathCount: 1,
  deadlineAt: '2026-12-04T12:00:00.000Z',
  playId: 'play-1',
  attemptId: 'att-1',
};

describe('the events of the asynchronous approval of permissions (P15, N390)', () => {
  it('accepts the question, with a deadline or with none', () => {
    expect(PermissionRequestedPayloadSchema.parse(requested)).toEqual(requested);
    const noDeadline = { ...requested, deadlineAt: null };
    expect(PermissionRequestedPayloadSchema.parse(noDeadline)).toEqual(noDeadline);
    expect(buildDaemonEvent('permission.requested', requested).type).toBe('permission.requested');
  });

  it('refuses a source it does not know, a missing id and keys it does not list (no title)', () => {
    expect(
      PermissionRequestedPayloadSchema.safeParse({ ...requested, source: 'cloud' }).success,
    ).toBe(false);
    const noId: Partial<typeof requested> = { ...requested };
    delete noId.requestId;
    expect(PermissionRequestedPayloadSchema.safeParse(noId).success).toBe(false);
    expect(PermissionRequestedPayloadSchema.safeParse({ ...requested, title: 'x' }).success).toBe(
      false,
    );
  });

  it('accepts the three ways a question ends', () => {
    const base = { requestId: 'q1', sessionId: 'direct-1', waitedMs: 1_500, attemptId: 'att-1' };
    expect(PermissionGrantedPayloadSchema.parse({ ...base, by: 'producer' })).toEqual({
      ...base,
      by: 'producer',
    });
    expect(PermissionDeniedPayloadSchema.parse({ ...base, by: 'session_ended' }).by).toBe(
      'session_ended',
    );
    expect(PermissionDeniedPayloadSchema.parse({ ...base, by: 'producer' }).by).toBe('producer');
    expect(PermissionExpiredPayloadSchema.parse(base)).toEqual(base);
    expect(PermissionGrantedPayloadSchema.safeParse({ ...base, by: 'deadline' }).success).toBe(
      false,
    );
    expect(PermissionDeniedPayloadSchema.safeParse({ ...base, by: 'deadline' }).success).toBe(
      false,
    );
    expect(PermissionExpiredPayloadSchema.safeParse({ ...base, waitedMs: -1 }).success).toBe(false);
  });

  it('is validated through the registry by event type', () => {
    expect(validateEventPayload('permission.requested', 1, requested)).toEqual(requested);
    expect(() => validateEventPayload('permission.granted', 1, requested)).toThrow();
    expect(() => validateEventPayload('permission.expired', 2, { requestId: 'q' })).toThrow();
  });
});

describe('the routes of the asynchronous approval of permissions (P15, N390)', () => {
  it('are in the registry, with the methods and the paths', () => {
    expect(
      Object.values(PERMISSION_ROUTES).map((route) => [route.id, route.method, route.path]),
    ).toEqual([
      ['listPermissions', 'GET', '/v1/scenarios/:scenarioId/permissions'],
      ['answerPermission', 'POST', '/v1/permissions/:requestId/answer'],
    ]);
    for (const route of [listPermissions, answerPermission]) {
      expect(Object.values(API_ROUTES)).toContain(route);
    }
  });

  it('take only allow or reject as an answer', () => {
    expect(AnswerPermissionBodySchema.parse({ answer: 'allow' })).toEqual({ answer: 'allow' });
    expect(AnswerPermissionBodySchema.parse({ answer: 'reject' })).toEqual({ answer: 'reject' });
    expect(AnswerPermissionBodySchema.safeParse({ answer: 'allow_always' }).success).toBe(false);
    expect(AnswerPermissionBodySchema.safeParse({}).success).toBe(false);
    expect(AnswerPermissionBodySchema.safeParse({ answer: 'allow', extra: 1 }).success).toBe(false);
  });

  it('answer with the verdict and the wait', () => {
    expect(AnswerPermissionResultSchema.parse({ verdict: 'granted', waitedMs: 3 })).toEqual({
      verdict: 'granted',
      waitedMs: 3,
    });
    expect(
      AnswerPermissionResultSchema.safeParse({ verdict: 'expired', waitedMs: 3 }).success,
    ).toBe(false);
  });

  it('list the questions with whether the approval is on', () => {
    const item = {
      id: 'q1',
      scenarioId: 's1',
      source: 'attempt' as const,
      sessionId: 'sess-1',
      title: 'Write a.txt',
      tool: 'Write',
      paths: ['a.txt'],
      pathCount: 1,
      requestedAt: '2026-12-04T11:50:00.000Z',
      deadlineAt: null,
    };
    expect(ListPermissionsResultSchema.parse({ enabled: true, permissions: [item] })).toEqual({
      enabled: true,
      permissions: [item],
    });
    expect(ListPermissionsResultSchema.parse({ enabled: false, permissions: [] })).toEqual({
      enabled: false,
      permissions: [],
    });
    expect(
      ListPermissionsResultSchema.safeParse({
        enabled: true,
        permissions: [{ ...item, command: 'rm -rf' }],
      }).success,
    ).toBe(false);
  });
});
