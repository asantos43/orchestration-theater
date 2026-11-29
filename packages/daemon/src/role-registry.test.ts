// SPDX-License-Identifier: MPL-2.0
import {
  clearActiveRoleRegistry,
  knownRoleIds,
  parsePluginManifest,
  RoleRegistry,
  type RoleSource,
} from '@otheater/core';
import {
  ApiRoleSchema,
  DAEMON_EVENT_TYPES,
  SetupRolePlacementSchema,
  validateEventPayload,
} from '@otheater/protocol';
import { validateWorkflow, type WorkflowDefinition } from '@otheater/workflows';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';
import { parseRolesOverride } from './orchestration/role-policy.js';
import { buildDaemonRegistries, defaultRegistryEntries } from './registries.js';
import {
  applyRoleCollisionMode,
  applyRoleSettings,
  checkRolesInConfig,
  installRoleRegistry,
  registerCustomRoles,
  registerRole,
} from './role-registry.js';
import type { SituationSink } from './situations.js';

const BUNDLE: RoleSource = { origin: 'bundle', owner: 'acme' };
const LEGAL = { id: 'legal', name: 'Legal', summary: 'Reads contracts.', extends: 'reviewer' };

/** A sink that keeps what is recorded, to check `role.registered` and `role.rejected`. */
function recordingSink(): { sink: SituationSink; events: { type: string; payload: unknown }[] } {
  const events: { type: string; payload: unknown }[] = [];
  const sink: SituationSink = {
    record: (type, payload) => void events.push({ type, payload }),
  };
  return { sink, events };
}

function agentFlow(role: string): WorkflowDefinition {
  return {
    id: 'agent-flow',
    version: '1.0.0',
    engine: '>=1 <2',
    nodes: { think: { step: 'agent', role, params: { prompt: 'x' } } },
    edges: ['think -> done'],
  };
}

let registry: RoleRegistry;

beforeEach(() => {
  registry = installRoleRegistry();
});

afterEach(() => {
  clearActiveRoleRegistry();
});

describe('a role registered at run time (Phase 11c, P2)', () => {
  it('is refused before it is registered and accepted after, by the API schemas', () => {
    expect(ApiRoleSchema.shape.role.safeParse('acme/legal').success).toBe(false);
    expect(
      SetupRolePlacementSchema.safeParse({ executorId: 'a@b/c', roles: ['acme/legal'] }).success,
    ).toBe(false);
    expect(registerRole({ registry }, LEGAL, BUNDLE).ok).toBe(true);
    expect(ApiRoleSchema.shape.role.safeParse('acme/legal').success).toBe(true);
    expect(
      SetupRolePlacementSchema.safeParse({ executorId: 'a@b/c', roles: ['acme/legal'] }).success,
    ).toBe(true);
  });

  it('is accepted in the configuration only once registered', () => {
    const yaml =
      'roles:\n  acme/legal:\n    executors: [a@b/c]\nresume:\n  package:\n    short_output_roles: [acme/legal]\n';
    expect(() => parseConfig(yaml)).toThrow(/acme\/legal/);
    registerRole({ registry }, LEGAL, BUNDLE);
    const config = parseConfig(yaml);
    expect(config.resume.package.short_output_roles).toEqual(['acme/legal']);
    expect(config.roles['acme/legal']).toEqual({ executors: ['a@b/c'] });
  });

  it('accepts a qualified name in a configOverride, registered or not, and refuses a typo', () => {
    const override = { 'roles.acme/legal.executors': ['a@b/c'] };
    // P3: a qualified <bundle>/<role> is checked against the registry later (roles.unknown_in_config).
    expect(() => parseRolesOverride(override, 'test')).not.toThrow();
    registerRole({ registry }, LEGAL, BUNDLE);
    expect(() => parseRolesOverride(override, 'test')).not.toThrow();
    expect(() => parseRolesOverride({ 'roles.legall.executors': ['a@b/c'] }, 'test')).toThrow();
  });

  it('is accepted in the roles of a tool of a plugin manifest only once registered', () => {
    const manifest = {
      manifest_version: 1,
      id: 'notes-db',
      version: '1.0.0',
      server: { type: 'stdio', command: ['node', 'server.js'] },
      tools: [{ name: 'list_notes', roles: ['acme/legal'], effects: 'read' }],
    };
    expect(parsePluginManifest(manifest).ok).toBe(false);
    registerRole({ registry }, LEGAL, BUNDLE);
    expect(parsePluginManifest(manifest).ok).toBe(true);
  });

  it('is accepted in the agent step, through the roles of the registry', () => {
    const roles = (): readonly string[] => knownRoleIds();
    expect(validateWorkflow(agentFlow('acme/legal'), { roles: roles() }).errors[0]?.code).toBe(
      'unknown_role',
    );
    registerRole({ registry }, LEGAL, BUNDLE);
    expect(validateWorkflow(agentFlow('acme/legal'), { roles: roles() }).errors).toEqual([]);
    // Without `roles`, the default is the registry of the process as well.
    expect(validateWorkflow(agentFlow('acme/legal')).errors).toEqual([]);
    expect(validateWorkflow(agentFlow('wizard')).errors[0]?.code).toBe('unknown_role');
  });

  it('joins the registries the daemon validates', () => {
    registerRole({ registry }, LEGAL, BUNDLE);
    const roles = defaultRegistryEntries().roles.map((role) => role.id);
    expect(roles).toContain('acme/legal');
    expect(() => buildDaemonRegistries()).not.toThrow();
  });
});

describe('the refusals of the role registry', () => {
  it('refuses a protected name and a repeated name, and says why in an event', () => {
    const { sink, events } = recordingSink();
    expect(
      registerRole({ registry, situations: sink }, { ...LEGAL, id: 'author' }, BUNDLE).ok,
    ).toBe(false);
    expect(registerRole({ registry, situations: sink }, LEGAL, BUNDLE).ok).toBe(true);
    expect(registerRole({ registry, situations: sink }, LEGAL, BUNDLE).ok).toBe(false);
    expect(
      registerRole(
        { registry, situations: sink },
        { ...LEGAL, id: 'x', extends: 'acme/legal' },
        BUNDLE,
      ).ok,
    ).toBe(false);
    expect(registerRole({ registry, situations: sink }, { id: 'broken' }, BUNDLE).ok).toBe(false);
    expect(events.map((event) => event.type)).toEqual([
      'role.rejected',
      'role.registered',
      'role.rejected',
      'role.rejected',
      'role.rejected',
    ]);
    expect(events.map((event) => (event.payload as { reason?: string }).reason)).toEqual([
      'protected',
      undefined,
      'collision',
      'unknown_extends',
      'invalid',
    ]);
    for (const event of events) {
      const type = event.type as keyof typeof DAEMON_EVENT_TYPES;
      expect(() =>
        validateEventPayload(type, DAEMON_EVENT_TYPES[type].schemaVersion, event.payload),
      ).not.toThrow();
    }
  });

  it('roles.bundle.on_collision: prefix gives the second one a free name', () => {
    const config = parseConfig('roles:\n  bundle:\n    on_collision: prefix\n');
    applyRoleCollisionMode(registry, config);
    registerRole({ registry }, LEGAL, BUNDLE);
    const second = registerRole({ registry }, LEGAL, BUNDLE);
    expect(second.ok && second.role.id).toBe('acme/legal_2');
  });

  it('roles.bundle.on_collision defaults to reject and refuses another value', () => {
    expect(parseConfig('').roles.bundle).toBeUndefined();
    applyRoleCollisionMode(registry, parseConfig(''));
    expect(registry.collisionMode).toBe('reject');
    expect(() => parseConfig('roles:\n  bundle:\n    on_collision: merge\n')).toThrow();
  });

  it('the seven official roles still work with no change', () => {
    const config = parseConfig('roles:\n  author:\n    executors: [a@b/c]\n');
    expect(config.roles.author).toEqual({ executors: ['a@b/c'] });
    expect(() => parseConfig('roles:\n  wizard:\n    executors: [a@b/c]\n')).toThrow();
  });
});

const USER_CONTRACT = { name: 'Notes', summary: 'Keeps notes.', max_effect: 'local_write' };

describe('the keys of the roles of Phase 11c, P3', () => {
  it('roles.bundle.default_max_effect and escalation have defaults and fixed modes', () => {
    const config = parseConfig('roles:\n  bundle:\n    on_collision: reject\n');
    expect(config.roles.bundle).toEqual({
      on_collision: 'reject',
      default_max_effect: 'read',
      escalation: 'ask_producer',
    });
    expect(() => parseConfig('roles:\n  bundle:\n    default_max_effect: network\n')).toThrow();
    expect(() => parseConfig('roles:\n  bundle:\n    escalation: maybe\n')).toThrow();
  });

  it('roles.plugin_ceiling has no default in the layer and takes bundle, all or off', () => {
    expect(parseConfig('').roles.plugin_ceiling).toBeUndefined();
    for (const mode of ['bundle', 'all', 'off']) {
      expect(parseConfig(`roles:\n  plugin_ceiling: ${mode}\n`).roles.plugin_ceiling).toBe(mode);
    }
    expect(() => parseConfig('roles:\n  plugin_ceiling: some\n')).toThrow();
  });

  it('applyRoleSettings sets the collision mode and the default ceiling of the registry', () => {
    applyRoleSettings(
      registry,
      parseConfig(
        'roles:\n  bundle:\n    default_max_effect: local_write\n    on_collision: prefix\n',
      ),
    );
    expect(registry.defaultMaxEffect).toBe('local_write');
    expect(registry.collisionMode).toBe('prefix');
    const bare = registerRole({ registry }, { id: 'bare', name: 'B', summary: 'S.' }, BUNDLE);
    expect(bare.ok && bare.role.max_effect).toBe('local_write');
    applyRoleSettings(registry, parseConfig(''));
    expect(registry.defaultMaxEffect).toBe('read');
  });

  it('roles.custom registers the roles of the user as user/<name>, and rejects the bad ones', () => {
    const { sink, events } = recordingSink();
    const config = parseConfig(
      [
        'roles:',
        '  custom:',
        '    notes:',
        '      name: Notes',
        '      summary: Keeps notes.',
        '      max_effect: local_write',
        '      tools: [read_contract]',
        '    author_two:',
        '      name: Two',
        '      summary: Another.',
        '      extends: actor',
      ].join('\n'),
    );
    const registered = registerCustomRoles({ registry, situations: sink }, config.roles);
    expect(registered).toEqual(['user/notes', 'user/author_two']);
    expect(registry.get('user/notes')).toMatchObject({
      origin: 'user',
      max_effect: 'local_write',
      tools: ['read_contract'],
    });
    expect(registry.get('user/author_two')?.extends).toBe('actor');
    expect(events.map((event) => event.type)).toEqual(['role.registered', 'role.registered']);
    // A role that is not valid is rejected by the registry (an official name is not a user name
    // here, but a repeated one is a collision) and the rest go on.
    const again = registerCustomRoles(
      { registry, situations: sink },
      { custom: { notes: USER_CONTRACT } },
    );
    expect(again).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      type: 'role.rejected',
      payload: { reason: 'collision' },
    });
  });

  it('roles.custom refuses a key that is not a short snake case name and an unknown field', () => {
    expect(() =>
      parseConfig('roles:\n  custom:\n    Bad-Name:\n      name: X\n      summary: Y.\n'),
    ).toThrow();
    expect(() =>
      parseConfig('roles:\n  custom:\n    ok:\n      name: X\n      summary: Y.\n      id: z\n'),
    ).toThrow();
  });

  it('roles.<bundle>/<role> is read, and roles.unknown_in_config says what a missing role does', () => {
    const yaml = 'roles:\n  acme/gone:\n    executors: [a@b/c]\n';
    const config = parseConfig(yaml);
    expect(config.roles['acme/gone']).toEqual({ executors: ['a@b/c'] });

    const { sink, events } = recordingSink();
    // warn (default): the key is ignored and the situation is an event
    expect(() => {
      checkRolesInConfig({ registry, situations: sink }, config.roles);
    }).not.toThrow();
    expect(events).toEqual([
      { type: 'role.config_unknown', payload: { role: 'acme/gone', mode: 'warn' } },
    ]);
    // reject: the event and then the start-up stops
    const strict = parseConfig(`${yaml}  unknown_in_config: reject\n`);
    expect(() => {
      checkRolesInConfig({ registry, situations: sink }, strict.roles);
    }).toThrow(/acme\/gone/);
    expect(events.at(-1)).toMatchObject({ payload: { mode: 'reject' } });
    // a role that is registered raises nothing
    registerRole({ registry }, { ...LEGAL, id: 'gone' }, BUNDLE);
    const quiet = recordingSink();
    expect(() => {
      checkRolesInConfig({ registry, situations: quiet.sink }, strict.roles);
    }).not.toThrow();
    expect(quiet.events).toEqual([]);
  });

  it('a key that is not a qualified name and not a role is still a typo', () => {
    expect(() => parseConfig('roles:\n  wizard:\n    executors: [a@b/c]\n')).toThrow();
    expect(() => parseConfig('roles:\n  unknown_in_config: ignore\n')).toThrow();
  });
});
