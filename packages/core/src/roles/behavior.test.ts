// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { OFFICIAL_ROLE_IDS } from '../registries/roles.js';
import { OFFICIAL_TOOLS, type ToolDefinition } from '../registries/tools.js';
import { clearActiveRoleRegistry, setActiveRoleRegistry } from './active.js';
import {
  baseRoleOf,
  effectFits,
  effectRank,
  extraRolesOf,
  isCommonTool,
  lowerEffect,
  roleBehaviorOf,
  toolVisibleToRole,
} from './behavior.js';
import { RoleRegistry } from './registry.js';

const BUNDLE = { origin: 'bundle', owner: 'acme' } as const;

function contract(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, name: 'Role', summary: 'Does a thing.', ...extra };
}

function toolOf(name: string): ToolDefinition {
  const found = OFFICIAL_TOOLS.find((tool) => tool.name === name);
  if (found === undefined) throw new Error(`no tool ${name}`);
  return found;
}

afterEach(() => {
  clearActiveRoleRegistry();
});

describe('the ceiling of an effect (Phase 11c, P3)', () => {
  it('orders read < local_write < network < external_write', () => {
    expect(effectRank('read')).toBeLessThan(effectRank('local_write'));
    expect(effectRank('local_write')).toBeLessThan(effectRank('network'));
    expect(effectRank('network')).toBeLessThan(effectRank('external_write'));
  });

  it('fits an effect at or below the ceiling and nothing above it', () => {
    expect(effectFits('read', 'read')).toBe(true);
    expect(effectFits('local_write', 'read')).toBe(false);
    expect(effectFits('local_write', 'local_write')).toBe(true);
    expect(effectFits('network', 'local_write')).toBe(false);
    expect(effectFits('external_write', 'external_write')).toBe(true);
  });

  it('takes the lower of two ceilings', () => {
    expect(lowerEffect('network', 'read')).toBe('read');
    expect(lowerEffect('read', 'network')).toBe('read');
    expect(lowerEffect('local_write', 'local_write')).toBe('local_write');
  });
});

describe('roleBehaviorOf', () => {
  it('knows the 7 official roles with no registry, with the ceiling of their tools', () => {
    for (const id of OFFICIAL_ROLE_IDS) {
      expect(roleBehaviorOf(id)).toMatchObject({ id, origin: 'builtin', base: id });
    }
    expect(roleBehaviorOf('reviewer')?.ceiling).toBe('read');
    expect(roleBehaviorOf('acme/legal')).toBeUndefined();
  });

  it('describes a derived role by its parent and a new role by none', () => {
    const registry = new RoleRegistry();
    registry.register(contract('derived', { extends: 'reviewer', tools: ['http_get'] }), BUNDLE);
    registry.register(contract('fresh', { max_effect: 'local_write' }), BUNDLE);
    setActiveRoleRegistry(registry);
    expect(roleBehaviorOf('acme/derived')).toMatchObject({
      origin: 'bundle',
      base: 'reviewer',
      ceiling: 'read',
      declaredTools: ['http_get'],
    });
    expect(roleBehaviorOf('acme/fresh')).toMatchObject({
      base: null,
      ceiling: 'local_write',
    });
    expect(baseRoleOf('acme/derived')).toBe('reviewer');
    expect(baseRoleOf('acme/fresh')).toBeUndefined();
    expect(baseRoleOf('actor')).toBe('actor');
  });

  it('carries escalates_to', () => {
    const registry = new RoleRegistry();
    registry.register(contract('boss'), BUNDLE);
    registry.register(contract('worker', { escalates_to: 'acme/boss' }), BUNDLE);
    expect(roleBehaviorOf('acme/worker', registry)?.escalatesTo).toBe('acme/boss');
    expect(roleBehaviorOf('acme/boss', registry)?.escalatesTo).toBeUndefined();
  });
});

describe('toolVisibleToRole', () => {
  const registry = new RoleRegistry();
  registry.register(contract('derived', { extends: 'actor' }), BUNDLE);
  registry.register(contract('reader', { tools: ['view_diff'] }), BUNDLE);
  registry.register(contract('bare'), BUNDLE);

  it('lists for an official role what the registry of tools names for it', () => {
    expect(toolVisibleToRole(toolOf('submit_plan'), 'author', registry)).toBe(true);
    expect(toolVisibleToRole(toolOf('submit_plan'), 'reviewer', registry)).toBe(false);
  });

  it('gives a derived role the tools of its parent', () => {
    expect(toolVisibleToRole(toolOf('run_tests'), 'acme/derived', registry)).toBe(true);
    expect(toolVisibleToRole(toolOf('submit_plan'), 'acme/derived', registry)).toBe(false);
  });

  it('gives a new role the common read tools and the ones it declares, and no other', () => {
    expect(isCommonTool(toolOf('read_contract'))).toBe(true);
    expect(isCommonTool(toolOf('run_tests'))).toBe(false);
    expect(toolVisibleToRole(toolOf('read_contract'), 'acme/bare', registry)).toBe(true);
    expect(toolVisibleToRole(toolOf('run_tests'), 'acme/bare', registry)).toBe(false);
    expect(toolVisibleToRole(toolOf('view_diff'), 'acme/bare', registry)).toBe(false);
    expect(toolVisibleToRole(toolOf('view_diff'), 'acme/reader', registry)).toBe(true);
  });

  it('does not list a tool for a role the registry does not have', () => {
    expect(toolVisibleToRole(toolOf('read_contract'), 'acme/ghost', registry)).toBe(false);
  });
});

describe('extraRolesOf', () => {
  it('is empty with no registry and lists only the roles that are not builtin', () => {
    expect(extraRolesOf(null)).toEqual([]);
    const registry = new RoleRegistry();
    registry.register(contract('derived', { extends: 'critic', executors: ['x-low@a/b'] }), BUNDLE);
    registry.register(contract('fresh'), BUNDLE);
    expect(extraRolesOf(registry)).toEqual([
      { id: 'acme/derived', base: 'critic', executors: ['x-low@a/b'] },
      { id: 'acme/fresh', base: null, executors: [] },
    ]);
  });
});
