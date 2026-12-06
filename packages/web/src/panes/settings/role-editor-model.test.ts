// SPDX-License-Identifier: MPL-2.0
import type { ApiExecutor } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  aliasOfModelId,
  executorIdOf,
  itemsOf,
  newItem,
  resolved,
  sameIds,
  withAdded,
  withEffort,
  withMoved,
  withoutAt,
  type EditorItem,
} from './role-editor-model.js';
import {
  accountsOfDetected,
  accountsOfProfiles,
  DEFAULT_ROLES_WEB_CONFIG,
  rolesConfigOf,
} from './roles-config.js';

/*
 * The model of the role editor (N448, issue #630): the items of a list, the edits (add, effort, remove,
 * move) and what an edit means for the daemon (the ids and the Executors to create).
 */

const PROFILE = 'codex/main';

function executor(model: string, effort: string | null, profileId = PROFILE): ApiExecutor {
  const slash = profileId.indexOf('/');
  return {
    id: executorIdOf(aliasOfModelId(model), effort, profileId),
    profileId,
    client: profileId.slice(0, slash),
    profile: profileId.slice(slash + 1),
    model,
    effort,
    provider: 'openai',
    validity: 'valid',
    invalidReason: null,
    configured: true,
    roles: [],
  };
}

const HIGH = executor('gpt-a', 'high');
const LOW = executor('gpt-a', 'low');
const OTHER = executor('gpt-b', 'medium');

function ids(items: readonly EditorItem[]): string[] {
  return items.map((item) => item.id);
}

describe('the items of a list', () => {
  it('reads an Executor that exists from the Executors, and one that is unknown from its name', () => {
    const items = itemsOf([HIGH.id, 'mystery-low@codex/main'], [HIGH]);
    expect(items[0]).toEqual({
      id: HIGH.id,
      profileId: PROFILE,
      model: 'gpt-a',
      effort: 'high',
      exists: true,
    });
    expect(items[1]).toMatchObject({ profileId: PROFILE, effort: 'low', exists: true });
  });

  it('names the Executor as the daemon does: the alias of the model, the effort, the account', () => {
    expect(aliasOfModelId('openai/GPT 5.1 Codex')).toBe('gpt-5.1-codex');
    expect(executorIdOf('gpt-a', 'high', PROFILE)).toBe('gpt-a-high@codex/main');
    expect(executorIdOf('gpt-a', null, PROFILE)).toBe('gpt-a@codex/main');
  });
});

describe('adding', () => {
  it('uses the Executor that exists and marks the other as new', () => {
    expect(newItem([HIGH], PROFILE, 'gpt-a', 'high')).toMatchObject({ id: HIGH.id, exists: true });
    expect(newItem([HIGH], PROFILE, 'gpt-a', 'medium')).toEqual({
      id: 'gpt-a-medium@codex/main',
      profileId: PROFILE,
      model: 'gpt-a',
      effort: 'medium',
      exists: false,
    });
  });

  it('adds two efforts of a model at the end, or at the start, and never repeats an item', () => {
    const base = itemsOf([OTHER.id], [OTHER]);
    const two = [
      newItem([OTHER], PROFILE, 'gpt-a', 'low'),
      newItem([OTHER], PROFILE, 'gpt-a', 'high'),
    ];
    expect(ids(withAdded(base, two, 'end'))).toEqual([
      OTHER.id,
      'gpt-a-low@codex/main',
      'gpt-a-high@codex/main',
    ]);
    expect(ids(withAdded(base, two, 'start'))).toEqual([
      'gpt-a-low@codex/main',
      'gpt-a-high@codex/main',
      OTHER.id,
    ]);
    expect(withAdded(withAdded(base, two, 'end'), two, 'end')).toHaveLength(3);
  });
});

describe('changing, removing and moving', () => {
  const base = itemsOf([HIGH.id, OTHER.id], [HIGH, LOW, OTHER]);

  it('changes the effort to the Executor that exists, or to a new one with the same name', () => {
    const toLow = withEffort(base, [HIGH, LOW, OTHER], 0, 'low');
    expect(toLow?.[0]).toMatchObject({ id: LOW.id, effort: 'low', exists: true });
    const toMedium = withEffort(base, [HIGH, LOW, OTHER], 0, 'medium');
    expect(toMedium?.[0]).toEqual({
      id: 'gpt-a-medium@codex/main',
      profileId: PROFILE,
      model: 'gpt-a',
      effort: 'medium',
      exists: false,
    });
    expect(ids(toMedium ?? [])[1]).toBe(OTHER.id);
  });

  it('does nothing when the effort is the same or the list would hold the Executor twice', () => {
    expect(withEffort(base, [HIGH, LOW, OTHER], 0, 'high')).toBeUndefined();
    const both = itemsOf([HIGH.id, LOW.id], [HIGH, LOW]);
    expect(withEffort(both, [HIGH, LOW], 0, 'low')).toBeUndefined();
  });

  it('removes an item and moves one up or down, but not out of the list', () => {
    expect(ids(withoutAt(base, 0))).toEqual([OTHER.id]);
    expect(ids(withMoved(base, 0, 1) ?? [])).toEqual([OTHER.id, HIGH.id]);
    expect(ids(withMoved(base, 1, -1) ?? [])).toEqual([OTHER.id, HIGH.id]);
    expect(withMoved(base, 0, -1)).toBeUndefined();
    expect(withMoved(base, 1, 1)).toBeUndefined();
  });
});

describe('what the edit means for the daemon', () => {
  it('lists the ids in order and each Executor to create once', () => {
    const base = itemsOf([HIGH.id], [HIGH]);
    const next = withAdded(
      base,
      [newItem([HIGH], PROFILE, 'gpt-a', 'low'), newItem([HIGH], PROFILE, 'gpt-a', 'medium')],
      'end',
    );
    const meaning = resolved([...next, ...next]);
    expect(meaning.ids).toHaveLength(6);
    expect(meaning.toCreate.map((create) => create.expectedId)).toEqual([
      'gpt-a-low@codex/main',
      'gpt-a-medium@codex/main',
    ]);
    expect(meaning.toCreate[0]).toMatchObject({
      profileId: PROFILE,
      model: 'gpt-a',
      effort: 'low',
    });
    expect(sameIds(base, [HIGH.id])).toBe(true);
    expect(sameIds(next, [HIGH.id])).toBe(false);
  });
});

describe('the keys of the editor', () => {
  it('has the defaults and takes a valid mode, ignoring an unknown one', () => {
    expect(rolesConfigOf({})).toEqual(DEFAULT_ROLES_WEB_CONFIG);
    expect(
      rolesConfigOf({
        web: { roles: { add_at: 'start', add_accounts: 'all', new_executor: 'presets' } },
      }),
    ).toEqual({
      addAt: 'start',
      addAccounts: 'all',
      newExecutor: 'presets',
      effortStart: 'preset',
    });
    expect(rolesConfigOf({ ui: { setup: { effortStart: 'high' } } }).effortStart).toBe('high');
    expect(rolesConfigOf({ ui: { setup: { effortStart: 'low' } } }).effortStart).toBe('preset');
    expect(rolesConfigOf({ web: { roles: { add_at: 'middle' } } }).addAt).toBe('end');
  });

  it('offers the accounts that can serve, or all of them but the removed ones', () => {
    const profiles = [
      { profile: { id: 'codex/a', state: 'active', kind: 'token_plan' }, hasSecret: false },
      { profile: { id: 'codex/b', state: 'active', kind: 'api' }, hasSecret: false },
      { profile: { id: 'codex/c', state: 'removed', kind: 'token_plan' }, hasSecret: false },
    ] as unknown as Parameters<typeof accountsOfProfiles>[0];
    expect(accountsOfProfiles(profiles, 'signed_in').map((account) => account.profileId)).toEqual([
      'codex/a',
    ]);
    expect(accountsOfProfiles(profiles, 'all').map((account) => account.profileId)).toEqual([
      'codex/a',
      'codex/b',
    ]);
    const detected = [
      { profileId: 'codex/a', state: 'active', usable: true },
      { profileId: 'codex/b', state: 'active', usable: false },
    ] as unknown as Parameters<typeof accountsOfDetected>[0];
    expect(accountsOfDetected(detected, 'signed_in')).toHaveLength(1);
    expect(accountsOfDetected(detected, 'all')).toHaveLength(2);
  });
});
