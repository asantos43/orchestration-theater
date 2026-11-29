// SPDX-License-Identifier: MPL-2.0
import { readFile, writeFile } from 'node:fs/promises';
import { InvalidInput } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../../test-helpers.js';
import { BundleRejection } from '../errors.js';
import { DEFAULT_BUNDLES_SETTINGS } from '../config.js';
import { bundlePromptLayer, BundlePromptStore, bundlePromptsFile } from '../prompts-store.js';
import type { LoadedBundleFile } from '../sections.js';
import { sha256Hex } from '../manifest.js';
import { createPromptsSection, promptRoleOf, PROMPTS_SECTION } from './prompts.js';

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let store: BundlePromptStore;
let allowOfficial = true;

beforeEach(async () => {
  tmp = await makeTempDataDir();
  store = new BundlePromptStore(bundlePromptsFile(tmp.dir));
  allowOfficial = true;
});

afterEach(async () => {
  await tmp.dispose();
});

function file(path: string, text: string): LoadedBundleFile {
  return { path, bytes: Buffer.from(text, 'utf8') };
}

function section() {
  return createPromptsSection({ store, allowOfficial: () => allowOfficial });
}

const context = { bundleId: 'acme', settings: DEFAULT_BUNDLES_SETTINGS, value: undefined };

describe('promptRoleOf', () => {
  it('puts a bare name under the bundle and keeps an official role as it is', () => {
    expect(promptRoleOf('acme', 'prompts/legal.md')).toBe('acme/legal');
    expect(promptRoleOf('acme', 'legal.md')).toBe('acme/legal');
    expect(promptRoleOf('acme', 'prompts/actor.md')).toBe('actor');
  });

  it('refuses a file name that is not a role name', () => {
    expect(promptRoleOf('acme', 'prompts/Legal.md')).toBeNull();
    expect(promptRoleOf('acme', 'prompts/1st.md')).toBeNull();
    expect(promptRoleOf('acme', 'prompts/a-b.md')).toBeNull();
  });
});

describe('the prompts section: the manifest', () => {
  it('is called prompts and lists files with their hashes', () => {
    expect(section().name).toBe(PROMPTS_SECTION);
    const entry = { path: 'prompts/legal.md', sha256: sha256Hex(Buffer.from('x')) };
    expect(section().files([entry], DEFAULT_BUNDLES_SETTINGS)).toEqual([entry]);
  });

  it('refuses a file that is not markdown, a missing hash and an empty list, with the path of the key', () => {
    const sha256 = sha256Hex(Buffer.from('x'));
    for (const value of [[{ path: 'prompts/legal.txt', sha256 }], [{ path: 'prompts/a.md' }], []]) {
      expect(() => section().files(value, DEFAULT_BUNDLES_SETTINGS)).toThrow(BundleRejection);
    }
    expect(() => section().files('prompts/legal.md', DEFAULT_BUNDLES_SETTINGS)).toThrow(
      /bundle\.yaml: prompts/,
    );
  });

  it('limits how many prompts a bundle brings (bundles.sections.prompts.max_prompts)', () => {
    const sha256 = sha256Hex(Buffer.from('x'));
    const value = [1, 2, 3].map((n) => ({ path: `prompts/r${String(n)}.md`, sha256 }));
    const settings = {
      ...DEFAULT_BUNDLES_SETTINGS,
      sections: {
        ...DEFAULT_BUNDLES_SETTINGS.sections,
        prompts: { max_prompts: 2, max_prompt_bytes: 1024 },
      },
    };
    expect(() => section().files(value, settings)).toThrow(/max_prompts is 2/);
  });
});

describe('the prompts section: prepare', () => {
  it('names the role of each file and asks for nothing', async () => {
    const prepared = await section().prepare(
      [file('prompts/legal.md', 'Read the contract.')],
      context,
    );
    expect(prepared.items).toEqual([
      {
        ref: 'acme/legal',
        path: 'prompts/legal.md',
        description: 'the prompt of the role acme/legal',
      },
    ]);
    expect(prepared.permissions.effects).toEqual([]);
    expect(await store.list()).toEqual([]);
  });

  it('shows a prompt for an official role as the effect prompt_override', async () => {
    const prepared = await section().prepare([file('prompts/actor.md', 'Be careful.')], context);
    expect(prepared.items[0]?.ref).toBe('actor');
    expect(prepared.permissions.effects).toEqual(['prompt_override']);
  });

  it('refuses a prompt for an official role when prompts.bundle.official_roles is deny', async () => {
    allowOfficial = false;
    await expect(
      section().prepare([file('prompts/actor.md', 'Be careful.')], context),
    ).rejects.toThrow(/official_roles is "deny"/);
  });

  it('collects every problem before it refuses', async () => {
    const failure: unknown = await section()
      .prepare(
        [
          file('prompts/Bad.md', 'x'),
          file('prompts/empty.md', '  \n'),
          file('prompts/legal.md', 'ok'),
          file('other/legal.md', 'again'),
        ],
        context,
      )
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BundleRejection);
    const message = (failure as BundleRejection).message;
    expect(message).toContain('prompts/Bad.md');
    expect(message).toContain('the prompt is empty');
    expect(message).toContain('already is the prompt of acme/legal');
    expect((failure as BundleRejection).reason).toBe('section_invalid');
  });

  it('refuses a prompt over the size limit and a file that is not text', async () => {
    const settings = {
      ...DEFAULT_BUNDLES_SETTINGS,
      sections: {
        ...DEFAULT_BUNDLES_SETTINGS.sections,
        prompts: { max_prompts: 5, max_prompt_bytes: 10 },
      },
    };
    await expect(
      section().prepare([file('prompts/big.md', 'x'.repeat(11))], { ...context, settings }),
    ).rejects.toThrow(/max_prompt_bytes is 10/);
    await expect(
      section().prepare(
        [{ path: 'prompts/bin.md', bytes: Buffer.from([0xff, 0xfe, 0xfd]) }],
        context,
      ),
    ).rejects.toBeInstanceOf(InvalidInput);
  });
});

describe('the prompts section: install, enable, disable, remove', () => {
  it('commit saves the text, the hash and the role, active by default', async () => {
    const prepared = await section().prepare([file('prompts/legal.md', 'Read it.')], context);
    const committed = await prepared.commit({ activate: 'when_none' });
    expect(committed.saved).toEqual([{ ref: 'acme/legal', active: true }]);
    const saved = await store.get('acme');
    expect(saved?.prompts).toEqual([
      {
        role: 'acme/legal',
        path: 'prompts/legal.md',
        sha256: sha256Hex(Buffer.from('Read it.')),
        text: 'Read it.',
      },
    ]);
    const onDisk = await readFile(bundlePromptsFile(tmp.dir), 'utf8');
    expect(onDisk).toContain('Read it.');
  });

  it('`activate: never` installs it disabled, and enable and disable turn it on and off', async () => {
    const prepared = await section().prepare([file('prompts/legal.md', 'Read it.')], context);
    const committed = await prepared.commit({ activate: 'never' });
    expect(committed.saved).toEqual([{ ref: 'acme/legal', active: false }]);
    const installed = { bundleId: 'acme', refs: ['acme/legal'] };
    const all = bundlePromptLayer(store, { isRegistered: () => true, allowOfficial: () => true });
    expect(await all()).toEqual([]);
    await section().enable(installed);
    expect((await all()).map((one) => one.label)).toEqual(['acme']);
    await section().disable(installed);
    expect(await all()).toEqual([]);
  });

  it('undo puts back what was there before (a new bundle is forgotten, an update goes back)', async () => {
    const first = await (
      await section().prepare([file('prompts/legal.md', 'One.')], context)
    ).commit({ activate: 'always' });
    const second = await (
      await section().prepare([file('prompts/legal.md', 'Two.')], context)
    ).commit({ activate: 'always' });
    expect((await store.get('acme'))?.prompts[0]?.text).toBe('Two.');
    await second.undo();
    expect((await store.get('acme'))?.prompts[0]?.text).toBe('One.');
    await first.undo();
    expect(await store.get('acme')).toBeUndefined();
  });

  it('remove says each role it removed and forgets the bundle; checkRemovable never blocks', async () => {
    await (
      await section().prepare(
        [file('prompts/legal.md', 'One.'), file('prompts/tax.md', 'Two.')],
        context,
      )
    ).commit({ activate: 'always' });
    const installed = { bundleId: 'acme', refs: ['acme/legal', 'acme/tax'] };
    await expect(section().checkRemovable(installed)).resolves.toBeUndefined();
    const removed: string[] = [];
    await section().remove(installed, (ref) => removed.push(ref));
    expect(removed).toEqual(['acme/legal', 'acme/tax']);
    expect(await store.list()).toEqual([]);
  });
});

describe('the bundle layer (bundlePromptLayer)', () => {
  it('has one source per active bundle in the order of installation, and a later install wins', async () => {
    await store.put({
      bundle: 'one',
      enabled: true,
      prompts: [
        { role: 'one/a', path: 'a.md', sha256: sha256Hex(Buffer.from('1')), text: 'One A.' },
      ],
    });
    await store.put({
      bundle: 'two',
      enabled: true,
      prompts: [
        { role: 'two/a', path: 'a.md', sha256: sha256Hex(Buffer.from('2')), text: 'Two A.' },
      ],
    });
    // Updating the first one does not move it after the second.
    await store.put({
      bundle: 'one',
      enabled: true,
      prompts: [
        { role: 'one/a', path: 'a.md', sha256: sha256Hex(Buffer.from('3')), text: 'One A v2.' },
      ],
    });
    const layer = bundlePromptLayer(store, { isRegistered: () => true, allowOfficial: () => true });
    expect((await layer()).map((one) => one.label)).toEqual(['one', 'two']);
  });

  it('ignores a prompt for a role the registry does not have, and an official one when denied', async () => {
    await store.put({
      bundle: 'acme',
      enabled: true,
      prompts: [
        { role: 'acme/legal', path: 'a.md', sha256: sha256Hex(Buffer.from('1')), text: 'Legal.' },
        { role: 'acme/ghost', path: 'b.md', sha256: sha256Hex(Buffer.from('2')), text: 'Ghost.' },
        { role: 'actor', path: 'c.md', sha256: sha256Hex(Buffer.from('3')), text: 'Actor.' },
      ],
    });
    let allow = false;
    const layer = bundlePromptLayer(store, {
      isRegistered: (role) => role !== 'acme/ghost',
      allowOfficial: () => allow,
    });
    const [denied] = await layer();
    expect(await denied?.source.roles()).toEqual(['acme/legal']);
    allow = true;
    const [allowed] = await layer();
    expect(await allowed?.source.roles()).toEqual(['acme/legal', 'actor']);
    await expect(allowed?.source.get('acme/ghost')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('BundlePromptStore', () => {
  it('survives a restart (a new store reads the file) and refuses a file that is not a store', async () => {
    await store.put({
      bundle: 'acme',
      enabled: true,
      prompts: [{ role: 'acme/a', path: 'a.md', sha256: sha256Hex(Buffer.from('1')), text: 'A.' }],
    });
    const again = new BundlePromptStore(bundlePromptsFile(tmp.dir));
    expect((await again.list()).map((entry) => entry.bundle)).toEqual(['acme']);
    const broken = new BundlePromptStore(`${tmp.dir}/broken.json`);
    await writeFile(`${tmp.dir}/broken.json`, '{"version":9}');
    await expect(broken.list()).rejects.toBeInstanceOf(InvalidInput);
  });

  it('setEnabled of a bundle it does not have says NotFound', async () => {
    await expect(store.setEnabled('nobody', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
