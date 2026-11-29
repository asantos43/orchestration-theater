// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { OFFICIAL_ROLE_IDS } from '../registries/roles.js';
import {
  clearActiveRoleRegistry,
  isKnownRole,
  knownRoleIds,
  setActiveRoleRegistry,
} from './active.js';
import { RoleRegistry } from './registry.js';
import { executorRoleIdSchema, roleIdSchema } from './schema.js';

const BUNDLE = { origin: 'bundle', owner: 'acme' } as const;
const USER = { origin: 'user', owner: 'user' } as const;

function contract(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, name: 'Legal', summary: 'Reads contracts.', ...extra };
}

afterEach(() => {
  clearActiveRoleRegistry();
});

describe('RoleRegistry: the official roles', () => {
  it('starts with the 7 official roles as protected builtin entries', () => {
    const registry = new RoleRegistry();
    expect(registry.ids()).toEqual([...OFFICIAL_ROLE_IDS]);
    for (const role of registry.list()) {
      expect(role.origin).toBe('builtin');
      expect(role.owner).toBeNull();
      expect(registry.unregister(role.id)).toBe(false);
    }
    expect(registry.size).toBe(7);
  });

  it('gives the registries the same id and summary list as before', () => {
    const registry = new RoleRegistry();
    expect(registry.definitions().map((role) => role.id)).toEqual([...OFFICIAL_ROLE_IDS]);
  });
});

describe('RoleRegistry.register', () => {
  it('puts a bare name under the prefix of the bundle and keeps the contract', () => {
    const registry = new RoleRegistry();
    const result = registry.register(
      contract('legal', { extends: 'reviewer', tools: ['read_file'], specialties: ['law'] }),
      BUNDLE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.role).toMatchObject({
      id: 'acme/legal',
      origin: 'bundle',
      owner: 'acme',
      extends: 'reviewer',
      specialties: ['law'],
    });
    expect(result.requested).toBe('acme/legal');
    expect(registry.has('acme/legal')).toBe(true);
    expect(registry.ids()).toHaveLength(8);
  });

  it('takes max_effect from the contract, then from the parent, then read', () => {
    const registry = new RoleRegistry();
    const own = registry.register(contract('a', { max_effect: 'network' }), BUNDLE);
    const inherited = registry.register(contract('b', { extends: 'actor' }), BUNDLE);
    const bare = registry.register(contract('c'), BUNDLE);
    expect(own.ok && own.role.max_effect).toBe('network');
    expect(inherited.ok && inherited.role.max_effect).toBe(
      new RoleRegistry().get('actor')?.max_effect,
    );
    expect(bare.ok && bare.role.max_effect).toBe('read');
  });

  it('registers the roles of the user under user/', () => {
    const registry = new RoleRegistry();
    const result = registry.register(contract('notes'), USER);
    expect(result.ok && result.role.id).toBe('user/notes');
  });

  it('refuses an official name as protected, bare or taken by a bundle', () => {
    const registry = new RoleRegistry();
    for (const id of OFFICIAL_ROLE_IDS) {
      const result = registry.register(contract(id), BUNDLE);
      expect(result).toMatchObject({ ok: false, reason: 'protected' });
    }
    expect(registry.size).toBe(7);
  });

  it('refuses a repeated name with the default mode reject', () => {
    const registry = new RoleRegistry();
    expect(registry.register(contract('legal'), BUNDLE).ok).toBe(true);
    expect(registry.register(contract('legal'), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'collision',
      id: 'acme/legal',
    });
    expect(registry.size).toBe(8);
  });

  it('gives a free name with the mode prefix', () => {
    const registry = new RoleRegistry('prefix');
    registry.register(contract('legal'), BUNDLE);
    const second = registry.register(contract('legal'), BUNDLE);
    const third = registry.register(contract('legal'), BUNDLE);
    expect(second.ok && second.role.id).toBe('acme/legal_2');
    expect(second.ok && second.requested).toBe('acme/legal');
    expect(third.ok && third.role.id).toBe('acme/legal_3');
  });

  it('refuses an extends that is not one of the 7 official roles', () => {
    const registry = new RoleRegistry();
    registry.register(contract('base'), BUNDLE);
    expect(registry.register(contract('child', { extends: 'acme/base' }), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'unknown_extends',
    });
    expect(registry.register(contract('child', { extends: 'nobody' }), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'unknown_extends',
    });
  });

  it('refuses an invalid contract, a foreign prefix and a wrong owner', () => {
    const registry = new RoleRegistry();
    expect(registry.register({ id: 'x' }, BUNDLE)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(registry.register(contract('Bad Name'), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(registry.register(contract('other/legal'), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(registry.register(contract('legal', { max_effect: 'root' }), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(registry.register(contract('legal', { surprise: 1 }), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(registry.register(contract('legal'), { origin: 'bundle', owner: 'user' })).toMatchObject(
      { ok: false, reason: 'invalid' },
    );
    expect(registry.register(contract('legal'), { origin: 'user', owner: 'acme' })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(registry.size).toBe(7);
  });
});

describe('RoleRegistry: taking roles out', () => {
  it('unregister takes a role from outside; unregisterOwner takes all of one owner', () => {
    const registry = new RoleRegistry();
    registry.register(contract('a'), BUNDLE);
    registry.register(contract('b'), BUNDLE);
    registry.register(contract('c'), USER);
    expect(registry.unregister('acme/a')).toBe(true);
    expect(registry.unregister('acme/a')).toBe(false);
    expect(registry.unregisterOwner('bundle', 'acme')).toEqual(['acme/b']);
    expect(registry.has('user/c')).toBe(true);
  });
});

describe('the active role registry', () => {
  it('without a registry accepts the 7 official ids and well-formed qualified names', () => {
    expect(knownRoleIds()).toEqual([...OFFICIAL_ROLE_IDS]);
    expect(isKnownRole('author')).toBe(true);
    expect(isKnownRole('acme/legal')).toBe(true);
    expect(isKnownRole('legal')).toBe(false);
    expect(isKnownRole('Acme/Legal')).toBe(false);
  });

  it('with a registry accepts only what it has', () => {
    const registry = new RoleRegistry();
    setActiveRoleRegistry(registry);
    expect(isKnownRole('acme/legal')).toBe(false);
    registry.register(contract('legal'), BUNDLE);
    expect(isKnownRole('acme/legal')).toBe(true);
    expect(knownRoleIds()).toContain('acme/legal');
    clearActiveRoleRegistry(new RoleRegistry());
    expect(isKnownRole('acme/legal')).toBe(true);
  });

  it('roleIdSchema and executorRoleIdSchema follow the registry', () => {
    const registry = new RoleRegistry();
    setActiveRoleRegistry(registry);
    expect(roleIdSchema().safeParse('acme/legal').success).toBe(false);
    registry.register(contract('legal'), BUNDLE);
    expect(roleIdSchema().safeParse('acme/legal').success).toBe(true);
    expect(roleIdSchema().safeParse('director').success).toBe(true);
    expect(executorRoleIdSchema().safeParse('acme/legal').success).toBe(true);
    expect(executorRoleIdSchema().safeParse('director').success).toBe(false);
    expect(roleIdSchema().safeParse('nobody').success).toBe(false);
  });
});

describe('RoleRegistry: the ceiling of a role (Phase 11c, P3)', () => {
  it('a derived role only restricts: the lower of the parent and the declared ceiling', () => {
    const registry = new RoleRegistry();
    const actorCeiling = registry.get('actor')?.max_effect;
    const lowered = registry.register(
      contract('low', { extends: 'actor', max_effect: 'read' }),
      BUNDLE,
    );
    const raised = registry.register(
      contract('high', { extends: 'reviewer', max_effect: 'external_write' }),
      BUNDLE,
    );
    expect(actorCeiling).toBe('external_write');
    expect(lowered.ok && lowered.role.max_effect).toBe('read');
    // The Reviewer reads only: a child cannot give itself more.
    expect(raised.ok && raised.role.max_effect).toBe('read');
  });

  it('a role with no parent and no max_effect takes roles.bundle.default_max_effect', () => {
    const registry = new RoleRegistry();
    expect(registry.defaultMaxEffect).toBe('read');
    registry.setDefaultMaxEffect('local_write');
    const bare = registry.register(contract('bare'), BUNDLE);
    const declared = registry.register(contract('declared', { max_effect: 'network' }), BUNDLE);
    expect(bare.ok && bare.role.max_effect).toBe('local_write');
    // The declared ceiling of a role with no parent is not capped by the default.
    expect(declared.ok && declared.role.max_effect).toBe('network');
  });

  it('the default holds for the roles registered after it', () => {
    const registry = new RoleRegistry();
    registry.register(contract('before'), BUNDLE);
    registry.setDefaultMaxEffect('local_write');
    expect(registry.get('acme/before')?.max_effect).toBe('read');
  });
});

describe('RoleRegistry.check', () => {
  it('gives the result of register and puts nothing in the registry', () => {
    const registry = new RoleRegistry();
    const checked = registry.check(contract('legal'), BUNDLE);
    expect(checked.ok && checked.role.id).toBe('acme/legal');
    expect(registry.has('acme/legal')).toBe(false);
    expect(registry.size).toBe(7);
  });

  it('counts a role as taken, unless the call replaces a role of the same owner', () => {
    const registry = new RoleRegistry();
    registry.register(contract('legal'), BUNDLE);
    expect(registry.check(contract('legal'), BUNDLE)).toMatchObject({
      ok: false,
      reason: 'collision',
    });
    const replacing = registry.check(contract('legal'), BUNDLE, { replacing: true });
    expect(replacing.ok && replacing.role.id).toBe('acme/legal');
    // A role of another origin is never replaced.
    const other = new RoleRegistry();
    other.register(contract('legal'), { origin: 'workflow_package', owner: 'acme' });
    expect(other.check(contract('legal'), BUNDLE, { replacing: true })).toMatchObject({
      ok: false,
      reason: 'collision',
    });
  });

  it('with the mode prefix and replacing, keeps the name of its own earlier version', () => {
    const registry = new RoleRegistry('prefix');
    registry.register(contract('legal'), BUNDLE);
    const again = registry.register(contract('legal'), BUNDLE, { replacing: true });
    expect(again.ok && again.role.id).toBe('acme/legal');
  });
});
