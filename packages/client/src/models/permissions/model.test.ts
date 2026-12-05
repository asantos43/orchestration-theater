// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { pendingPermission } from '../../stores/fixtures.test-support.js';
import {
  PERMISSION_CARD_MAX_PATHS,
  PERMISSION_CHOICE_ANSWER,
  deadlineShare,
  deadlineText,
  isPermissionLive,
  livePermissions,
  permissionCardView,
  permissionCards,
  permissionRemainingMs,
  permissionTotalMs,
} from './model.js';

const NOW = Date.parse('2026-01-01T12:00:00.000Z');
const at = (ms: number): string => new Date(NOW + ms).toISOString();

describe('the deadline of a permission question', () => {
  it('counts the time left and never goes below zero', () => {
    const item = pendingPermission('R1', 'S1', { deadlineAt: at(252_000) });
    expect(permissionRemainingMs(item, NOW)).toBe(252_000);
    expect(permissionRemainingMs(item, NOW + 300_000)).toBe(0);
  });

  it('has no time to count without a deadline or with one that is not a date', () => {
    expect(permissionRemainingMs({ deadlineAt: null }, NOW)).toBeNull();
    expect(permissionRemainingMs({ deadlineAt: 'soon' }, NOW)).toBeNull();
    expect(isPermissionLive({ deadlineAt: null }, NOW)).toBe(true);
    expect(isPermissionLive({ deadlineAt: 'soon' }, NOW)).toBe(true);
  });

  it('gives the whole wait from the request to the deadline', () => {
    const item = pendingPermission('R1', 'S1', {
      requestedAt: at(-60_000),
      deadlineAt: at(240_000),
    });
    expect(permissionTotalMs(item)).toBe(300_000);
    expect(permissionTotalMs({ requestedAt: at(0), deadlineAt: null })).toBeNull();
  });

  it('drops the question at the deadline, without waiting for the event', () => {
    const live = pendingPermission('R1', 'S1', { deadlineAt: at(1) });
    const dead = pendingPermission('R2', 'S1', { deadlineAt: at(0) });
    const open = pendingPermission('R3', 'S1', { deadlineAt: null });
    expect(livePermissions([live, dead, open], NOW).map((item) => item.id)).toEqual(['R1', 'R3']);
  });

  it('writes the time as mm:ss, and as h:mm:ss past the hour', () => {
    expect(deadlineText(252_000)).toBe('04:12');
    expect(deadlineText(251_001)).toBe('04:12');
    expect(deadlineText(0)).toBe('00:00');
    expect(deadlineText(-5)).toBe('00:00');
    expect(deadlineText(3_723_000)).toBe('1:02:03');
  });

  it('gives the share of the wait that is left, from 0 to 1', () => {
    expect(deadlineShare(150, 300)).toBe(0.5);
    expect(deadlineShare(500, 300)).toBe(1);
    expect(deadlineShare(10, 0)).toBe(0);
  });
});

describe('the card of a permission question', () => {
  it('shows what is asked, the paths (at most the limit) and the place in the queue', () => {
    const many = ['a', 'b', 'c', 'd', 'e'];
    const items = [
      pendingPermission('R1', 'S1', { kind: undefined, tool: 'bash', paths: [], pathCount: 0 }),
      pendingPermission('R2', 'S1', {
        paths: many,
        pathCount: 9,
        host: 'example.test',
        requestedAt: at(-1000),
        deadlineAt: at(4000),
      }),
    ];
    const first = permissionCardView(items, 0, NOW);
    expect(first).toMatchObject({ id: 'R1', kind: 'bash', position: 1, total: 2, paths: [] });
    const second = permissionCardView(items, 1, NOW);
    expect(second).toMatchObject({
      id: 'R2',
      kind: 'edit',
      host: 'example.test',
      remainingMs: 4000,
      totalMs: 5000,
      morePaths: 9 - PERMISSION_CARD_MAX_PATHS,
    });
    expect(second?.paths).toEqual(many.slice(0, PERMISSION_CARD_MAX_PATHS));
    expect(permissionCardView(items, 2, NOW)).toBeUndefined();
  });

  it('lists only the live questions, with the queue counted among them', () => {
    const items = [
      pendingPermission('R1', 'S1', { deadlineAt: at(0) }),
      pendingPermission('R2', 'S1', { deadlineAt: at(9000) }),
      pendingPermission('R3', 'S1', { deadlineAt: null }),
    ];
    const cards = permissionCards(items, NOW);
    expect(cards.map((card) => [card.id, card.position, card.total])).toEqual([
      ['R2', 1, 2],
      ['R3', 2, 2],
    ]);
  });

  it('cleans the control characters of the text of the model', () => {
    const item = pendingPermission('R1', 'S1', {
      title: 'Edit\u001b[31m x\u0007',
      paths: ['a\u0000b'],
      host: 'h\u001b]0;x\u0007.test',
    });
    const view = permissionCardView([item], 0, NOW);
    for (const text of [view?.title, view?.paths[0], view?.host]) {
      // eslint-disable-next-line no-control-regex
      expect(text).not.toMatch(/[\u0000-\u001f\u007f]/);
    }
  });

  it('maps the two choices to the two answers of the API', () => {
    expect(PERMISSION_CHOICE_ANSWER).toEqual({ approve: 'allow', deny: 'reject' });
  });
});
