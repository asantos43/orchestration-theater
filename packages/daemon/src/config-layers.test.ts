// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PresetStore, presetStorePath, type StoredBundlePresets } from './bundles/preset-store.js';
import { presetApprovalKey } from './config-layers-keys.js';
import {
  assembleConfig,
  ConfigLayerAnnouncer,
  deepMerge,
  describeLayers,
  flattenLeaves,
  loadLayeredConfig,
  originOf,
} from './config-layers.js';
import { captureLogger } from './test-helpers.js';

/** The presets of one bundle as the section saves them. */
function bundle(
  version: string,
  enabled: boolean,
  presets: Record<string, Record<string, unknown>>,
): StoredBundlePresets {
  return {
    version,
    enabled,
    presets: Object.fromEntries(
      Object.entries(presets).map(([id, config]) => [id, { sha256: 'a'.repeat(64), config }]),
    ),
  };
}

const KEY = presetApprovalKey('acme', 'strict', '1.0.0');
const ON_ENABLE = { bundles: { presets: { apply: 'on_enable' } } };

describe('the merge of the layers', () => {
  it('merges objects key by key and replaces a list as a whole, the last one winning', () => {
    const merged = deepMerge(
      { a: { b: 1, c: [1, 2] }, d: 1 },
      { a: { c: [3] }, e: { f: 1 } },
      { a: { b: 2 } },
    );
    expect(merged).toEqual({ a: { b: 2, c: [3] }, d: 1, e: { f: 1 } });
  });

  it('never copies __proto__ from a document', () => {
    const merged = deepMerge(
      JSON.parse('{"__proto__": {"polluted": true}, "a": 1}') as Record<string, unknown>,
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(merged).toEqual({ a: 1 });
  });

  it('lists the leaves of a document, a list being one leaf', () => {
    expect([...flattenLeaves({ a: { b: 1, c: [1, 2] }, d: 'x' })]).toEqual([
      ['a.b', 1],
      ['a.c', [1, 2]],
      ['d', 'x'],
    ]);
  });
});

describe('the order of the layers (P11)', () => {
  it('goes defaults, edition, bundle, user: each one covers the earlier ones', () => {
    const bundles = { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) };
    const edition = { pool: { max_sessions: 3 }, limits: { preset: 'persistent' } };
    const onlyEdition = assembleConfig({ user: {}, edition });
    expect(onlyEdition.config.pool.max_sessions).toBe(3);
    expect(originOf(onlyEdition.origins, 'pool.max_sessions')).toEqual({
      layer: 'edition',
      source: 'edition',
    });

    const withBundle = assembleConfig({ user: ON_ENABLE, edition, bundles });
    expect(withBundle.config.pool.max_sessions).toBe(6);
    expect(withBundle.config.limits.preset).toBe('persistent');
    expect(originOf(withBundle.origins, 'pool.max_sessions')).toEqual({
      layer: 'bundle',
      source: KEY,
    });

    const withUser = assembleConfig({
      user: { ...ON_ENABLE, pool: { max_sessions: 8 } },
      edition,
      bundles,
    });
    expect(withUser.config.pool.max_sessions).toBe(8);
    expect(originOf(withUser.origins, 'pool.max_sessions')).toEqual({
      layer: 'user',
      source: 'user',
    });
    expect(originOf(withUser.origins, 'limits.preset').layer).toBe('edition');
    expect(originOf(withUser.origins, 'pool.idle_timeout').layer).toBe('defaults');
  });

  it('has the default order, and config.layers changes it', () => {
    expect(assembleConfig({ user: {} }).layers).toEqual(['defaults', 'edition', 'bundle', 'user']);
    const bundles = { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) };
    const user = { ...ON_ENABLE, pool: { max_sessions: 8 } };
    expect(assembleConfig({ user, bundles }).config.pool.max_sessions).toBe(8);
    const reordered = assembleConfig({
      user: { ...user, config: { layers: ['defaults', 'user', 'bundle'] } },
      bundles,
    });
    expect(reordered.layers).toEqual(['defaults', 'user', 'bundle']);
    expect(reordered.config.pool.max_sessions).toBe(6);
  });

  it('leaves a layer out when config.layers does not list it', () => {
    const bundles = { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) };
    const assembled = assembleConfig({
      user: { ...ON_ENABLE, config: { layers: ['defaults', 'user'] } },
      edition: { limits: { preset: 'persistent' } },
      bundles,
    });
    expect(assembled.config.pool.max_sessions).not.toBe(6);
    expect(assembled.config.limits.preset).not.toBe('persistent');
    expect(assembled.edition.status).toBe('skipped');
    expect(assembled.presets.map((preset) => preset.status)).toEqual(['off']);
  });

  it('refuses a config.layers without user, or with defaults out of place', () => {
    expect(() =>
      assembleConfig({ user: { config: { layers: ['defaults', 'bundle'] } } }),
    ).toThrow();
    expect(() => assembleConfig({ user: { config: { layers: ['user', 'defaults'] } } })).toThrow();
    expect(() =>
      assembleConfig({ user: { config: { layers: ['defaults', 'user', 'user'] } } }),
    ).toThrow();
  });

  it('takes the control keys from the edition and the user, never from a preset', () => {
    const bundles = {
      acme: bundle('1.0.0', true, {
        strict: { config: { layers: ['defaults', 'bundle'] }, pool: { max_sessions: 6 } },
        loose: { bundles: { presets: { apply: 'off' } } },
      }),
    };
    const assembled = assembleConfig({ user: ON_ENABLE, bundles });
    const byId = Object.fromEntries(assembled.presets.map((preset) => [preset.presetId, preset]));
    expect(byId.strict?.status).toBe('rejected');
    expect(byId.strict?.reason).toBe('denied_key');
    expect(byId.loose?.status).toBe('rejected');
    expect(assembled.layers).toEqual(['defaults', 'edition', 'bundle', 'user']);
    expect(assembled.config.pool.max_sessions).not.toBe(6);
  });

  it('refuses a user document that is not valid by itself', () => {
    expect(() => assembleConfig({ user: { pool: { max_sessions: 'many' } } })).toThrow(
      /max_sessions/,
    );
  });
});

describe('bundles.presets.apply (P11)', () => {
  const bundles = { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) };

  it('ask (the default) keeps the preset out until the user approves that version', () => {
    const waiting = assembleConfig({ user: {}, bundles });
    expect(waiting.apply).toBe('ask');
    expect(waiting.presets).toMatchObject([{ key: KEY, status: 'pending' }]);
    expect(waiting.config.pool.max_sessions).not.toBe(6);

    const approved = assembleConfig({
      user: { bundles: { presets: { approved: [KEY] } } },
      bundles,
    });
    expect(approved.presets).toMatchObject([{ key: KEY, status: 'applied', mode: 'approved' }]);
    expect(approved.config.pool.max_sessions).toBe(6);

    const newVersion = assembleConfig({
      user: { bundles: { presets: { approved: [KEY] } } },
      bundles: { acme: bundle('1.1.0', true, { strict: { pool: { max_sessions: 6 } } }) },
    });
    expect(newVersion.presets[0]?.status).toBe('pending');
    expect(newVersion.config.pool.max_sessions).not.toBe(6);
  });

  it('on_enable puts the presets of an enabled bundle in', () => {
    const assembled = assembleConfig({ user: ON_ENABLE, bundles });
    expect(assembled.presets).toMatchObject([{ status: 'applied', mode: 'on_enable' }]);
    expect(assembled.config.pool.max_sessions).toBe(6);
  });

  it('off ignores every preset', () => {
    const assembled = assembleConfig({
      user: { bundles: { presets: { apply: 'off', approved: [KEY] } } },
      bundles,
    });
    expect(assembled.presets[0]?.status).toBe('off');
    expect(assembled.config.pool.max_sessions).not.toBe(6);
  });

  it('a disabled bundle brings nothing', () => {
    const assembled = assembleConfig({
      user: ON_ENABLE,
      bundles: { acme: bundle('1.0.0', false, { strict: { pool: { max_sessions: 6 } } }) },
    });
    expect(assembled.presets[0]?.status).toBe('disabled');
    expect(assembled.config.pool.max_sessions).not.toBe(6);
  });

  it('rejects a preset that sets a denied section, and one that breaks the configuration', () => {
    const assembled = assembleConfig({
      user: ON_ENABLE,
      bundles: {
        acme: bundle('1.0.0', true, {
          denied: { sandbox: { mode: 'off' } },
          broken: { pool: { max_sessions: 'many' } },
          fine: { limits: { preset: 'persistent' } },
        }),
      },
    });
    const byId = Object.fromEntries(assembled.presets.map((preset) => [preset.presetId, preset]));
    expect(byId.denied).toMatchObject({ status: 'rejected', reason: 'denied_key' });
    expect(byId.broken).toMatchObject({ status: 'rejected', reason: 'invalid' });
    expect(byId.fine?.status).toBe('applied');
    expect(assembled.config.limits.preset).toBe('persistent');
  });

  it('puts the presets in the order of the bundles and of their ids, the last one winning', () => {
    const assembled = assembleConfig({
      user: ON_ENABLE,
      bundles: {
        zeta: bundle('1.0.0', true, { a: { pool: { max_sessions: 7 } } }),
        acme: bundle('1.0.0', true, {
          b: { pool: { max_sessions: 6 } },
          a: { pool: { max_sessions: 3 } },
        }),
      },
    });
    expect(assembled.config.pool.max_sessions).toBe(7);
  });
});

describe('what a later layer covers (P11)', () => {
  it('reports a user value that covers a value of a bundle or of the edition', () => {
    const assembled = assembleConfig({
      user: { ...ON_ENABLE, pool: { max_sessions: 8 }, limits: { preset: 'persistent' } },
      edition: { limits: { preset: 'persistent' }, pool: { max_sessions: 2 } },
      bundles: { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) },
    });
    expect(assembled.shadowed).toEqual([
      {
        path: 'pool.max_sessions',
        layer: 'bundle',
        source: KEY,
        coveredLayer: 'edition',
        coveredSource: 'edition',
      },
      {
        path: 'pool.max_sessions',
        layer: 'user',
        source: 'user',
        coveredLayer: 'bundle',
        coveredSource: KEY,
      },
    ]);
  });

  it('does not report a value that is the same as the one it covers', () => {
    const assembled = assembleConfig({
      user: { ...ON_ENABLE, pool: { max_sessions: 6 } },
      bundles: { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) },
    });
    expect(assembled.shadowed).toEqual([]);
  });
});

describe('the edition layer (P11: empty here, P12 fills it)', () => {
  it('is empty by default and valid when it sets keys', () => {
    expect(assembleConfig({ user: {} }).edition).toEqual({ status: 'empty' });
    expect(
      assembleConfig({ user: {}, edition: { limits: { preset: 'persistent' } } }).edition,
    ).toEqual({
      status: 'applied',
    });
  });

  it('is left out, and said, when it makes the configuration invalid', () => {
    const assembled = assembleConfig({
      user: { limits: { preset: 'economical' } },
      edition: { pool: { max_sessions: 'many' } },
    });
    expect(assembled.edition.status).toBe('rejected');
    expect(assembled.config.pool.max_sessions).toBe('unlimited');
    expect(assembled.config.limits.preset).toBe('economical');
  });
});

describe('describeLayers (what ot config get shows)', () => {
  it('lists each value with its origin, sorted, and holds back what could be a secret', () => {
    const assembled = assembleConfig({
      user: {
        pool: { max_sessions: 8 },
        clients: { codex: { env: { OPENAI_API_KEY: 'sk-abcdefghijklmnopqrstuvwxyz' } } },
      },
      edition: { limits: { preset: 'persistent' } },
    });
    const rows = describeLayers(assembled, 'pool.max_sessions');
    expect(rows).toEqual([
      { path: 'pool.max_sessions', value: 8, origin: { layer: 'user', source: 'user' } },
    ]);
    const limits = describeLayers(assembled, 'limits');
    expect(limits.find((row) => row.path === 'limits.preset')?.origin.layer).toBe('edition');
    expect(limits.some((row) => row.origin.layer === 'defaults')).toBe(true);
    const all = describeLayers(assembled);
    expect(JSON.stringify(all)).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
    expect(all.map((row) => row.path)).toEqual(
      [...all.map((row) => row.path)].sort((a, b) => a.localeCompare(b)),
    );
  });
});

describe('the files (P11)', () => {
  let dataDir: string;
  let configPath: string;
  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'otlayers-'));
    configPath = join(dataDir, 'config.yaml');
  });
  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const USER = [
    '# my settings',
    'bundles:',
    '  presets:',
    '    apply: on_enable',
    'limits:',
    '  preset: persistent',
    '',
  ].join('\n');

  it('drops the defaults of a bundle when it is disabled or removed, without touching config.yaml', async () => {
    await writeFile(configPath, USER);
    const store = new PresetStore(presetStorePath(dataDir));
    await store.put('acme', bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }));

    const on = await loadLayeredConfig({ configPath, dataDir });
    expect(on.config.pool.max_sessions).toBe(6);
    expect(on.config.limits.preset).toBe('persistent');

    await store.setEnabled('acme', false);
    const off = await loadLayeredConfig({ configPath, dataDir });
    expect(off.config.pool.max_sessions).not.toBe(6);
    expect(off.config.limits.preset).toBe('persistent');

    await store.setEnabled('acme', true);
    expect((await loadLayeredConfig({ configPath, dataDir })).config.pool.max_sessions).toBe(6);
    await store.remove('acme');
    const removed = await loadLayeredConfig({ configPath, dataDir });
    expect(removed.config.pool.max_sessions).not.toBe(6);
    expect(removed.presets).toEqual([]);

    expect(await readFile(configPath, 'utf8')).toBe(USER);
  });

  it('reads a missing config.yaml and a missing store as empty', async () => {
    const assembled = await loadLayeredConfig({ configPath, dataDir });
    expect(assembled.presets).toEqual([]);
    expect(assembled.origins.size).toBe(0);
  });

  it('keeps the message of the file when config.yaml is not valid', async () => {
    await writeFile(configPath, 'pool:\n  max_sessions: many\n');
    await expect(loadLayeredConfig({ configPath, dataDir })).rejects.toThrow(/config\.yaml/);
  });

  it('takes the edition from the function it is given', async () => {
    await writeFile(configPath, '');
    const assembled = await loadLayeredConfig({
      configPath,
      dataDir,
      edition: () => ({ limits: { preset: 'persistent' } }),
    });
    expect(assembled.config.limits.preset).toBe('persistent');
  });
});

describe('the events of the layers (P11)', () => {
  const bundles = { acme: bundle('1.0.0', true, { strict: { pool: { max_sessions: 6 } } }) };

  function rig() {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const captured = captureLogger();
    const announcer = new ConfigLayerAnnouncer(store.events, captured.logger);
    const events = async (type: string) =>
      (await store.events.readFrom(0, 100)).filter((event) => event.type === type);
    return { announcer, events };
  }

  it('writes config.preset.applied when a preset enters, once, and not for the ones already in use at the start', async () => {
    const { announcer, events } = rig();
    await announcer.announce(assembleConfig({ user: {}, bundles }));
    expect(await events('config.preset.applied')).toHaveLength(0);

    const approved = assembleConfig({
      user: { bundles: { presets: { approved: [KEY] } } },
      bundles,
    });
    await announcer.announce(approved);
    await announcer.announce(approved);
    const applied = await events('config.preset.applied');
    expect(applied).toHaveLength(1);
    expect(applied[0]?.payload).toEqual({
      bundleId: 'acme',
      presetId: 'strict',
      version: '1.0.0',
      mode: 'approved',
      paths: ['pool.max_sessions'],
    });
  });

  it('does not announce what was already in use when the daemon started', async () => {
    const { announcer, events } = rig();
    await announcer.announce(assembleConfig({ user: ON_ENABLE, bundles }));
    expect(await events('config.preset.applied')).toHaveLength(0);
  });

  it('writes config.layer.shadowed for a user value that covers a bundle one, once', async () => {
    const { announcer, events } = rig();
    const assembled = assembleConfig({
      user: { ...ON_ENABLE, pool: { max_sessions: 8 } },
      bundles,
    });
    await announcer.announce(assembled);
    await announcer.announce(assembled);
    const shadowed = await events('config.layer.shadowed');
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0]?.payload).toEqual({
      path: 'pool.max_sessions',
      layer: 'user',
      source: 'user',
      coveredLayer: 'bundle',
      coveredSource: KEY,
    });
  });

  it('writes config.layer.rejected for a preset that waits for approval and for one that is refused', async () => {
    const { announcer, events } = rig();
    await announcer.announce(assembleConfig({ user: {}, bundles }));
    await announcer.announce(
      assembleConfig({
        user: ON_ENABLE,
        bundles: { beta: bundle('2.0.0', true, { bad: { sandbox: { mode: 'off' } } }) },
      }),
    );
    const rejected = await events('config.layer.rejected');
    expect(rejected.map((event) => (event.payload as { reason: string }).reason)).toEqual([
      'not_approved',
      'denied_key',
    ]);
  });
});
