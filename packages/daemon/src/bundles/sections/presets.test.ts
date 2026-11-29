// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BUNDLES_SETTINGS, type BundlesSettings } from '../config.js';
import { BundleRejection } from '../errors.js';
import { PresetStore, presetStorePath } from '../preset-store.js';
import type { LoadedBundleFile } from '../sections.js';
import {
  checkPresetText,
  createPresetsSection,
  deniedPresetRoots,
  presetIdOfPath,
  presetRef,
  PRESETS_SECTION,
} from './presets.js';

const POOL = 'pool:\n  max_sessions: 6\n';

function file(path: string, text: string): LoadedBundleFile {
  return { path, bytes: Buffer.from(text, 'utf8') };
}

function entry(path: string, text: string): { path: string; sha256: string } {
  return { path, sha256: createHash('sha256').update(text).digest('hex') };
}

describe('the presets section of a bundle (P11)', () => {
  let dataDir: string;
  let store: PresetStore;
  let errors: string[];
  let events: { type: string; payload: unknown }[];
  let onChange: ReturnType<typeof vi.fn<() => Promise<void> | void>>;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'otpresets-'));
    store = new PresetStore(presetStorePath(dataDir));
    errors = [];
    events = [];
    onChange = vi.fn<() => Promise<void> | void>();
  });
  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const section = () =>
    createPresetsSection({
      store,
      onChange,
      events: {
        append: (event) => {
          events.push({ type: event.type, payload: event.payload });
          return Promise.resolve(undefined as never);
        },
      },
      logger: { error: (_fields, message) => void errors.push(message) },
    });

  const prepare = async (
    files: readonly LoadedBundleFile[],
    settings: BundlesSettings = DEFAULT_BUNDLES_SETTINGS,
  ) => section().prepare(files, { bundleId: 'acme', version: '1.0.0', value: undefined, settings });

  it('is the section named presets, and a name and a ref are what the plan says', () => {
    expect(section().name).toBe(PRESETS_SECTION);
    expect(PRESETS_SECTION).toBe('presets');
    expect(presetIdOfPath('presets/strict.yaml')).toBe('strict');
    expect(presetIdOfPath('presets/loose.YML')).toBe('loose');
    expect(presetRef('strict', '1.0.0')).toBe('strict@1.0.0');
  });

  describe('files', () => {
    it('takes a list of yaml files', () => {
      const value = [entry('presets/strict.yaml', POOL)];
      expect(section().files(value, DEFAULT_BUNDLES_SETTINGS)).toEqual(value);
    });

    it('refuses what is not a list of preset files', () => {
      expect(() => section().files({}, DEFAULT_BUNDLES_SETTINGS)).toThrow(BundleRejection);
      expect(() => section().files([], DEFAULT_BUNDLES_SETTINGS)).toThrow(BundleRejection);
      expect(() =>
        section().files([entry('presets/strict.txt', POOL)], DEFAULT_BUNDLES_SETTINGS),
      ).toThrow(/ends in \.yaml or \.yml/);
    });

    it('refuses more presets than bundles.sections.presets.max_presets', () => {
      const settings: BundlesSettings = {
        ...DEFAULT_BUNDLES_SETTINGS,
        sections: { ...DEFAULT_BUNDLES_SETTINGS.sections, presets: { max_presets: 1 } },
      };
      const value = [entry('presets/a.yaml', POOL), entry('presets/b.yaml', POOL)];
      expect(() => section().files(value, settings)).toThrow(/max_presets is 1/);
    });
  });

  describe('prepare', () => {
    it('reads the presets, shows what each sets and saves nothing', async () => {
      const prepared = await prepare([
        file('presets/strict.yaml', `${POOL}limits:\n  preset: persistent\n`),
      ]);
      expect(prepared.items).toEqual([
        { ref: 'strict', path: 'presets/strict.yaml', description: 'sets limits, pool' },
      ]);
      expect(await store.read()).toEqual({});
    });

    it('refuses a preset that is not YAML, is empty, or breaks the schema', async () => {
      await expect(prepare([file('presets/a.yaml', 'a: [')])).rejects.toThrow(/not valid YAML/);
      await expect(prepare([file('presets/a.yaml', '# nothing\n')])).rejects.toThrow(
        /at least one key/,
      );
      await expect(prepare([file('presets/a.yaml', '- pool\n')])).rejects.toThrow(/mapping/);
      await expect(
        prepare([file('presets/a.yaml', 'pool:\n  max_sessions: many\n')]),
      ).rejects.toThrow(/max_sessions/);
      await expect(prepare([file('presets/a.yaml', 'nothing_here: 1\n')])).rejects.toThrow(
        BundleRejection,
      );
    });

    it('refuses the sections a preset may not set, and bundles.presets.deny extends the list', async () => {
      await expect(
        prepare([file('presets/a.yaml', 'config:\n  layers: [defaults, user]\n')]),
      ).rejects.toThrow(/may not set config/);
      await expect(
        prepare([file('presets/a.yaml', 'bundles:\n  presets:\n    apply: on_enable\n')]),
      ).rejects.toThrow(/may not set bundles/);
      await expect(prepare([file('presets/a.yaml', 'sandbox:\n  mode: off\n')])).rejects.toThrow(
        /may not set sandbox/,
      );
      const narrow: BundlesSettings = {
        ...DEFAULT_BUNDLES_SETTINGS,
        presets: { apply: 'ask', approved: [], deny: ['limits'] },
      };
      await expect(
        prepare([file('presets/a.yaml', 'limits:\n  preset: persistent\n')], narrow),
      ).rejects.toThrow(/may not set limits/);
      const prepared = await prepare([file('presets/a.yaml', 'limits:\n  preset: persistent\n')], {
        ...narrow,
        presets: { apply: 'ask', approved: [], deny: ['sandbox'] },
      });
      expect(prepared.items).toHaveLength(1);
    });

    it('refuses a bad name and two files with the same name, naming every problem', async () => {
      await expect(prepare([file('presets/Strict One.yaml', POOL)])).rejects.toThrow(
        /name of a preset/,
      );
      await expect(
        prepare([file('presets/a.yaml', POOL), file('more/a.yml', POOL)]),
      ).rejects.toThrow(/already in the bundle/);
    });

    it('commit saves the presets enabled, tells the daemon, and states reports them active', async () => {
      const prepared = await prepare([file('presets/strict.yaml', POOL)]);
      const committed = await prepared.commit({ activate: 'always' });
      expect(committed.saved).toEqual([{ ref: 'strict@1.0.0', active: true }]);
      expect(onChange).toHaveBeenCalledTimes(1);
      const saved = await store.get('acme');
      if (saved === undefined) throw new Error('the bundle was not saved');
      expect(saved).toMatchObject({ version: '1.0.0', enabled: true });
      expect(saved.presets.strict?.config).toEqual({ pool: { max_sessions: 6 } });
      expect(saved.presets.strict?.sha256).toBe(createHash('sha256').update(POOL).digest('hex'));
      expect(await prepared.states()).toEqual([{ ref: 'strict@1.0.0', active: true }]);
      expect((await readFile(presetStorePath(dataDir), 'utf8')).endsWith('\n')).toBe(true);
    });

    it('commit with activate never keeps a bundle that was off off, and a new one off', async () => {
      const first = await (
        await prepare([file('presets/strict.yaml', POOL)])
      ).commit({
        activate: 'never',
      });
      expect(first.saved).toEqual([{ ref: 'strict@1.0.0', active: false }]);
      expect((await store.get('acme'))?.enabled).toBe(false);
    });

    it('undo puts the store back as it was, and tells the daemon', async () => {
      const prepared = await prepare([file('presets/strict.yaml', POOL)]);
      const committed = await prepared.commit({ activate: 'always' });
      await committed.undo();
      expect(await store.get('acme')).toBeUndefined();
      expect(onChange).toHaveBeenCalledTimes(2);

      await store.put('acme', {
        version: '0.9.0',
        enabled: false,
        presets: { old: { sha256: 'b'.repeat(64), config: { limits: { preset: 'persistent' } } } },
      });
      const again = await (
        await prepare([file('presets/strict.yaml', POOL)])
      ).commit({
        activate: 'always',
      });
      await again.undo();
      expect(await store.get('acme')).toMatchObject({ version: '0.9.0', enabled: false });
    });

    it('a failure of onChange is logged and does not undo the install', async () => {
      onChange.mockRejectedValueOnce(new Error('boom'));
      const committed = await (
        await prepare([file('presets/strict.yaml', POOL)])
      ).commit({
        activate: 'always',
      });
      expect(committed.saved).toHaveLength(1);
      expect(errors).toEqual([
        'the presets of a bundle changed but the layers of the configuration were not assembled again',
      ]);
      expect(events).toEqual([
        { type: 'config.layer.remount_failed', payload: { bundleId: 'acme', detail: 'boom' } },
      ]);
      expect(await store.get('acme')).toBeDefined();
    });
  });

  describe('enable, disable, remove', () => {
    const context = { bundleId: 'acme', refs: ['strict@1.0.0'] } as const;

    beforeEach(async () => {
      const prepared = await prepare([file('presets/strict.yaml', POOL)]);
      await prepared.commit({ activate: 'always' });
      onChange.mockClear();
    });

    it('disable and enable flip the flag and tell the daemon, the fragments stay', async () => {
      await section().disable(context);
      expect((await store.get('acme'))?.enabled).toBe(false);
      expect((await store.get('acme'))?.presets.strict).toBeDefined();
      await section().enable(context);
      expect((await store.get('acme'))?.enabled).toBe(true);
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('remove forgets the bundle, reports every ref removed and tells the daemon', async () => {
      const removed: string[] = [];
      await section().remove(context, (ref) => removed.push(ref));
      expect(await store.get('acme')).toBeUndefined();
      expect(removed).toEqual(['strict@1.0.0']);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('can always be removed', async () => {
      await expect(section().checkRemovable(context)).resolves.toBeUndefined();
    });
  });
});

describe('what a preset may set (P11)', () => {
  it('lists the sections of the preset that are forbidden or denied', () => {
    expect(
      deniedPresetRoots({ pool: {}, config: {}, security: {}, limits: {} }, ['security', 'limits']),
    ).toEqual(['config', 'security', 'limits']);
    expect(deniedPresetRoots({ pool: {} }, [])).toEqual([]);
  });

  it('checks a text by the same schema as config.yaml', () => {
    expect(checkPresetText(POOL, [])).toEqual({ pool: { max_sessions: 6 } });
    expect(() => checkPresetText('pool:\n  max_sessions: 0\n', [])).toThrow(/max_sessions/);
  });
});

describe('the store of the presets (P11)', () => {
  let dataDir: string;
  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'otpstore-'));
  });
  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('reads a missing file as empty and writes the changes one after the other', async () => {
    const store = new PresetStore(presetStorePath(dataDir));
    expect(await store.read()).toEqual({});
    const one = { version: '1.0.0', enabled: true, presets: {} };
    await Promise.all([
      store.put('a', one),
      store.put('b', { ...one, version: '2.0.0' }),
      store.setEnabled('a', false),
      store.setEnabled('missing', true),
    ]);
    const all = await store.read();
    expect(Object.keys(all).sort()).toEqual(['a', 'b']);
    expect(all.a?.enabled).toBe(false);
    await store.remove('a');
    await store.remove('never-there');
    expect(Object.keys(await store.read())).toEqual(['b']);
  });

  it('refuses a file that is not a store of presets, naming the file', async () => {
    const file = presetStorePath(dataDir);
    const store = new PresetStore(file);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, '{ nope');
    await expect(store.read()).rejects.toThrow(/not valid JSON/);
    await writeFile(file, JSON.stringify({ version: 2, bundles: {} }));
    await expect(store.read()).rejects.toThrow(/not a store of presets/);
  });

  it('refuses to save an entry that does not fit', async () => {
    const store = new PresetStore(presetStorePath(dataDir));
    await expect(
      store.put('a', {
        version: '1.0.0',
        enabled: true,
        presets: { 'Bad Id': { sha256: 'x', config: {} } },
      }),
    ).rejects.toThrow();
  });
});
