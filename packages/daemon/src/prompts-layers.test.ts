// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bundlePromptsFile, BundlePromptStore } from './bundles/prompts-store.js';
import { parseConfig } from './config.js';
import { defaultPromptSource, PromptEventNotifier } from './prompts.js';
import type { SituationSink } from './situations.js';
import { makeTempDataDir } from './test-helpers.js';

interface Told {
  readonly type: string;
  readonly payload: unknown;
}

function makeSink(): { sink: SituationSink; told: Told[] } {
  const told: Told[] = [];
  const sink: SituationSink = {
    record(type, payload) {
      told.push({ type, payload });
    },
  };
  return { sink, told };
}

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let store: BundlePromptStore;

beforeEach(async () => {
  tmp = await makeTempDataDir();
  store = new BundlePromptStore(bundlePromptsFile(tmp.dir));
});

afterEach(async () => {
  await tmp.dispose();
});

const ROLES = [
  { id: 'actor' },
  { id: 'acme/legal', extends: 'actor' },
  { id: 'acme/tax', extends: 'acme/legal' },
];

async function installBundle(role: string, text: string, bundle = 'acme'): Promise<void> {
  await store.put({
    bundle,
    enabled: true,
    prompts: [{ role, path: `${role}.md`, sha256: 'a'.repeat(64), text }],
  });
}

describe('defaultPromptSource: the layers', () => {
  it('without a bundle store, the bundle layer is empty and the official prompts stand', async () => {
    const source = defaultPromptSource(parseConfig(''), tmp.dir, { roles: () => ROLES });
    const resolved = await source.resolve('actor');
    expect(resolved.layer).toBe('builtin');
    expect(resolved.mode).toBe('own');
  });

  it('a bundle replaces an official role by role, and the user layer replaces the bundle', async () => {
    await installBundle('actor', 'Bundle actor.');
    const deps = { roles: () => ROLES, bundles: store };
    const bundled = defaultPromptSource(parseConfig(''), tmp.dir, deps);
    expect(await bundled.get('actor')).toBe('Bundle actor.');
    expect(await bundled.get('critic')).not.toBe('Bundle actor.');

    await mkdir(join(tmp.dir, 'mine'));
    await writeFile(join(tmp.dir, 'mine', 'actor.md'), 'User actor.');
    const layered = defaultPromptSource(
      parseConfig('prompts:\n  directory: mine\n'),
      tmp.dir,
      deps,
    );
    expect(await layered.get('actor')).toBe('User actor.');
    expect((await layered.resolve('actor')).layer).toBe('user');
  });

  it('prompts.layers sets the order, and a layer that is not listed is not read', async () => {
    await installBundle('actor', 'Bundle actor.');
    await mkdir(join(tmp.dir, 'mine'));
    await writeFile(join(tmp.dir, 'mine', 'actor.md'), 'User actor.');
    const deps = { roles: () => ROLES, bundles: store };
    const swapped = defaultPromptSource(
      parseConfig('prompts:\n  directory: mine\n  layers: [builtin, user, bundle]\n'),
      tmp.dir,
      deps,
    );
    expect(await swapped.get('actor')).toBe('Bundle actor.');
    const without = defaultPromptSource(
      parseConfig('prompts:\n  directory: mine\n  layers: [builtin, user]\n'),
      tmp.dir,
      deps,
    );
    expect(await without.get('actor')).toBe('User actor.');
    const onlyBuiltin = defaultPromptSource(
      parseConfig('prompts:\n  directory: mine\n  layers: [builtin]\n'),
      tmp.dir,
      deps,
    );
    expect((await onlyBuiltin.resolve('actor')).layer).toBe('builtin');
  });

  it('prompts.bundle.official_roles: deny keeps a bundle out of an official role', async () => {
    await installBundle('actor', 'Bundle actor.');
    const source = defaultPromptSource(
      parseConfig('prompts:\n  bundle:\n    official_roles: deny\n'),
      tmp.dir,
      { roles: () => ROLES, bundles: store },
    );
    expect(await source.get('actor')).not.toBe('Bundle actor.');
  });

  it('a derived role follows prompts.derived.mode and prompts.on_missing', async () => {
    await installBundle('acme/legal', 'Read the contract.');
    const deps = { roles: () => ROLES, bundles: store };
    const extended = defaultPromptSource(parseConfig(''), tmp.dir, deps);
    const resolved = await extended.resolve('acme/legal');
    expect(resolved.mode).toBe('extend');
    expect(resolved.text).toContain('Read the contract.');
    expect(resolved.text.length).toBeGreaterThan('Read the contract.'.length);

    const replaced = defaultPromptSource(
      parseConfig('prompts:\n  derived:\n    mode: replace\n'),
      tmp.dir,
      deps,
    );
    expect(await replaced.get('acme/legal')).toBe('Read the contract.');

    // acme/tax has no prompt: it falls back to the parent's (acme/legal), or fails.
    const fallback = await extended.resolve('acme/tax');
    expect(fallback.mode).toBe('fallback');
    expect(fallback.parent).toBe('acme/legal');
    const strict = defaultPromptSource(
      parseConfig('prompts:\n  on_missing: fail\n'),
      tmp.dir,
      deps,
    );
    await expect(strict.get('acme/tax')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a layer or a mode that is not known, naming prompts.<key>', () => {
    expect(() => parseConfig('prompts:\n  layers: [remote]\n')).toThrow(/prompts\.layers/);
    expect(() => parseConfig('prompts:\n  on_missing: ignore\n')).toThrow(/prompts\.on_missing/);
  });
});

describe('PromptEventNotifier', () => {
  const derived = {
    role: 'acme/legal',
    text: 't',
    parts: [],
    mode: 'extend' as const,
    layer: 'bundle' as const,
    source: 'acme',
    parent: 'actor',
  };

  it('holds what it is told before the sink and tells it on attach', () => {
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    notifier.notify(derived);
    expect(told).toEqual([]);
    notifier.attach(sink);
    expect(told.map((one) => one.type)).toEqual(['prompt.layer_applied']);
    expect(told[0]?.payload).toEqual({
      role: 'acme/legal',
      layer: 'bundle',
      source: 'acme',
      mode: 'extend',
      parent: 'actor',
    });
  });

  it('tells a prompt once, and again when what decides it changes', () => {
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    notifier.attach(sink);
    notifier.notify(derived);
    notifier.notify(derived);
    expect(told).toHaveLength(1);
    notifier.notify({ ...derived, mode: 'replace' });
    expect(told).toHaveLength(2);
  });

  it('does not tell the official prompt of an official role, and tells a fallback twice over', () => {
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    notifier.attach(sink);
    notifier.notify({
      ...derived,
      role: 'actor',
      mode: 'own',
      layer: 'builtin',
      source: 'builtin',
      parent: null,
    });
    expect(told).toEqual([]);
    notifier.notify({ ...derived, mode: 'fallback', layer: 'builtin', source: 'builtin' });
    expect(told.map((one) => one.type)).toEqual(['prompt.layer_applied', 'prompt.fallback']);
    expect(told[1]?.payload).toEqual({
      role: 'acme/legal',
      parent: 'actor',
      layer: 'builtin',
      source: 'builtin',
    });
  });

  it('tells a digest mismatch once per bundle, role and digest, holding it before the sink', () => {
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    const mismatch = {
      bundle: 'acme',
      role: 'acme/legal',
      expected: 'a'.repeat(64),
      actual: 'b'.repeat(64),
    };
    notifier.digestMismatch(mismatch);
    expect(told).toEqual([]);
    notifier.attach(sink);
    notifier.digestMismatch(mismatch);
    expect(told.map((one) => one.type)).toEqual(['mcp.skills.digest_mismatch']);
    expect(told[0]?.payload).toEqual(mismatch);
    notifier.digestMismatch({ ...mismatch, actual: 'c'.repeat(64) });
    expect(told).toHaveLength(2);
  });
});

describe('mcp.skills: role_prompts (Phase 11c, P13, N336)', () => {
  const text = 'Read the contract.';
  const digest = createHash('sha256').update(text, 'utf8').digest('hex');

  async function install(sha256: string): Promise<void> {
    await store.put({
      bundle: 'acme',
      enabled: true,
      prompts: [{ role: 'acme/legal', path: 'acme/legal.md', sha256, text }],
    });
  }

  function sourceOf(yaml: string, notifier: PromptEventNotifier) {
    return defaultPromptSource(parseConfig(yaml), tmp.dir, {
      roles: () => ROLES,
      bundles: store,
      notifier,
    });
  }

  it('off (the default) does not check the digest: a prompt whose text drifted still goes in', async () => {
    await install('f'.repeat(64));
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    notifier.attach(sink);
    const source = sourceOf('', notifier);
    expect((await source.resolve('acme/legal')).text).toContain(text);
    expect(told.filter((one) => one.type === 'mcp.skills.digest_mismatch')).toEqual([]);
  });

  it('role_prompts puts in the role prompt the text that still has the approved digest', async () => {
    await install(digest);
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    notifier.attach(sink);
    const source = sourceOf('mcp:\n  skills: role_prompts\n', notifier);
    expect((await source.resolve('acme/legal')).text).toContain(text);
    expect(told.filter((one) => one.type === 'mcp.skills.digest_mismatch')).toEqual([]);
  });

  it('role_prompts leaves out a text that no longer matches its digest, and tells the situation', async () => {
    await install('f'.repeat(64));
    const notifier = new PromptEventNotifier();
    const { sink, told } = makeSink();
    notifier.attach(sink);
    const source = sourceOf('mcp:\n  skills: role_prompts\n', notifier);
    const resolved = await source.resolve('acme/legal');
    expect(resolved.text).not.toContain(text);
    const mismatches = told.filter((one) => one.type === 'mcp.skills.digest_mismatch');
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]?.payload).toEqual({
      bundle: 'acme',
      role: 'acme/legal',
      expected: 'f'.repeat(64),
      actual: digest,
    });
    // The prompt text is never in the event.
    expect(JSON.stringify(mismatches[0]?.payload)).not.toContain('contract');
  });

  it('a file that started with a byte order mark still matches the digest of its bytes', async () => {
    const bom = createHash('sha256').update(`\ufeff${text}`, 'utf8').digest('hex');
    await install(bom);
    const notifier = new PromptEventNotifier();
    const { sink } = makeSink();
    notifier.attach(sink);
    const source = sourceOf('mcp:\n  skills: role_prompts\n', notifier);
    expect((await source.resolve('acme/legal')).text).toContain(text);
  });
});
