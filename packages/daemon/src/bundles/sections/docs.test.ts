// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../../test-helpers.js';
import { DEFAULT_BUNDLE_DOCS_SETTINGS, DEFAULT_BUNDLES_SETTINGS } from '../config.js';
import { BundleDocsStore, bundleDocsFile } from '../docs/store.js';
import { BundleRejection } from '../errors.js';
import { sha256Hex } from '../manifest.js';
import type { LoadedBundleFile } from '../sections.js';
import { createDocsSection, docRoleOf, docTitleOf, DOCS_SECTION } from './docs.js';

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let store: BundleDocsStore;

beforeEach(async () => {
  tmp = await makeTempDataDir();
  store = new BundleDocsStore(bundleDocsFile(tmp.dir));
});

afterEach(async () => {
  await tmp.dispose();
});

function file(path: string, text: string): LoadedBundleFile {
  return { path, bytes: Buffer.from(text, 'utf8') };
}

function entry(
  path: string,
  text: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { path, sha256: sha256Hex(Buffer.from(text, 'utf8')), ...extra };
}

function section() {
  return createDocsSection({ store });
}

function contextOf(value: unknown, settings = DEFAULT_BUNDLES_SETTINGS) {
  return { bundleId: 'acme', settings, value };
}

function withLimits(max_docs: number, max_file_bytes: number) {
  return {
    ...DEFAULT_BUNDLES_SETTINGS,
    sections: { ...DEFAULT_BUNDLES_SETTINGS.sections, docs: { max_docs } },
    docs: { ...DEFAULT_BUNDLE_DOCS_SETTINGS, max_file_bytes },
  };
}

describe('docRoleOf and docTitleOf', () => {
  it('puts a bare role under the bundle and keeps an official or a full name as it is', () => {
    expect(docRoleOf('acme', 'legal')).toBe('acme/legal');
    expect(docRoleOf('acme', 'actor')).toBe('actor');
    expect(docRoleOf('acme', 'other/legal')).toBe('other/legal');
  });

  it('takes the title from the manifest, then the first heading of a .md, then the file name', () => {
    expect(docTitleOf({ path: 'docs/a.md', title: 'Given' }, '# Heading')).toBe('Given');
    expect(docTitleOf({ path: 'docs/a.md' }, 'intro\n\n## The runbook ##\nbody')).toBe(
      'The runbook',
    );
    expect(docTitleOf({ path: 'docs/a.md' }, 'no heading here')).toBe('a');
    expect(docTitleOf({ path: 'docs/notes.txt' }, '# not a heading in a .txt')).toBe('notes');
  });
});

describe('the docs section: the manifest', () => {
  it('is called docs and lists the files with their hashes, whatever the metadata', () => {
    expect(section().name).toBe(DOCS_SECTION);
    const value = [
      entry('docs/a.md', 'A', { title: 'A', tags: ['ops'], roles: ['actor'], scenarios: ['task'] }),
      entry('docs/b.txt', 'B'),
    ];
    expect(section().files(value, DEFAULT_BUNDLES_SETTINGS)).toEqual(
      value.map((one) => ({ path: one.path, sha256: one.sha256 })),
    );
  });

  it('refuses a file that is not .md or .txt (images, diagrams and PDF are not read), with the path of the key', () => {
    for (const path of ['docs/a.pdf', 'docs/a.png', 'docs/a.mmd', 'docs/a']) {
      expect(() => section().files([entry(path, 'x')], DEFAULT_BUNDLES_SETTINGS)).toThrow(
        BundleRejection,
      );
    }
    expect(() => section().files('docs/a.md', DEFAULT_BUNDLES_SETTINGS)).toThrow(
      /bundle\.yaml: docs/,
    );
  });

  it('refuses an empty list, a missing hash, an unknown field, a bad tag, a bad role and an unknown scenario kind', () => {
    const bad: unknown[] = [
      [],
      [{ path: 'docs/a.md' }],
      [entry('docs/a.md', 'x', { owner: 'me' })],
      [entry('docs/a.md', 'x', { tags: ['Not A Tag'] })],
      [entry('docs/a.md', 'x', { roles: ['Not A Role'] })],
      [entry('docs/a.md', 'x', { scenarios: ['workshop'] })],
    ];
    for (const value of bad) {
      expect(() => section().files(value, DEFAULT_BUNDLES_SETTINGS)).toThrow(BundleRejection);
    }
  });

  it('limits how many documents a bundle brings (bundles.sections.docs.max_docs)', () => {
    const value = [1, 2, 3].map((n) => entry(`docs/d${String(n)}.md`, String(n)));
    expect(() => section().files(value, withLimits(2, 1024))).toThrow(/max_docs is 2/);
    expect(section().files(value, withLimits(3, 1024))).toHaveLength(3);
  });
});

describe('the docs section: prepare', () => {
  it('describes each document and asks for nothing; nothing is saved yet', async () => {
    const value = [
      entry('docs/runbook.md', '# Deploy\nSteps.', {
        tags: ['ops', 'ops'],
        roles: ['legal', 'actor'],
        scenarios: ['project'],
      }),
    ];
    const prepared = await section().prepare(
      [file('docs/runbook.md', '# Deploy\nSteps.')],
      contextOf(value),
    );
    expect(prepared.items).toEqual([
      {
        ref: 'docs/runbook.md',
        path: 'docs/runbook.md',
        description: 'Deploy [ops]; read by acme/legal, actor; only in project scenarios',
      },
    ]);
    expect(prepared.permissions.effects).toEqual([]);
    expect(await store.list()).toEqual([]);
  });

  it('says in the description that a document with no role is read by no declared role', async () => {
    const prepared = await section().prepare(
      [file('docs/a.txt', 'Text.')],
      contextOf([entry('docs/a.txt', 'Text.')]),
    );
    expect(prepared.items[0]?.description).toBe('a; read by no declared role');
  });

  it('collects every problem before it refuses', async () => {
    const value = [entry('docs/empty.md', ' \n'), entry('docs/ok.md', 'ok')];
    const failure: unknown = await section()
      .prepare(
        [file('docs/empty.md', ' \n'), file('docs/ok.md', 'ok'), file('docs/stray.md', 'stray')],
        contextOf(value),
      )
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BundleRejection);
    const message = (failure as BundleRejection).message;
    expect(message).toContain('docs/empty.md: the document is empty');
    expect(message).toContain('docs/stray.md: not listed in the docs section');
    expect((failure as BundleRejection).reason).toBe('section_invalid');
  });

  it('refuses a document over bundles.docs.max_file_bytes as a limit, and a file that is not text', async () => {
    const value = [entry('docs/big.md', 'x'.repeat(11))];
    const failure: unknown = await section()
      .prepare([file('docs/big.md', 'x'.repeat(11))], contextOf(value, withLimits(5, 10)))
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BundleRejection);
    expect((failure as BundleRejection).reason).toBe('limits');
    expect((failure as BundleRejection).message).toMatch(/max_file_bytes is 10/);
    await expect(
      section().prepare(
        [{ path: 'docs/bin.md', bytes: Buffer.from([0xff, 0xfe, 0xfd]) }],
        contextOf([entry('docs/bin.md', 'x')]),
      ),
    ).rejects.toThrow();
  });
});

describe('the docs section: install, enable, disable, remove', () => {
  const value = [
    entry('docs/runbook.md', '# Deploy\nSteps.', { roles: ['legal'], tags: ['ops'] }),
    entry('docs/policy.txt', 'Policy text.'),
  ];
  const files = [
    file('docs/runbook.md', '# Deploy\nSteps.'),
    file('docs/policy.txt', 'Policy text.'),
  ];

  it('commit copies the text and the metadata into the store, active by default', async () => {
    const committed = await (
      await section().prepare(files, contextOf(value))
    ).commit({
      activate: 'when_none',
    });
    expect(committed.saved).toEqual([
      { ref: 'docs/runbook.md', active: true },
      { ref: 'docs/policy.txt', active: true },
    ]);
    const saved = await store.get('acme');
    expect(saved?.enabled).toBe(true);
    expect(saved?.docs[0]).toEqual({
      path: 'docs/runbook.md',
      sha256: sha256Hex(Buffer.from('# Deploy\nSteps.')),
      format: 'md',
      title: 'Deploy',
      tags: ['ops'],
      roles: ['acme/legal'],
      scenarios: [],
      text: '# Deploy\nSteps.',
    });
    expect(saved?.docs[1]?.format).toBe('txt');
  });

  it('`activate: never` installs them disabled; enable and disable turn them on and off', async () => {
    const committed = await (
      await section().prepare(files, contextOf(value))
    ).commit({
      activate: 'never',
    });
    expect(committed.saved.every((item) => !item.active)).toBe(true);
    const installed = { bundleId: 'acme', refs: ['docs/runbook.md', 'docs/policy.txt'] };
    expect((await store.get('acme'))?.enabled).toBe(false);
    await section().enable(installed);
    expect((await store.get('acme'))?.enabled).toBe(true);
    await section().disable(installed);
    expect((await store.get('acme'))?.enabled).toBe(false);
  });

  it('enable and disable of a bundle with no documents do nothing', async () => {
    await expect(section().enable({ bundleId: 'nobody', refs: [] })).resolves.toBeUndefined();
    await expect(section().disable({ bundleId: 'nobody', refs: [] })).resolves.toBeUndefined();
  });

  it('undo puts back what was there before (a new bundle is forgotten, an update goes back)', async () => {
    const one = [entry('docs/a.md', 'One.')];
    const two = [entry('docs/a.md', 'Two.')];
    const first = await (
      await section().prepare([file('docs/a.md', 'One.')], contextOf(one))
    ).commit({ activate: 'always' });
    const second = await (
      await section().prepare([file('docs/a.md', 'Two.')], contextOf(two))
    ).commit({ activate: 'always' });
    expect((await store.get('acme'))?.docs[0]?.text).toBe('Two.');
    await second.undo();
    expect((await store.get('acme'))?.docs[0]?.text).toBe('One.');
    await first.undo();
    expect(await store.get('acme')).toBeUndefined();
  });

  it('remove says each document it removed and forgets the bundle; checkRemovable never blocks', async () => {
    await (await section().prepare(files, contextOf(value))).commit({ activate: 'always' });
    const installed = { bundleId: 'acme', refs: ['docs/runbook.md', 'docs/policy.txt'] };
    await expect(section().checkRemovable(installed)).resolves.toBeUndefined();
    const removed: string[] = [];
    await section().remove(installed, (ref) => removed.push(ref));
    expect(removed).toEqual(['docs/runbook.md', 'docs/policy.txt']);
    expect(await store.list()).toEqual([]);
  });
});
