// SPDX-License-Identifier: MPL-2.0
import type { ApiRoles } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { dropped, limitFieldText, limitsDraftEdit, mergeEdits, rolesDraftEdits } from './draft.js';
import { LIMIT_KEYS } from './model.js';

function rolesOf(): ApiRoles {
  const executor = (id: string) => ({ id });
  return {
    roles: [
      {
        role: 'critic',
        whenExhausted: 'next',
        executors: [executor('a'), executor('b'), executor('c')],
      },
      { role: 'director', whenExhausted: 'wait', executors: [executor('d')] },
    ],
  } as unknown as ApiRoles;
}

describe('the drafts of the Settings page', () => {
  it('merges the edits in order and says nothing when there is nothing to write', () => {
    expect(mergeEdits([])).toBeUndefined();
    expect(mergeEdits([{}, { set: [] }])).toBeUndefined();
    expect(
      mergeEdits([
        { set: [{ path: ['limits', 'attempts_per_demand'], value: 4 }] },
        { remove: [['limits', 'preset']] },
        { set: [{ path: ['roles', 'critic', 'when_exhausted'], value: 'wait' }] },
      ]),
    ).toEqual({
      set: [
        { path: ['limits', 'attempts_per_demand'], value: 4 },
        { path: ['roles', 'critic', 'when_exhausted'], value: 'wait' },
      ],
      remove: [['limits', 'preset']],
    });
  });

  it('writes only the roles whose order or rule changed', () => {
    const roles = rolesOf();
    expect(rolesDraftEdits(roles, {})).toEqual([]);
    expect(
      rolesDraftEdits(roles, { critic: { executors: ['a', 'b', 'c'], rule: 'next' } }),
    ).toEqual([]);
    expect(
      rolesDraftEdits(roles, {
        critic: { executors: ['c', 'a', 'b'] },
        director: { rule: 'next' },
      }),
    ).toEqual([
      { set: [{ path: ['roles', 'critic', 'executors'], value: ['c', 'a', 'b'] }] },
      { set: [{ path: ['roles', 'director', 'when_exhausted'], value: 'next' }] },
    ]);
    // A role the daemon no longer lists is left out.
    expect(rolesDraftEdits(roles, { gone: { rule: 'wait' } })).toEqual([]);
  });

  it('puts a dragged Executor before or after the one it was dropped on', () => {
    const ids = ['a', 'b', 'c'];
    expect(dropped(ids, 'c', 'a', false)).toEqual(['c', 'a', 'b']);
    expect(dropped(ids, 'a', 'c', true)).toEqual(['b', 'c', 'a']);
    expect(dropped(ids, 'a', 'b', false)).toBeUndefined();
    expect(dropped(ids, 'b', 'a', true)).toBeUndefined();
    expect(dropped(ids, 'a', 'a', true)).toBeUndefined();
    expect(dropped(ids, 'x', 'a', true)).toBeUndefined();
    expect(dropped(ids, 'a', 'x', true)).toBeUndefined();
  });

  it('shows a limit as the text the configuration takes', () => {
    const spec = (key: string) => {
      const found = LIMIT_KEYS.find((item) => item.key === key);
      if (found === undefined) throw new Error(`no limit ${key}`);
      return found;
    };
    expect(limitFieldText(spec('demand_timeout'), 900_000)).toBe('15m');
    expect(limitFieldText(spec('attempts_per_demand'), 3)).toBe('3');
    expect(limitFieldText(spec('preset'), 'moderate')).toBe('moderate');
    expect(limitFieldText(spec('preset'), undefined)).toBe('');
  });

  it('writes the limits that were typed, and nothing at all when one is wrong', () => {
    const limits = { attempts_per_demand: 3, demand_timeout: 900_000, preset: 'moderate' };
    expect(limitsDraftEdit(limits, {})).toEqual({ edit: undefined, invalid: [] });
    // The same text as the daemon's value is not a change.
    expect(limitsDraftEdit(limits, { attempts_per_demand: '3', demand_timeout: '15m' })).toEqual({
      edit: undefined,
      invalid: [],
    });
    expect(
      limitsDraftEdit(limits, {
        attempts_per_demand: ' 5 ',
        demand_timeout: '30 m',
        preset: 'persistent',
      }),
    ).toEqual({
      edit: {
        set: [
          { path: ['limits', 'preset'], value: 'persistent' },
          { path: ['limits', 'attempts_per_demand'], value: 5 },
          { path: ['limits', 'demand_timeout'], value: '30m' },
        ],
      },
      invalid: [],
    });
    // `attempts_per_demand` takes at least 1; a duration needs its unit; a choice must be one of its own.
    expect(
      limitsDraftEdit(limits, { attempts_per_demand: '0', demand_timeout: '30', preset: 'x' }),
    ).toEqual({ edit: undefined, invalid: ['preset', 'attempts_per_demand', 'demand_timeout'] });
  });
});
