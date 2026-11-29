// SPDX-License-Identifier: MPL-2.0
import { Secret, VaultLocked, type JsonValue, type SecretVault } from '@otheater/core';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { AskApproval } from '../browser/approval.js';
import { captureLogger } from '../test-helpers.js';
import type { ActivePlugin } from './aggregate.js';
import { PluginCallError } from './process-pool.js';
import {
  DEFAULT_PLUGIN_RUNTIME,
  type PluginNotice,
  type PluginRuntimeConfig,
} from './runtime-config.js';
import { PluginSecrets } from './secrets.js';
import { pluginTargetOverrideKey, PluginTargets, scenarioPluginTarget } from './targets.js';
import { fixturePlugin } from './test-plugin-fixture.js';

const TOKEN = 'tok-staging-0123456789';
const OTHER = 'tok-prod-9876543210ab';

/** The fixture plugin with a secret and, when `targets` is given, the targets of the manifest. */
function plugin(targets?: readonly string[]): ActivePlugin {
  const base = fixturePlugin(targets === undefined ? {} : { targets });
  return { ...base, manifest: { ...base.manifest, secrets: ['API_TOKEN'] } };
}

function setup(
  options: {
    runtime?: Partial<PluginRuntimeConfig>;
    answer?: JsonValue;
    /** Nobody to ask: the Producer is not reachable. */
    nobody?: boolean;
    vault?: SecretVault;
  } = {},
) {
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  const vault = options.vault ?? new InMemorySecretVault();
  const { logger, lines } = captureLogger();
  const notices: PluginNotice[] = [];
  const questions: string[] = [];
  const ask: AskApproval | undefined =
    options.nobody === true
      ? undefined
      : (_scenarioId, input) => {
          questions.push(input.questions[0]?.question ?? '');
          return Promise.resolve({
            decisionId: 'd1',
            answer: Promise.resolve(options.answer ?? 'Deny'),
          });
        };
  const targets = new PluginTargets({
    vault,
    scenarios: store.scenarios,
    runtime: () => ({ ...DEFAULT_PLUGIN_RUNTIME, ...options.runtime }),
    logger,
    onNotice: (notice) => notices.push(notice),
    ask,
  });
  const scenario = async (id: string, configOverride: Record<string, unknown>, origin?: string) => {
    await store.scenarios.create({
      id,
      kind: origin === undefined ? 'project' : 'task',
      flowId: 'software',
      name: id,
      folder: '/tmp/work',
      profile: 'software',
      conventions: {},
      configOverride: configOverride as never,
      ...(origin === undefined ? {} : { originScenarioId: origin }),
    });
  };
  return {
    targets,
    vault,
    scenario,
    scenarios: store.scenarios,
    notices,
    questions,
    lines,
    secrets: new PluginSecrets(vault),
  };
}

describe('PluginTargets (Phase 11c, P7)', () => {
  it('a plugin that declares no targets is not touched, and the vault is not read', async () => {
    const get = vi.fn();
    const vault = { get, set: vi.fn(), delete: vi.fn(), list: vi.fn() } as unknown as SecretVault;
    const t = setup({ vault });
    await t.scenario('p1', {});
    expect(await t.targets.resolve(plugin(), 'p1')).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
    expect(t.notices).toEqual([]);
  });

  it('a plugin with no targets and a scenario that picks another one than default is refused', async () => {
    const t = setup();
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'staging' });
    await expect(t.targets.resolve(plugin(), 'p1')).rejects.toBeInstanceOf(PluginCallError);
    expect(t.notices).toEqual([
      {
        kind: 'target_missing',
        plugin: 'demo',
        project: 'p1',
        target: 'staging',
        reason: 'unknown_target',
        outcome: 'refused',
      },
    ]);
    await t.scenario('p2', { [pluginTargetOverrideKey('demo')]: 'default' });
    expect(await t.targets.resolve(plugin(), 'p2')).toBeUndefined();
  });

  it('with no choice the target is plugins.targets.default; the default reads the general key', async () => {
    const t = setup();
    await t.scenario('p1', {});
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN));
    expect(await t.targets.resolve(plugin(['staging']), 'p1')).toBe('default');
  });

  it('the scenario picks the target, flat or nested, and the task overrides its project', async () => {
    const t = setup();
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN), 'staging');
    await t.secrets.set('demo', 'API_TOKEN', new Secret(OTHER), 'prod');
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'staging' });
    await t.scenario('p2', { plugins: { demo: { target: 'prod' } } });
    await t.scenario('task1', { [pluginTargetOverrideKey('demo')]: 'prod' }, 'p1');
    await t.scenario('task2', {}, 'p1');
    const demo = plugin(['staging', 'prod']);
    expect(await t.targets.resolve(demo, 'p1')).toBe('staging');
    expect(await t.targets.resolve(demo, 'p2')).toBe('prod');
    expect(await t.targets.resolve(demo, 'task1')).toBe('prod');
    expect(await t.targets.resolve(demo, 'task2')).toBe('staging');
  });

  it('plugins.targets.default changes the target of a scenario that picks none', async () => {
    const t = setup({ runtime: { defaultTarget: 'staging' } });
    await t.scenario('p1', {});
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN), 'staging');
    expect(await t.targets.resolve(plugin(['staging']), 'p1')).toBe('staging');
  });

  it('a target the manifest does not declare, or a name that is not valid, is refused with the event', async () => {
    const t = setup();
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'nowhere' });
    await t.scenario('p2', { [pluginTargetOverrideKey('demo')]: 'Bad Name' });
    await expect(t.targets.resolve(plugin(['staging']), 'p1')).rejects.toBeInstanceOf(
      PluginCallError,
    );
    await expect(t.targets.resolve(plugin(['staging']), 'p2')).rejects.toBeInstanceOf(
      PluginCallError,
    );
    expect(t.notices.map((n) => (n.kind === 'target_missing' ? [n.target, n.reason] : []))).toEqual(
      [
        ['nowhere', 'unknown_target'],
        ['Bad Name', 'invalid_target'],
      ],
    );
  });

  it('on_missing: fail refuses a target without a secret, once, with names and no value', async () => {
    const t = setup();
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN));
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'prod' });
    const demo = plugin(['prod']);
    const failure = await t.targets.resolve(demo, 'p1').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PluginCallError);
    expect((failure as PluginCallError).code).toBe('unavailable');
    expect((failure as PluginCallError).message).toContain('--target prod');
    await expect(t.targets.resolve(demo, 'p1')).rejects.toBeInstanceOf(PluginCallError);
    expect(t.notices).toEqual([
      {
        kind: 'target_missing',
        plugin: 'demo',
        project: 'p1',
        target: 'prod',
        reason: 'no_secret',
        outcome: 'refused',
        secrets: ['API_TOKEN'],
      },
    ]);
    expect(JSON.stringify([t.notices, t.lines])).not.toContain(TOKEN);
    expect(t.questions).toEqual([]);
    // Once the secret is there, it works, and a later loss is told again.
    await t.secrets.set('demo', 'API_TOKEN', new Secret(OTHER), 'prod');
    expect(await t.targets.resolve(demo, 'p1')).toBe('prod');
  });

  it('the default target with no secret is refused as well, even with on_missing: ask', async () => {
    const t = setup({ runtime: { targetOnMissing: 'ask' }, answer: 'Allow' });
    await t.scenario('p1', {});
    await expect(t.targets.resolve(plugin(['prod']), 'p1')).rejects.toBeInstanceOf(PluginCallError);
    expect(t.questions).toEqual([]);
    expect(t.notices).toHaveLength(1);
  });

  it('on_missing: ask, and the Producer allows: the default target is used, and it is remembered', async () => {
    const t = setup({ runtime: { targetOnMissing: 'ask' }, answer: 'Allow' });
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN));
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'prod' });
    const demo = plugin(['prod']);
    expect(await t.targets.resolve(demo, 'p1')).toBe('default');
    expect(await t.targets.resolve(demo, 'p1')).toBe('default');
    expect(t.questions).toHaveLength(1);
    expect(t.questions[0]).toContain('"prod"');
    expect(t.notices).toEqual([
      {
        kind: 'target_missing',
        plugin: 'demo',
        project: 'p1',
        target: 'prod',
        reason: 'no_secret',
        outcome: 'fallback',
        fallback: 'default',
        secrets: ['API_TOKEN'],
      },
    ]);
  });

  it('on_missing: ask, and the Producer denies: refused, and not asked again', async () => {
    const t = setup({ runtime: { targetOnMissing: 'ask' }, answer: 'Deny' });
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN));
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'prod' });
    const demo = plugin(['prod']);
    await expect(t.targets.resolve(demo, 'p1')).rejects.toBeInstanceOf(PluginCallError);
    await expect(t.targets.resolve(demo, 'p1')).rejects.toBeInstanceOf(PluginCallError);
    expect(t.questions).toHaveLength(1);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toMatchObject({ outcome: 'refused', reason: 'no_secret' });
  });

  it('on_missing: ask with nobody to ask is a refusal', async () => {
    const t = setup({ runtime: { targetOnMissing: 'ask' }, nobody: true });
    await t.secrets.set('demo', 'API_TOKEN', new Secret(TOKEN));
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'prod' });
    await expect(t.targets.resolve(plugin(['prod']), 'p1')).rejects.toBeInstanceOf(PluginCallError);
  });

  it('a locked vault is left to the start of the server, with no notice', async () => {
    const vault = {
      get: () => Promise.reject(new VaultLocked('locked')),
      set: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(),
    } as unknown as SecretVault;
    const t = setup({ vault });
    await t.scenario('p1', {});
    expect(await t.targets.resolve(plugin(['prod']), 'p1')).toBe('default');
    expect(t.notices).toEqual([]);
  });

  it('a plugin with targets and no secret declared needs no vault', async () => {
    const get = vi.fn();
    const vault = { get, set: vi.fn(), delete: vi.fn(), list: vi.fn() } as unknown as SecretVault;
    const t = setup({ vault });
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'prod' });
    const base = fixturePlugin({ targets: ['prod'] });
    expect(await t.targets.resolve(base, 'p1')).toBe('prod');
    expect(get).not.toHaveBeenCalled();
  });
});

describe('scenarioPluginTarget (Phase 11c, P16b)', () => {
  it('reads the target the scenario or its chain names, and nothing when none is named', async () => {
    const t = setup();
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'staging' });
    await t.scenario('p2', { plugins: { demo: { target: 'prod' } } });
    await t.scenario('p3', {});
    await t.scenario('task1', { [pluginTargetOverrideKey('demo')]: 'prod' }, 'p1');
    await t.scenario('task2', {}, 'p1');
    const { scenarios } = t;
    expect(await scenarioPluginTarget(scenarios, 'demo', 'p1')).toBe('staging');
    expect(await scenarioPluginTarget(scenarios, 'demo', 'p2')).toBe('prod');
    expect(await scenarioPluginTarget(scenarios, 'demo', 'p3')).toBeUndefined();
    expect(await scenarioPluginTarget(scenarios, 'demo', 'task1')).toBe('prod');
    expect(await scenarioPluginTarget(scenarios, 'demo', 'task2')).toBe('staging');
    // Another plugin is not touched by the choice made for this one.
    expect(await scenarioPluginTarget(scenarios, 'other', 'p1')).toBeUndefined();
  });

  it('gives nothing for a name that is not valid (the call of the plugin refuses it)', async () => {
    const t = setup();
    await t.scenario('p1', { [pluginTargetOverrideKey('demo')]: 'not valid!' });
    expect(await scenarioPluginTarget(t.scenarios, 'demo', 'p1')).toBeUndefined();
  });
});
