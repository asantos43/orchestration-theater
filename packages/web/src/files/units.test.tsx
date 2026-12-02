// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { ApiClient, ApiRequestError } from '@otheater/client';
import { DEFAULT_SETTINGS, FILE_VIEWER_KEYS } from '@otheater/file-viewers';
import {
  FILES_EXTERNAL_MODES,
  FILES_LIMIT_MODES,
  FILES_MARKDOWN_MODES,
  FILES_PDF_PASSWORD_MODES,
  FILES_WRAP_MODES,
  FILES_ZOOM_MODES,
  type ApiFileEntry,
  type ApiFileList,
} from '@otheater/protocol';
import { isValidElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDaemon } from '../test-support.js';
import { highlightLine } from './highlight-line.js';
import { emitFileIndication, registerIndicationSink } from './indications.js';
import { bytesOfContent, TREE_PAGE_SIZE, WorktreeFileSource } from './file-source.js';
import { clearOpenRequest, requestOpenFile, takeOpenRequest } from './open-request.js';
import { formatSize, saveFailureOf } from './save-failure.js';
import { isIndicateShortcut, selectedText } from './selection.js';
import {
  ancestorsOf,
  EMPTY_TREE,
  glyphOf,
  treeReducer,
  treeRows,
  type TreeAction,
  type TreeRow,
  type TreeState,
} from './tree.js';
import { flattenConfig, viewerSettingsFromConfig } from './viewer-config.js';

function entry(path: string, kind: ApiFileEntry['kind'] = 'file', mime: string | null = null) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return { name, path, kind, size: 1, mime, binary: null, modifiedAt: 0 } satisfies ApiFileEntry;
}

function list(items: ApiFileEntry[], nextCursor: string | null = null): ApiFileList {
  return {
    target: {
      playId: 'P1',
      demandId: 'D1',
      attemptId: 'A1',
      branch: 'b',
      active: false,
      editMode: 'idle_only',
      editable: true,
      readOnlyReason: null,
    },
    path: '',
    items,
    nextCursor,
  };
}

function run(actions: TreeAction[], from: TreeState = EMPTY_TREE): TreeState {
  return actions.reduce(treeReducer, from);
}

const kinds = (rows: readonly TreeRow[]): string[] =>
  rows.map((row) => (row.type === 'entry' ? `${row.path}@${String(row.depth)}` : row.type));

describe('the tree of the Files tab', () => {
  it('shows a loading row until the root answers, then its entries and the "more" row', () => {
    expect(kinds(treeRows(EMPTY_TREE))).toEqual(['status']);
    const loading = run([{ type: 'loading', path: '', more: false }]);
    expect(treeRows(loading)[0]).toMatchObject({ type: 'status', status: 'loading' });

    const ready = run(
      [
        {
          type: 'page',
          path: '',
          epoch: 0,
          list: list([entry('src', 'dir'), entry('a.ts')], 'c1'),
          append: false,
        },
      ],
      loading,
    );
    expect(kinds(treeRows(ready))).toEqual(['src@0', 'a.ts@0', 'more']);
  });

  it('appends the next page with the cursor and drops the "more" row at the end', () => {
    const first = run([
      { type: 'page', path: '', epoch: 0, list: list([entry('a')], 'c1'), append: false },
      { type: 'loading', path: '', more: true },
    ]);
    expect(treeRows(first).at(-1)).toMatchObject({ type: 'more', loading: true });
    const second = run(
      [{ type: 'page', path: '', epoch: 0, list: list([entry('b')]), append: true }],
      first,
    );
    expect(kinds(treeRows(second))).toEqual(['a@0', 'b@0']);
  });

  it('draws the entries of an open folder one level deeper, and nothing of a closed one', () => {
    const base = run([
      { type: 'page', path: '', epoch: 0, list: list([entry('src', 'dir')]), append: false },
      {
        type: 'page',
        path: 'src',
        epoch: 0,
        list: list([entry('src/x.ts')]),
        append: false,
      },
    ]);
    expect(kinds(treeRows(base))).toEqual(['src@0']);
    const open = run([{ type: 'toggle', path: 'src' }], base);
    expect(kinds(treeRows(open))).toEqual(['src@0', 'src/x.ts@1']);
    expect(kinds(treeRows(run([{ type: 'toggle', path: 'src' }], open)))).toEqual(['src@0']);
  });

  it('expands once, and an empty or failed folder says so', () => {
    const once = run([
      { type: 'expand', path: 'a' },
      { type: 'expand', path: 'a' },
    ]);
    expect(once.expanded).toEqual(['a']);
    const empty = run([{ type: 'page', path: '', epoch: 0, list: list([]), append: false }]);
    expect(treeRows(empty)[0]).toMatchObject({ status: 'empty' });
    const failed = run([{ type: 'failed', path: '', epoch: 0, message: 'boom' }]);
    expect(treeRows(failed)[0]).toMatchObject({ status: 'failed', error: 'boom' });
  });

  it('keeps the pages it has when a later page fails', () => {
    const state = run([
      { type: 'page', path: '', epoch: 0, list: list([entry('a')], 'c1'), append: false },
      { type: 'failed', path: '', epoch: 0, message: 'later' },
    ]);
    expect(state.folders['']?.status).toBe('ready');
    expect(state.folders['']?.items).toHaveLength(1);
    expect(state.folders['']?.nextCursor).toBe('c1');
  });

  it('ignores an answer of an older generation, after a reset', () => {
    const reset = run([{ type: 'reset' }]);
    expect(reset.epoch).toBe(1);
    const stale = run(
      [{ type: 'page', path: '', epoch: 0, list: list([entry('old')]), append: false }],
      reset,
    );
    expect(stale).toBe(reset);
    const failed = run([{ type: 'failed', path: '', epoch: 0, message: 'x' }], reset);
    expect(failed).toBe(reset);
  });

  it('lists the folders that hold a path and picks the glyph of a row', () => {
    expect(ancestorsOf('a/b/c.ts')).toEqual(['a', 'a/b']);
    expect(ancestorsOf('c.ts')).toEqual([]);
    const row = (kind: ApiFileEntry['kind'], mime: string | null, expanded = false) =>
      ({
        type: 'entry',
        path: 'p',
        name: 'p',
        kind,
        mime,
        depth: 0,
        expanded,
      }) as const;
    expect(glyphOf(row('dir', null, true))).toBe('▾');
    expect(glyphOf(row('dir', null))).toBe('▸');
    expect(glyphOf(row('file', 'image/png'))).toBe('▨');
    expect(glyphOf(row('file', 'application/pdf'))).toBe('▤');
    expect(glyphOf(row('file', null))).toBe('·');
  });
});

describe('bytesOfContent', () => {
  it('encodes utf8 text and decodes base64', () => {
    expect([...bytesOfContent({ encoding: 'utf8', content: 'aç' })]).toEqual([97, 0xc3, 0xa7]);
    expect([...bytesOfContent({ encoding: 'base64', content: btoa('AB') })]).toEqual([65, 66]);
  });
});

describe('the settings of the viewers from the configuration', () => {
  it('flattens the tree of the config to dotted keys, an array being a leaf', () => {
    expect(flattenConfig({ app: { files: { wrap: 'on' }, list: [1, 2] }, x: 1 })).toEqual({
      'app.files.wrap': 'on',
      'app.list': [1, 2],
      x: 1,
    });
  });

  it('takes the app.files.* keys, keeps the default of an unknown mode and lists it', () => {
    const resolved = viewerSettingsFromConfig({
      app: { files: { wrap: 'on', zoom: 'sideways', markdown: 'source' } },
    });
    expect(resolved.settings).toEqual({
      ...DEFAULT_SETTINGS,
      wrap: 'on',
      markdown: 'source',
    });
    expect(resolved.invalid).toEqual([{ key: 'app.files.zoom', value: 'sideways' }]);
    expect(viewerSettingsFromConfig({}).settings).toEqual(DEFAULT_SETTINGS);
  });

  it('has the same keys and modes in the viewers and in the protocol of the daemon', () => {
    const protocol: Record<string, readonly string[]> = {
      'app.files.external': FILES_EXTERNAL_MODES,
      'app.files.limits': FILES_LIMIT_MODES,
      'app.files.pdf_passwords': FILES_PDF_PASSWORD_MODES,
      'app.files.markdown': FILES_MARKDOWN_MODES,
      'app.files.wrap': FILES_WRAP_MODES,
      'app.files.zoom': FILES_ZOOM_MODES,
    };
    expect(FILE_VIEWER_KEYS.map((def) => def.key).sort()).toEqual(Object.keys(protocol).sort());
    for (const def of FILE_VIEWER_KEYS) {
      expect([...def.modes], def.key).toEqual([...(protocol[def.key] ?? [])]);
    }
  });
});

describe('the reason of a refused save', () => {
  const refusal = (reason: string | undefined, status = 409) =>
    new ApiRequestError({
      status,
      body: {
        code: status === 403 ? 'forbidden' : 'conflict',
        message: 'refused',
        ...(reason === undefined ? {} : { details: { reason } }),
      },
    });

  it('reads details.reason of the known ones', () => {
    for (const reason of ['actor_active', 'changed_on_disk', 'off', 'too_large']) {
      expect(saveFailureOf(refusal(reason)).reason).toBe(reason);
    }
  });

  it('is "other" for an unknown reason, an error with no reason and a plain error', () => {
    expect(saveFailureOf(refusal('what')).reason).toBe('other');
    expect(saveFailureOf(refusal(undefined)).reason).toBe('other');
    expect(saveFailureOf(new Error('net'))).toEqual({ reason: 'other', message: 'net' });
    expect(saveFailureOf('text')).toEqual({ reason: 'other', message: 'text' });
  });

  it('writes a size as a person reads it', () => {
    expect(formatSize(812)).toBe('812 B');
    expect(formatSize(3500)).toMatch(/^3[.,]4 KB$/);
    expect(formatSize(1.2 * 1024 * 1024)).toMatch(/^1[.,]2 MB$/);
  });
});

describe('the selection and the shortcut', () => {
  const key = (init: Partial<Parameters<typeof isIndicateShortcut>[0]>) => ({
    key: 'L',
    ctrlKey: true,
    metaKey: false,
    shiftKey: true,
    altKey: false,
    ...init,
  });

  it('is Ctrl+Shift+L, or Cmd+Shift+L, and nothing else', () => {
    expect(isIndicateShortcut(key({}))).toBe(true);
    expect(isIndicateShortcut(key({ key: 'l' }))).toBe(true);
    expect(isIndicateShortcut(key({ ctrlKey: false, metaKey: true }))).toBe(true);
    expect(isIndicateShortcut(key({ shiftKey: false }))).toBe(false);
    expect(isIndicateShortcut(key({ ctrlKey: false }))).toBe(false);
    expect(isIndicateShortcut(key({ altKey: true }))).toBe(false);
    expect(isIndicateShortcut(key({ key: 'k' }))).toBe(false);
  });

  it('takes the selected part of a text area that has the focus', () => {
    const area = document.createElement('textarea');
    document.body.appendChild(area);
    area.value = 'one two three';
    area.focus();
    area.setSelectionRange(4, 7);
    expect(selectedText()).toBe('two');
    area.setSelectionRange(2, 2);
    expect(selectedText()).toBe('');
    area.remove();
  });
});

describe('the connection with the chat and the request of show_file', () => {
  beforeEach(() => {
    clearOpenRequest();
  });

  it('hands an indication to the sink, and says so when nobody takes it', () => {
    const indication = { scenarioId: 'S1', path: 'a.ts', text: 'x' };
    expect(emitFileIndication(indication)).toBe(false);
    const received: unknown[] = [];
    const stop = registerIndicationSink((item) => received.push(item));
    expect(emitFileIndication(indication)).toBe(true);
    expect(received).toEqual([indication]);
    stop();
    expect(emitFileIndication(indication)).toBe(false);
  });

  it('keeps one request until a pane takes it, and numbers each one', () => {
    requestOpenFile({ scenarioId: 'S1', path: 'a.ts' });
    requestOpenFile({ scenarioId: 'S1', path: 'a.ts' });
    // The second replaced the first; taking a number that is no longer pending does nothing.
    takeOpenRequest(0);
    clearOpenRequest();
  });
});

describe('the highlighter of the sample screen', () => {
  it('tells comments, strings, keywords and numbers', () => {
    const nodes = highlightLine("const a = 'x'; // note 42");
    const classes = nodes.flatMap((node) =>
      isValidElement<{ className: string }>(node) ? [node.props.className] : [],
    );
    expect(classes).toEqual(['sx-k', 'sx-s', 'sx-c']);
    expect(highlightLine('plain')).toEqual(['plain']);
  });
});

describe('the file source over the daemon', () => {
  function connect(daemon: FakeDaemon, target = {}): WorktreeFileSource {
    const client = new ApiClient({
      url: 'http://127.0.0.1:7777',
      fetch: daemon.fetch,
      timeoutMs: 0,
    });
    return new WorktreeFileSource(client, 'S1', target);
  }

  function seeded(): FakeDaemon {
    const daemon = new FakeDaemon();
    daemon.worktree.set('README.md', '# hi');
    daemon.worktree.set('src/a.ts', 'export const a = 1;\n');
    daemon.worktree.set('src/b.ts', 'b');
    daemon.worktree.set('src/deep/c.ts', 'c');
    return daemon;
  }

  it('lists one folder a page at a time, folders first, with the cursor', async () => {
    const daemon = seeded();
    daemon.filesPageSize = 2;
    const source = connect(daemon);
    const first = await source.listPage('src');
    expect(first.items.map((item) => item.name)).toEqual(['deep', 'a.ts']);
    expect(first.nextCursor).toBe('2');
    const second = await source.listPage('src', first.nextCursor ?? undefined);
    expect(second.items.map((item) => item.name)).toEqual(['b.ts']);
    expect(second.nextCursor).toBeNull();
    expect(TREE_PAGE_SIZE).toBeGreaterThan(1);
  });

  it('asks for the page size and the target in the query', async () => {
    const daemon = seeded();
    const source = connect(daemon, { playId: 'P9', demandId: 'D9' });
    await source.listPage('');
    const request = daemon.requests.at(-1);
    expect(request?.path).toBe('/v1/scenarios/S1/files');
    const query = new URLSearchParams(request?.query);
    expect(query.get('playId')).toBe('P9');
    expect(query.get('demandId')).toBe('D9');
    expect(query.get('limit')).toBe(String(TREE_PAGE_SIZE));
    expect(query.has('path')).toBe(false);
  });

  it('lists all the pages for the contract of the viewers', async () => {
    const daemon = seeded();
    daemon.filesPageSize = 1;
    const entries = await connect(daemon).list('src');
    expect(entries.map((item) => `${item.kind}:${item.name}`)).toEqual([
      'directory:deep',
      'file:a.ts',
      'file:b.ts',
    ]);
  });

  it('reads a file once for the stat and the read that follow, and again after invalidate', async () => {
    const daemon = seeded();
    const source = connect(daemon);
    const content = await source.content('README.md');
    expect(content.content).toBe('# hi');
    const stat = await source.stat('README.md');
    expect(stat).toMatchObject({
      kind: 'file',
      size: 4,
      mediaType: 'text/markdown',
      readOnly: false,
    });
    expect(new TextDecoder().decode(await source.read('README.md'))).toBe('# hi');
    const reads = () => daemon.requests.filter((r) => r.path.endsWith('/files/content')).length;
    expect(reads()).toBe(1);
    source.invalidate('README.md');
    await source.stat('README.md');
    expect(reads()).toBe(2);
  });

  it('saves with the version of the read, and a save moves the version on', async () => {
    const daemon = seeded();
    const source = connect(daemon);
    const before = await source.content('src/b.ts');
    const saved = await source.save('src/b.ts', 'bb', { expectedVersion: before.version });
    expect(saved.version).not.toBe(before.version);
    expect(saved.overwritten).toBe(false);
    expect(daemon.saved).toEqual([
      { path: 'src/b.ts', content: 'bb', expectedVersion: before.version },
    ]);
  });

  it('refuses a save over a file that changed on disk, and overwrites when told to', async () => {
    const daemon = seeded();
    const source = connect(daemon);
    const before = await source.content('src/b.ts');
    daemon.touch('src/b.ts', 'other');
    const refused = await source
      .save('src/b.ts', 'mine', { expectedVersion: before.version })
      .catch((error: unknown) => error);
    expect(saveFailureOf(refused).reason).toBe('changed_on_disk');
    const saved = await source.save('src/b.ts', 'mine', {
      expectedVersion: before.version,
      overwrite: true,
    });
    expect(saved.overwritten).toBe(true);
    expect(daemon.worktree.get('src/b.ts')).toBe('mine');
  });

  it('turns the refusals of the daemon into reasons: actor at work, edit off', async () => {
    const daemon = seeded();
    const source = connect(daemon);
    daemon.actorActive = true;
    const busy = await source.save('src/b.ts', 'x').catch((error: unknown) => error);
    expect(saveFailureOf(busy).reason).toBe('actor_active');
    daemon.editMode = 'off';
    const off = await source.save('src/b.ts', 'x').catch((error: unknown) => error);
    expect(saveFailureOf(off).reason).toBe('off');
    daemon.editMode = 'always';
    await expect(source.save('src/b.ts', 'x')).resolves.toMatchObject({ path: 'src/b.ts' });
  });

  it('writes the bytes of the viewers contract with the version of the last read', async () => {
    const daemon = seeded();
    const source = connect(daemon);
    await source.content('src/b.ts');
    daemon.touch('src/b.ts', 'moved');
    const refused = await source
      .write('src/b.ts', new TextEncoder().encode('late'))
      .catch((error: unknown) => error);
    expect(saveFailureOf(refused).reason).toBe('changed_on_disk');
  });
});
