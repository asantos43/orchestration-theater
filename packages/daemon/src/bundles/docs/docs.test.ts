// SPDX-License-Identifier: MPL-2.0
import { readFile, writeFile } from 'node:fs/promises';
import { InvalidInput } from '@otheater/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../../test-helpers.js';
import { sha256Hex } from '../manifest.js';
import {
  BundleDocsIndex,
  BundleDocsService,
  BundleDocsStore,
  bundleDocsFile,
  snippetOf,
  tokenize,
  type StoredBundleDocs,
  type StoredDoc,
} from './index.js';

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let store: BundleDocsStore;

beforeEach(async () => {
  tmp = await makeTempDataDir();
  store = new BundleDocsStore(bundleDocsFile(tmp.dir));
});

afterEach(async () => {
  await tmp.dispose();
});

function doc(path: string, text: string, extra: Partial<StoredDoc> = {}): StoredDoc {
  return {
    path,
    sha256: sha256Hex(Buffer.from(text, 'utf8')),
    format: path.endsWith('.txt') ? 'txt' : 'md',
    title: path,
    tags: [],
    roles: [],
    scenarios: [],
    text,
    ...extra,
  };
}

function bundle(
  id: string,
  docs: StoredDoc[],
  enabled = true,
): Omit<StoredBundleDocs, 'seq'> {
  return { bundle: id, enabled, docs };
}

describe('BundleDocsStore', () => {
  it('saves in a private file, survives a restart and keeps the order of the bundles', async () => {
    await store.put(bundle('one', [doc('a.md', 'A')]));
    await store.put(bundle('two', [doc('b.md', 'B')]));
    // An update does not move the bundle after the other one.
    await store.put(bundle('one', [doc('a.md', 'A v2')]));
    const again = new BundleDocsStore(bundleDocsFile(tmp.dir));
    expect((await again.list()).map((entry) => entry.bundle)).toEqual(['one', 'two']);
    expect((await again.get('one'))?.docs[0]?.text).toBe('A v2');
    expect(await readFile(bundleDocsFile(tmp.dir), 'utf8')).toContain('A v2');
  });

  it('put answers what was there, and restore puts it back or forgets the bundle', async () => {
    expect(await store.put(bundle('one', [doc('a.md', 'A')]))).toBeUndefined();
    const previous = await store.put(bundle('one', [doc('a.md', 'A2')]));
    expect(previous?.docs[0]?.text).toBe('A');
    await store.restore('one', previous);
    expect((await store.get('one'))?.docs[0]?.text).toBe('A');
    await store.restore('one', undefined);
    expect(await store.get('one')).toBeUndefined();
  });

  it('setEnabled turns the bundle on and off, and says NotFound for one it does not have', async () => {
    await store.put(bundle('one', [doc('a.md', 'A')], false));
    await store.setEnabled('one', true);
    expect((await store.get('one'))?.enabled).toBe(true);
    await expect(store.setEnabled('nobody', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('remove forgets a bundle and does not mind one it does not have', async () => {
    await store.put(bundle('one', [doc('a.md', 'A')]));
    await store.remove('one');
    await store.remove('one');
    expect(await store.list()).toEqual([]);
  });

  it('counts a revision for every write, so an index knows it is stale', async () => {
    const start = store.revision;
    await store.put(bundle('one', [doc('a.md', 'A')]));
    await store.setEnabled('one', false);
    expect(store.revision).toBe(start + 2);
  });

  it('refuses a file that is not a store, and a document that is not valid', async () => {
    const path = `${tmp.dir}/broken.json`;
    await writeFile(path, '{"version":9}');
    await expect(new BundleDocsStore(path).list()).rejects.toBeInstanceOf(InvalidInput);
    await writeFile(path, 'not json');
    await expect(new BundleDocsStore(path).list()).rejects.toBeInstanceOf(InvalidInput);
    await expect(
      store.put(bundle('one', [doc('a.md', 'A', { roles: ['Not A Role'] })])),
    ).rejects.toThrow();
  });
});

describe('tokenize and snippetOf', () => {
  it('lowercases, drops accents and the words of one character', () => {
    expect(tokenize('A Política de Férias, 2026!')).toEqual(['politica', 'de', 'ferias', '2026']);
  });

  it('takes a piece of the text around the first word of the query, on one line', () => {
    const text = `${'intro '.repeat(60)}\nThe rollback procedure is simple.\n${'tail '.repeat(60)}`;
    const snippet = snippetOf(text, 'rollback');
    expect(snippet).toContain('rollback procedure');
    expect(snippet).not.toContain('\n');
    expect(snippet.startsWith('...')).toBe(true);
    expect(snippetOf('short text', 'nothing')).toBe('short text');
  });
});

describe('BundleDocsIndex', () => {
  const bundles: StoredBundleDocs[] = [
    {
      bundle: 'acme',
      seq: 1,
      enabled: true,
      docs: [
        doc('docs/deploy.md', 'The deploy runbook: run the pipeline, then check the health page.', {
          title: 'Deploy runbook',
          tags: ['ops'],
        }),
        doc('docs/vacation.txt', 'Política de férias da empresa. Vacation requests go to HR.', {
          title: 'Vacation policy',
        }),
        doc('docs/rollback.md', 'To roll back, deploy the previous tag again. Rollback is safe.', {
          title: 'Rollback',
        }),
      ],
    },
    {
      bundle: 'off',
      seq: 2,
      enabled: false,
      docs: [doc('docs/secret.md', 'deploy secrets live here')],
    },
  ];

  it('indexes only the bundles that are enabled', () => {
    const index = BundleDocsIndex.build(bundles);
    expect(index.docs().map((one) => one.path)).toEqual([
      'docs/deploy.md',
      'docs/rollback.md',
      'docs/vacation.txt',
    ]);
    expect(index.get('acme', 'docs/deploy.md')?.title).toBe('Deploy runbook');
    expect(index.get('off', 'docs/secret.md')).toBeUndefined();
  });

  it('finds a document by a term of its text, of its title or of a tag', () => {
    const index = BundleDocsIndex.build(bundles);
    expect(index.search('pipeline').map((hit) => hit.doc.path)).toEqual(['docs/deploy.md']);
    expect(index.search('vacation').map((hit) => hit.doc.path)).toEqual(['docs/vacation.txt']);
    expect(index.search('ops').map((hit) => hit.doc.path)).toEqual(['docs/deploy.md']);
  });

  it('ignores case and accents, and a word matches the words that begin with it', () => {
    const index = BundleDocsIndex.build(bundles);
    expect(index.search('POLITICA FERIAS').map((hit) => hit.doc.path)).toEqual([
      'docs/vacation.txt',
    ]);
    expect(index.search('vacat').map((hit) => hit.doc.path)).toEqual(['docs/vacation.txt']);
    // two letters never match by prefix
    expect(index.search('pi')).toEqual([]);
  });

  it('puts a document with every word of the query before one with only some', () => {
    const index = BundleDocsIndex.build(bundles);
    const hits = index.search('rollback deploy');
    expect(hits[0]?.doc.path).toBe('docs/rollback.md');
    expect(hits.map((hit) => hit.doc.path)).toContain('docs/deploy.md');
    expect(hits[0]?.matched).toBe(2);
    expect(hits[1]?.matched).toBe(1);
  });

  it('finds nothing for an empty query, a word that is not there, or what the filter refuses', () => {
    const index = BundleDocsIndex.build(bundles);
    expect(index.search('   ')).toEqual([]);
    expect(index.search('zebra')).toEqual([]);
    expect(index.search('deploy', (one) => one.path !== 'docs/deploy.md').map((h) => h.doc.path)).toEqual(
      ['docs/rollback.md'],
    );
  });
});

describe('BundleDocsService', () => {
  it('builds the index once while the store does not change', async () => {
    await store.put(bundle('one', [doc('a.md', 'alpha')]));
    const service = new BundleDocsService(store);
    const first = await service.index();
    expect(await service.index()).toBe(first);
    expect(first.search('alpha')).toHaveLength(1);
  });

  it('builds it again after an install, an enable, a disable and a removal', async () => {
    const service = new BundleDocsService(store);
    expect((await service.index()).docs()).toEqual([]);
    await store.put(bundle('one', [doc('a.md', 'alpha')], false));
    expect((await service.index()).docs()).toEqual([]);
    await store.setEnabled('one', true);
    expect((await service.index()).search('alpha')).toHaveLength(1);
    await store.setEnabled('one', false);
    expect((await service.index()).search('alpha')).toEqual([]);
    await store.setEnabled('one', true);
    await store.remove('one');
    expect((await service.index()).docs()).toEqual([]);
  });

  it('shares one build between two calls that find it stale', async () => {
    await store.put(bundle('one', [doc('a.md', 'alpha')]));
    const service = new BundleDocsService(store);
    const [one, two] = await Promise.all([service.index(), service.index()]);
    expect(one).toBe(two);
  });
});
