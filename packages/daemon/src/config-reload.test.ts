// SPDX-License-Identifier: MPL-2.0
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from './config.js';
import { presetApprovalKey } from './config-layers-keys.js';
import {
  assembleConfig,
  ConfigLayerAnnouncer,
  type AssembledConfig,
  type PlainObject,
} from './config-layers.js';
import { changedPaths, createConfigReloader } from './config-reload.js';
import type { StoredBundlePresets } from './bundles/preset-store.js';
import { captureLogger } from './test-helpers.js';

const NEXT = parseConfig('limits:\n  preset: persistent\npool:\n  max_sessions: 9\n');

function rig(onHot?: (hot: readonly string[]) => Promise<void> | void) {
  const store = new InMemoryStore({ clock: new FakeClock() });
  const live = parseConfig('');
  const captured = captureLogger();
  const reloader = createConfigReloader({
    config: live,
    events: store.events,
    logger: captured.logger,
    onHot,
  });
  const changed = async () =>
    (await store.events.readFrom(0, 100)).filter((event) => event.type === 'config.changed');
  return { live, reloader, changed, lines: captured.lines };
}

describe('the reload of a write of the configuration (P23)', () => {
  it('takes in the hot paths, leaves the restart ones and writes config.changed once', async () => {
    const { live, reloader, changed } = rig();
    const result = await reloader.reload({
      next: NEXT,
      paths: ['limits.preset', 'pool.max_sessions'],
    });
    expect(result).toEqual({
      hot: ['limits.preset'],
      restart: ['pool.max_sessions'],
      appliesOn: 'mixed',
    });
    expect(live.limits.preset).toBe('persistent');
    expect(live.pool.max_sessions).not.toBe(9);
    const events = await changed();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ hot: ['limits.preset'], restart: ['pool.max_sessions'] });
  });

  it('changes nothing and writes no event when no path is hot', async () => {
    const onHot = vi.fn();
    const { live, reloader, changed } = rig(onHot);
    const result = await reloader.reload({ next: NEXT, paths: ['pool.max_sessions'] });
    expect(result).toEqual({ hot: [], restart: ['pool.max_sessions'], appliesOn: 'restart' });
    expect(live.limits.preset).not.toBe('persistent');
    expect(onHot).not.toHaveBeenCalled();
    expect(await changed()).toHaveLength(0);
  });

  it('apply and announce are separate, so a caller can write its own event in between', async () => {
    const { reloader, changed } = rig();
    const result = await reloader.apply({ next: NEXT, paths: ['limits.preset'] });
    expect(await changed()).toHaveLength(0);
    await reloader.announce(result);
    expect(await changed()).toHaveLength(1);
  });

  it('keeps the paths hot, and logs, when what the daemon re-reads fails', async () => {
    const { live, reloader, changed, lines } = rig(() => {
      throw new Error('caps are down');
    });
    const result = await reloader.reload({ next: NEXT, paths: ['limits.preset'] });
    expect(result.appliesOn).toBe('hot');
    expect(live.limits.preset).toBe('persistent');
    expect(lines.some((line) => line.level === 'error')).toBe(true);
    expect(await changed()).toHaveLength(1);
  });
});

describe('the reload with the layers of the configuration (P11)', () => {
  const KEY = presetApprovalKey('acme', 'strict', '1.0.0');
  const stored = (enabled: boolean): Record<string, StoredBundlePresets> => ({
    acme: {
      version: '1.0.0',
      enabled,
      presets: {
        strict: {
          sha256: 'a'.repeat(64),
          config: { limits: { preset: 'persistent' }, pool: { max_sessions: 9 } },
        },
      },
    },
  });

  async function layered(initial: {
    user: PlainObject;
    bundles: Record<string, StoredBundlePresets>;
  }) {
    const state = { ...initial };
    const store = new InMemoryStore({ clock: new FakeClock() });
    const captured = captureLogger();
    const assemble = (): Promise<AssembledConfig> =>
      Promise.resolve(assembleConfig({ user: state.user, bundles: state.bundles }));
    const announcer = new ConfigLayerAnnouncer(store.events, captured.logger);
    const start = assembleConfig({ user: state.user, bundles: state.bundles });
    await announcer.announce(start);
    const live = start.config;
    const reloader = createConfigReloader({
      config: live,
      events: store.events,
      logger: captured.logger,
      layers: { assemble, announce: (assembled) => announcer.announce(assembled), initial: start },
    });
    const events = async (type: string) =>
      (await store.events.readFrom(0, 100)).filter((event) => event.type === type);
    return { state, live, reloader, events, lines: captured.lines };
  }

  it('lists the keys whose value changed between two documents, both ways', () => {
    expect(
      changedPaths({ a: { b: 1, c: [1] }, gone: 1 }, { a: { b: 2, c: [1] }, added: { x: 1 } }),
    ).toEqual(['a.b', 'added.x', 'gone']);
  });

  it('a bundle enabled after the start brings its hot values at once, and the restart ones are reported', async () => {
    const { state, live, reloader, events } = await layered({
      user: { bundles: { presets: { apply: 'on_enable' } } },
      bundles: {},
    });
    expect(live.limits.preset).not.toBe('persistent');
    state.bundles = stored(true);
    const result = await reloader.remount();
    expect(result.hot).toContain('limits.preset');
    expect(result.restart).toContain('pool.max_sessions');
    expect(result.appliesOn).toBe('mixed');
    expect(live.limits.preset).toBe('persistent');
    expect(live.pool.max_sessions).not.toBe(9);
    const applied = await events('config.preset.applied');
    expect(applied).toHaveLength(1);
    expect(applied[0]?.payload).toMatchObject({
      bundleId: 'acme',
      presetId: 'strict',
      mode: 'on_enable',
    });
    expect(await events('config.changed')).toHaveLength(1);
  });

  it('disabling the bundle takes its values out again, without a write of config.yaml', async () => {
    const { state, live, reloader } = await layered({
      user: { bundles: { presets: { apply: 'on_enable' } } },
      bundles: stored(true),
    });
    expect(live.limits.preset).toBe('persistent');
    state.bundles = stored(false);
    const result = await reloader.remount();
    expect(result.hot).toContain('limits.preset');
    expect(live.limits.preset).not.toBe('persistent');
    expect(state.user).toEqual({ bundles: { presets: { apply: 'on_enable' } } });
  });

  it('a write of config.yaml reloads the assembly, so the layers still cover each other', async () => {
    const { state, live, reloader } = await layered({
      user: { bundles: { presets: { apply: 'on_enable' } } },
      bundles: stored(true),
    });
    state.user = {
      bundles: { presets: { apply: 'on_enable' } },
      limits: { preset: 'economical' },
    };
    const result = await reloader.reload({
      next: parseConfig('limits:\n  preset: economical\n'),
      paths: ['limits.preset'],
    });
    expect(result.hot).toEqual(['limits.preset']);
    expect(live.limits.preset).toBe('economical');
  });

  it('approving a preset (apply: ask) is hot, because bundles.presets.* is', async () => {
    const { state, live, reloader } = await layered({ user: {}, bundles: stored(true) });
    expect(live.limits.preset).not.toBe('persistent');
    state.user = { bundles: { presets: { approved: [KEY] } } };
    const result = await reloader.reload({
      next: parseConfig(''),
      paths: ['bundles.presets.approved'],
    });
    expect(result.hot).toEqual(
      expect.arrayContaining(['bundles.presets.approved', 'limits.preset']),
    );
    expect(live.limits.preset).toBe('persistent');
    expect(live.bundles.presets.approved).toEqual([KEY]);
  });

  it('keeps the file alone, and logs, when the layers cannot be assembled', async () => {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const captured = captureLogger();
    const live = parseConfig('');
    const reloader = createConfigReloader({
      config: live,
      events: store.events,
      logger: captured.logger,
      layers: {
        assemble: () => Promise.reject(new Error('the store is gone')),
        announce: () => Promise.resolve(),
      },
    });
    const result = await reloader.reload({ next: NEXT, paths: ['limits.preset'] });
    expect(result.hot).toEqual(['limits.preset']);
    expect(live.limits.preset).toBe('persistent');
    expect(captured.lines.some((line) => line.level === 'error')).toBe(true);
  });
});
