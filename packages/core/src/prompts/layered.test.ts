// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { NotFound } from '../errors.js';
import type { PromptLayerKind, ResolvedPrompt } from '../ports/prompt-source.js';
import { OFFICIAL_ROLES } from '../registries/roles.js';
import { OFFICIAL_TOOLS } from '../registries/tools.js';
import { RoleRegistry } from '../roles/registry.js';
import { InMemoryPromptSource } from '../testing/in-memory-prompt-source.js';
import {
  LayeredPromptSource,
  rolePromptOf,
  type LayeredPromptSourceOptions,
  type PromptLayerSource,
} from './layered.js';
import { assemblePrefix } from './prefix.js';
import { assertValidPrompts } from './validate.js';

type Texts = Readonly<Record<string, string>>;

function source(label: string, texts: Texts): PromptLayerSource {
  return { label, source: new InMemoryPromptSource(texts) };
}

/** The 7 official prompts, as the official folder has them. */
function official(): Texts {
  return Object.fromEntries(OFFICIAL_ROLES.map((role) => [role.id, `Official ${role.id}.`]));
}

/** A registry with the 7 official roles and the derived roles given (`acme/<name>` extends `parent`). */
function registryWith(...derived: readonly [string, string][]): RoleRegistry {
  const registry = new RoleRegistry();
  for (const [name, parent] of derived) {
    const result = registry.register(
      { id: name, name, summary: 'A derived role.', extends: parent },
      { origin: 'bundle', owner: 'acme' },
    );
    expect(result.ok).toBe(true);
  }
  return registry;
}

function layered(
  registry: RoleRegistry,
  layers: Partial<Record<PromptLayerKind, readonly PromptLayerSource[]>>,
  options: Partial<LayeredPromptSourceOptions> = {},
): LayeredPromptSource {
  const providers = Object.fromEntries(
    Object.entries(layers).map(([kind, sources]) => [kind, () => Promise.resolve(sources)]),
  );
  return new LayeredPromptSource({
    layers: ['builtin', 'bundle', 'user'],
    providers,
    roles: () => registry.definitions(),
    derivedMode: 'extend',
    onMissing: 'fallback_to_parent',
    ...options,
  });
}

describe('LayeredPromptSource: the order of the layers', () => {
  const registry = registryWith();

  it('the last layer listed wins, per role (the user over the bundle over the official)', async () => {
    const prompts = layered(registry, {
      builtin: [source('builtin', official())],
      bundle: [source('acme', { actor: 'Bundle actor.', critic: 'Bundle critic.' })],
      user: [source('user', { actor: 'User actor.' })],
    });
    expect(await prompts.get('actor')).toBe('User actor.');
    expect(await prompts.get('critic')).toBe('Bundle critic.');
    expect(await prompts.get('reviewer')).toBe('Official reviewer.');
  });

  it('follows `layers`, so a reversed list lets the official one win', async () => {
    const prompts = layered(
      registry,
      {
        builtin: [source('builtin', official())],
        bundle: [source('acme', { actor: 'Bundle actor.' })],
        user: [source('user', { actor: 'User actor.' })],
      },
      { layers: ['user', 'bundle', 'builtin'] },
    );
    expect(await prompts.get('actor')).toBe('Official actor.');
  });

  it('does not read a layer that is not listed', async () => {
    const prompts = layered(
      registry,
      {
        builtin: [source('builtin', official())],
        bundle: [source('acme', { actor: 'Bundle actor.' })],
        user: [source('user', { actor: 'User actor.' })],
      },
      { layers: ['builtin', 'user'] },
    );
    expect(await prompts.get('actor')).toBe('User actor.');
    const withoutUser = layered(
      registry,
      {
        builtin: [source('builtin', official())],
        bundle: [source('acme', { actor: 'Bundle actor.' })],
        user: [source('user', { actor: 'User actor.' })],
      },
      { layers: ['builtin'] },
    );
    expect(await withoutUser.get('actor')).toBe('Official actor.');
  });

  it('between two bundles the one that comes last wins', async () => {
    const prompts = layered(registry, {
      builtin: [source('builtin', official())],
      bundle: [source('first', { actor: 'First.' }), source('second', { actor: 'Second.' })],
    });
    const resolved = await prompts.resolve('actor');
    expect(resolved.text).toBe('Second.');
    expect(resolved).toMatchObject({ layer: 'bundle', source: 'second', mode: 'own' });
  });

  it('lists the roles of every listed layer once', async () => {
    const prompts = layered(registry, {
      builtin: [source('builtin', official())],
      bundle: [source('acme', { 'acme/legal': 'Legal.' })],
      user: [source('user', { actor: 'User actor.' })],
    });
    const roles = await prompts.roles();
    expect(roles).toContain('acme/legal');
    expect(roles.filter((role) => role === 'actor')).toHaveLength(1);
    expect(roles).toHaveLength(OFFICIAL_ROLES.length + 1);
  });

  it('says NotFound for a role no layer has', async () => {
    const prompts = layered(registry, { builtin: [source('builtin', {})] });
    await expect(prompts.get('actor')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('LayeredPromptSource: derived roles (`prompts.derived.mode`)', () => {
  const registry = registryWith(['legal', 'reviewer']);
  const layers = {
    builtin: [source('builtin', official())],
    bundle: [source('acme', { 'acme/legal': 'Also check the clauses.' })],
  };

  it('`extend` appends the text of the derived role to its parent`s', async () => {
    const resolved = await layered(registry, layers).resolve('acme/legal');
    expect(resolved.text).toBe('Official reviewer.\n\nAlso check the clauses.');
    expect(resolved.mode).toBe('extend');
    expect(resolved.parent).toBe('reviewer');
    expect(resolved.parts.map((part) => [part.role, part.layer])).toEqual([
      ['reviewer', 'builtin'],
      ['acme/legal', 'bundle'],
    ]);
  });

  it('`extend` uses the parent prompt the layers decide (the user`s, when there is one)', async () => {
    const prompts = layered(registry, {
      ...layers,
      user: [source('user', { reviewer: 'My reviewer.' })],
    });
    expect((await prompts.get('acme/legal')).startsWith('My reviewer.')).toBe(true);
  });

  it('`replace` swaps the prompt of the parent', async () => {
    const resolved = await layered(registry, layers, { derivedMode: 'replace' }).resolve(
      'acme/legal',
    );
    expect(resolved.text).toBe('Also check the clauses.');
    expect(resolved.mode).toBe('replace');
    expect(resolved.parts).toHaveLength(1);
  });

  it('a role that extends a role the registry has no prompt for still gets its own text', async () => {
    const bare = layered(registry, {
      bundle: [source('acme', { 'acme/legal': 'Only mine.' })],
    });
    expect(await bare.get('acme/legal')).toBe('Only mine.');
  });
});

describe('LayeredPromptSource: a derived role with no prompt (`prompts.on_missing`)', () => {
  const registry = registryWith(['legal', 'reviewer']);
  const layers = { builtin: [source('builtin', official())] };

  it('`fallback_to_parent` takes the prompt of the parent', async () => {
    const resolved = await layered(registry, layers).resolve('acme/legal');
    expect(resolved).toMatchObject({
      text: 'Official reviewer.',
      mode: 'fallback',
      parent: 'reviewer',
      layer: 'builtin',
      role: 'acme/legal',
    });
  });

  it('`fallback_to_parent` lists the derived role among the roles', async () => {
    expect(await layered(registry, layers).roles()).toContain('acme/legal');
  });

  it('`fail` says the role has no prompt', async () => {
    const prompts = layered(registry, layers, { onMissing: 'fail' });
    await expect(prompts.get('acme/legal')).rejects.toThrow(/prompts\.on_missing is "fail"/);
    expect(await prompts.roles()).not.toContain('acme/legal');
  });

  it('a role that extends nothing never falls back', async () => {
    const prompts = layered(registryWith(), { builtin: [source('builtin', {})] });
    await expect(prompts.get('actor')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('LayeredPromptSource: what it tells', () => {
  it('calls `onResolved` once per resolution, with the decisive layer', async () => {
    const told: ResolvedPrompt[] = [];
    const prompts = layered(
      registryWith(['legal', 'reviewer']),
      {
        builtin: [source('builtin', official())],
        user: [source('user', { actor: 'User actor.' })],
      },
      { onResolved: (resolved) => told.push(resolved) },
    );
    await prompts.get('actor');
    await prompts.get('acme/legal');
    expect(told.map((one) => [one.role, one.layer, one.source, one.mode])).toEqual([
      ['actor', 'user', 'user', 'own'],
      ['acme/legal', 'builtin', 'builtin', 'fallback'],
    ]);
  });
});

describe('validation with the dynamic role registry', () => {
  const tools = { list: () => OFFICIAL_TOOLS };

  it('a new role with no prompt takes its parent`s (`fallback_to_parent`) and is valid', async () => {
    const registry = registryWith(['legal', 'reviewer']);
    const prompts = layered(registry, { builtin: [source('builtin', official())] });
    const loaded = await assertValidPrompts(prompts, {
      roles: { list: () => registry.definitions() },
      tools,
    });
    expect(loaded.get('acme/legal')).toBe('Official reviewer.');
  });

  it('a new role with no prompt is a problem when `on_missing` is `fail`', async () => {
    const registry = registryWith(['legal', 'reviewer']);
    const prompts = layered(
      registry,
      { builtin: [source('builtin', official())] },
      { onMissing: 'fail' },
    );
    await expect(
      assertValidPrompts(prompts, { roles: { list: () => registry.definitions() }, tools }),
    ).rejects.toThrow(/prompts\/acme\/legal: .*\[missing_prompt\]/);
  });

  it('a prompt that cites a tool outside its role stays an error, for a derived role too', async () => {
    const registry = registryWith(['legal', 'reviewer']);
    const prompts = layered(registry, {
      builtin: [source('builtin', official())],
      bundle: [source('acme', { 'acme/legal': 'When done call `submit_plan(plan)`.' })],
    });
    await expect(
      assertValidPrompts(prompts, { roles: { list: () => registry.definitions() }, tools }),
    ).rejects.toThrow(/prompts\/acme\/legal: .*\[tool_not_for_role\]/);
  });

  it('a derived role may cite a tool of its parent', async () => {
    const registry = registryWith(['legal', 'actor']);
    const prompts = layered(registry, {
      builtin: [source('builtin', official())],
      bundle: [source('acme', { 'acme/legal': 'Run `run_tests(target)` first.' })],
    });
    await expect(
      assertValidPrompts(prompts, { roles: { list: () => registry.definitions() }, tools }),
    ).resolves.toBeInstanceOf(Map);
  });
});

describe('rolePromptOf and the prefix', () => {
  it('gives the text only for a source that does not resolve', async () => {
    const plain = new InMemoryPromptSource({ actor: 'Plain.' });
    expect(await rolePromptOf(plain, 'actor')).toEqual({ rolePrompt: 'Plain.' });
  });

  it('marks the text that came from a bundle in the prefix, and only that text', async () => {
    const registry = registryWith(['legal', 'reviewer']);
    const prompts = layered(registry, {
      builtin: [source('builtin', official())],
      bundle: [source('acme', { 'acme/legal': 'Also check the clauses.' })],
    });
    const prefix = assemblePrefix({
      role: 'acme/legal',
      ...(await rolePromptOf(prompts, 'acme/legal')),
      tools: OFFICIAL_TOOLS,
    });
    expect(prefix).toContain(
      'Official reviewer.\n\n(The text below comes from the bundle "acme", not from OTheater.)\n\nAlso check the clauses.',
    );
    expect(prefix.match(/comes from the bundle/g)).toHaveLength(1);
  });

  it('leaves the prefix as it was when nothing came from a bundle', async () => {
    const prompts = layered(registryWith(), {
      builtin: [source('builtin', official())],
      user: [source('user', { actor: 'User actor.' })],
    });
    const resolved = await rolePromptOf(prompts, 'actor');
    expect(assemblePrefix({ role: 'actor', ...resolved, tools: OFFICIAL_TOOLS })).toBe(
      assemblePrefix({ role: 'actor', rolePrompt: 'User actor.', tools: OFFICIAL_TOOLS }),
    );
  });
});
