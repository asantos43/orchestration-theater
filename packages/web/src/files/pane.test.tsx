// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type { ApiEventEnvelope } from '@otheater/protocol';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishActiveScenarioId } from '../active-scenario.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeScenario,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../test-support.js';
import { registerIndicationSink, type FileIndication } from './indications.js';
import { clearOpenRequest } from './open-request.js';
import { SAMPLE_FILES_OPEN, SAMPLE_FILES_TEXTS, SAMPLE_FILES_TREE } from '../sample.js';

/*
 * The Files tab (P12c of docs/32): the `sample` screen of the mockup, and the `api` screen over the
 * routes of the daemon, with the file routes of the fake daemon.
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
  clearOpenRequest();
  publishActiveScenarioId(undefined);
  // What CodeMirror measures and happy-dom does not have.
  const range = Range.prototype as unknown as Record<string, unknown>;
  const rect = (): DOMRect => new DOMRect(0, 0, 0, 0);
  range.getClientRects ??= (): unknown => Object.assign([], { item: (): null => null });
  range.getBoundingClientRect ??= rect;
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

function mounted(): MountedApp {
  if (app === undefined) throw new Error('the app is not mounted');
  return app;
}

function openFilesTab(): void {
  const { container } = mounted();
  click(query(container, '#menu-add .ib'));
  click(query(container, '#menu-pop [data-open="files"]'));
}

/** The names of the rows of the tree, in order (`src/` for a folder). */
function treeNames(): string[] {
  return [...mounted().container.querySelectorAll('#f-tree .tr')].map(
    (row) => row.children[1]?.textContent ?? '',
  );
}

function treeRow(name: string): HTMLElement {
  const found = [...mounted().container.querySelectorAll<HTMLElement>('#f-tree .tr')].find(
    (row) => row.children[1]?.textContent === name,
  );
  if (found === undefined) throw new Error(`No row ${name} in ${treeNames().join(', ')}`);
  return found;
}

function button(label: string): HTMLElement {
  const found = [...mounted().container.querySelectorAll<HTMLElement>('#f-view button')].find(
    (node) => node.textContent === label,
  );
  if (found === undefined) throw new Error(`No button ${label}`);
  return found;
}

const viewerPath = (): string | undefined =>
  mounted().container.querySelector('#f-view .viewer-h b')?.textContent ?? undefined;

/** Types into a controlled text area, as the browser does. */
function type(area: HTMLTextAreaElement, value: string): void {
  act(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- the setter is called on the area right below
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the Files tab in the sample data mode', () => {
  async function mountSample(): Promise<void> {
    app = await mountApp({ locale: 'en' });
    openFilesTab();
  }

  it('draws the tree of the mockup and opens the example file', async () => {
    await mountSample();
    expect(treeNames()).toEqual(
      SAMPLE_FILES_TREE.map((node) => {
        const last = node.p.split('/').pop() ?? node.p;
        return node.t === 'dir' ? `${last}/` : last;
      }),
    );
    expect(viewerPath()).toBe(SAMPLE_FILES_OPEN);
    const lines = (SAMPLE_FILES_TEXTS[SAMPLE_FILES_OPEN] ?? '').split('\n').length;
    expect(mounted().container.querySelectorAll('#f-view .code .cl')).toHaveLength(lines);
    expect(treeRow('oauth.ts').classList.contains('on')).toBe(true);
  });

  it('folds a folder, and opens a picture and a PDF', async () => {
    await mountSample();
    const before = treeNames().length;
    click(treeRow('models/'));
    expect(treeNames().length).toBe(before - 1);
    click(treeRow('fluxo-oauth.png'));
    expect(viewerPath()).toBe('docs/fluxo-oauth.png');
    expect(mounted().container.querySelector('#f-view .imgv svg')).not.toBeNull();
    click(treeRow('relatorio-q3.pdf'));
    expect(mounted().container.querySelector('#f-view .pdf .pdf-pg')).not.toBeNull();
    click(button('›'));
    expect(query(mounted().container, '#f-view .pdf .actions .muted').textContent).toBe(
      'Page 2 of 3',
    );
  });

  it('locks the editor while the example Actor is active, and frees it when it is idle', async () => {
    await mountSample();
    click(button('Edit'));
    expect(query(mounted().container, '#f-ed').hasAttribute('disabled')).toBe(true);
    expect(query(mounted().container, '#f-view .note.warn').textContent).toContain(
      'app.files.edit: idle_only',
    );
    click(button('idle'));
    expect(query(mounted().container, '#f-ed').hasAttribute('disabled')).toBe(false);
    expect(query(mounted().container, '#f-view .note.ok').textContent).toContain('editing allowed');
  });

  it('keeps an edit until it is discarded', async () => {
    await mountSample();
    click(button('idle'));
    click(button('Edit'));
    type(query(mounted().container, '#f-ed') as HTMLTextAreaElement, 'changed');
    click(button('Save'));
    expect(mounted().container.querySelectorAll('#f-view .code .cl')).toHaveLength(1);
    click(button('Edit'));
    click(button('Discard'));
    expect(mounted().container.querySelectorAll('#f-view .code .cl').length).toBeGreaterThan(1);
  });

  it('does not call the daemon: it has no session', async () => {
    await mountSample();
    expect(mounted().container.querySelector('.files-empty')).toBeNull();
  });
});

function worktree(): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 5;
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja' })];
  daemon.worktree.set('README.md', '# Loja\n');
  daemon.worktree.set('src/a.ts', 'export const a = 1;\n');
  daemon.worktree.set('src/b.ts', 'const b = 2;\n');
  daemon.worktree.set('src/deep/c.ts', 'c');
  return daemon;
}

async function mountApi(daemon: FakeDaemon, pick = true): Promise<void> {
  app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
  const { container } = mounted();
  await settle(() => container.querySelectorAll('[data-sec="cen"] .item').length > 0, 'scenarios');
  if (pick) click(query(container, '[data-sec="cen"] .item'));
  openFilesTab();
}

async function openApiFile(path: string, name: string): Promise<void> {
  await settle(() => treeNames().includes(name), 'the tree');
  click(treeRow(name));
  await settle(() => viewerPath() === path, `the viewer of ${path}`);
  // The header gets its badges when the read is done.
  await settle(
    () => mounted().container.querySelector('#f-view .viewer-h .badge') !== null,
    `the read of ${path}`,
  );
}

describe('the Files tab in the api data mode', () => {
  it('asks to pick a scenario while the side bar has none', async () => {
    await mountApi(worktree(), false);
    expect(query(mounted().container, '.files-empty').textContent).toBe(
      'Pick a scenario in the side bar to see its files.',
    );
  });

  it('lists the root of the worktree, folders first, and opens a folder when clicked', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await settle(() => treeNames().length === 2, 'the root');
    expect(treeNames()).toEqual(['src/', 'README.md']);
    click(treeRow('src/'));
    await settle(() => treeNames().length === 5, 'the folder');
    expect(treeNames()).toEqual(['src/', 'deep/', 'a.ts', 'b.ts', 'README.md']);
    expect(
      daemon.requests.some(
        (r) => r.path === '/v1/scenarios/S1/files' && r.query.includes('path=src'),
      ),
    ).toBe(true);
    // Closed again: the entries leave the tree and no new read is made.
    click(treeRow('src/'));
    expect(treeNames()).toEqual(['src/', 'README.md']);
  });

  it('reads a folder by pages and asks for the next one with the cursor', async () => {
    const daemon = worktree();
    daemon.filesPageSize = 1;
    await mountApi(daemon);
    await settle(() => treeNames().includes('Show more'), 'the first page');
    expect(treeNames()).toEqual(['src/', 'Show more']);
    click(treeRow('Show more'));
    await settle(() => treeNames().includes('README.md'), 'the second page');
    expect(treeNames()).toEqual(['src/', 'README.md']);
  });

  it('says so, and tries again, when a folder cannot be read', async () => {
    const daemon = worktree();
    const real = daemon.fetch;
    let broken = true;
    daemon.worktree.set('x.txt', 'x');
    app = await mountApp({
      locale: 'en',
      session: createTestSession((url, init) =>
        broken && new URL(url).pathname.endsWith('/files')
          ? Promise.resolve(
              new Response('{"error":{"code":"internal","message":"disk"}}', { status: 500 }),
            )
          : real(url, init),
      ),
    });
    const { container } = mounted();
    await settle(
      () => container.querySelectorAll('[data-sec="cen"] .item').length > 0,
      'scenarios',
    );
    click(query(container, '[data-sec="cen"] .item'));
    openFilesTab();
    await settle(
      () => container.querySelector('#f-tree .files-empty .btn') !== null,
      'the failure',
    );
    expect(query(container, '#f-tree .files-empty').textContent).toContain(
      'Could not read the folder',
    );
    broken = false;
    click(query(container, '#f-tree .files-empty .btn'));
    await settle(() => treeNames().includes('x.txt'), 'the retry');
  });

  it('opens a file in the viewer, with its type, its size and the state of the Actor', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    const { container } = mounted();
    await settle(() => container.querySelector('#f-view .viewer-b .fv-view') !== null, 'the body');
    expect(query(container, '#f-view .viewer-h').textContent).toContain('text/markdown');
    expect(query(container, '#f-view .viewer-h').textContent).toContain('idle');
    // The settings come from the configuration of the daemon.
    expect(daemon.requests.some((r) => r.path === '/v1/config')).toBe(true);
  });

  it('says the Actor is active in the header', async () => {
    const daemon = worktree();
    daemon.actorActive = true;
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    expect(query(mounted().container, '#f-view .viewer-h').textContent).toContain('active');
  });

  it('saves the edit with the version of the read', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const area = query(mounted().container, '#f-ed') as HTMLTextAreaElement;
    expect(area.value).toBe('# Loja\n');
    expect(area.disabled).toBe(false);
    type(area, '# Loja nova\n');
    click(button('Save'));
    await settle(() => daemon.saved.length === 1, 'the save');
    expect(daemon.saved[0]).toMatchObject({
      path: 'README.md',
      content: '# Loja nova\n',
      expectedVersion: 'v1',
    });
    expect(daemon.saved[0]?.overwrite).toBeUndefined();
    await settle(
      () => mounted().container.querySelector('#f-view .note.ok')?.textContent === 'Saved.',
      'the notice',
    );
    expect(mounted().container.querySelector('#f-ed')).toBeNull();
  });

  it('locks the area while an Actor works with edit idle_only, with the badge of the key', async () => {
    const daemon = worktree();
    daemon.actorActive = true;
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const { container } = mounted();
    expect((query(container, '#f-ed') as HTMLTextAreaElement).disabled).toBe(true);
    expect(query(container, '#f-view .note.warn').textContent).toContain(
      'Actor active — editing blocked',
    );
    expect(query(container, '#f-view .note.warn').textContent).toContain(
      'app.files.edit: idle_only',
    );
    expect(button('Save').hasAttribute('disabled')).toBe(true);
  });

  it('allows editing while the Actor works when the mode is always', async () => {
    const daemon = worktree();
    daemon.actorActive = true;
    daemon.editMode = 'always';
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const { container } = mounted();
    expect((query(container, '#f-ed') as HTMLTextAreaElement).disabled).toBe(false);
    expect(query(container, '#f-view .note.ok').textContent).toContain('editing allowed');
  });

  it('turns the area off when the daemon turned editing off', async () => {
    const daemon = worktree();
    daemon.editMode = 'off';
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const { container } = mounted();
    expect((query(container, '#f-ed') as HTMLTextAreaElement).disabled).toBe(true);
    expect(query(container, '#f-view .note.warn').textContent).toContain('Editing is turned off');
  });

  it('locks the area when an Actor starts between the read and the save', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const { container } = mounted();
    type(query(container, '#f-ed') as HTMLTextAreaElement, 'mine');
    daemon.actorActive = true;
    click(button('Save'));
    await settle(
      () => container.querySelector<HTMLTextAreaElement>('#f-ed')?.disabled === true,
      'the lock',
    );
    expect(query(container, '#f-view .note[role="alert"]').textContent).toContain(
      'An Actor is working on this demand',
    );
    expect(daemon.saved).toEqual([]);
  });

  it('offers to reload or to overwrite when the file changed on disk', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const { container } = mounted();
    type(query(container, '#f-ed') as HTMLTextAreaElement, 'mine');
    daemon.touch('README.md', 'theirs');
    click(button('Save'));
    await settle(
      () => container.querySelector('#f-view .note[role="alert"]') !== null,
      'the notice',
    );
    expect(query(container, '#f-view .note[role="alert"]').textContent).toContain(
      'The file changed on disk',
    );
    expect(daemon.saved).toEqual([]);

    // Reload: the draft becomes the new text and the notice goes away.
    click(button('Reload'));
    await settle(
      () => (query(container, '#f-ed') as HTMLTextAreaElement).value === 'theirs',
      'the new text',
    );
    expect(container.querySelector('#f-view .note[role="alert"]')).toBeNull();

    // Changed again: overwrite takes the person's text.
    type(query(container, '#f-ed') as HTMLTextAreaElement, 'mine again');
    daemon.touch('README.md', 'theirs again');
    click(button('Save'));
    await settle(
      () =>
        [...container.querySelectorAll('#f-view button')].some(
          (node) => node.textContent === 'Overwrite',
        ),
      'the second notice',
    );
    click(button('Overwrite'));
    await settle(() => daemon.saved.length === 1, 'the overwrite');
    expect(daemon.saved[0]).toMatchObject({ content: 'mine again', overwrite: true });
    expect(daemon.worktree.get('README.md')).toBe('mine again');
  });

  it('sends the selection of the editor to the chat with Ctrl+Shift+L', async () => {
    const daemon = worktree();
    daemon.editMode = 'always';
    await mountApi(daemon);
    await openApiFile('README.md', 'README.md');
    click(button('Edit'));
    const { container } = mounted();
    const area = query(container, '#f-ed') as HTMLTextAreaElement;
    const press = (): void => {
      act(() => {
        area.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'L',
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    };

    // Nothing selected.
    area.focus();
    area.setSelectionRange(0, 0);
    press();
    expect(query(container, '#f-view .note.warn').textContent).toBe(
      'Select some text first, then press Ctrl+Shift+L.',
    );

    // A selection: the live chat of the app takes it into the tray.
    area.setSelectionRange(2, 6);
    press();
    expect(query(container, '#f-view [role="status"]').textContent).toBe(
      'Selection sent to the chat.',
    );
    await settle(() => container.querySelectorAll('#tray .tchip').length === 1, 'the chip');
    expect(query(container, '#tray .tchip .tid').textContent).toBe('I1');
    expect(query(container, '#tray .tchip .tn').textContent).toContain('README.md');

    // The last sink wins: a test sink sees what the pane sends.
    const received: FileIndication[] = [];
    const stop = registerIndicationSink((indication) => received.push(indication));
    press();
    stop();
    expect(received).toEqual([{ scenarioId: 'S1', path: 'README.md', text: 'Loja' }]);

    // With no sink at all, the pane says the chat does not take it.
    press();
    expect(query(container, '#f-view .note.warn').textContent).toBe(
      'The chat does not take file selections yet.',
    );
  });

  it('reloads the tree from the root', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await settle(() => treeNames().length === 2, 'the root');
    daemon.worktree.set('NEW.md', 'n');
    const button2 = [...mounted().container.querySelectorAll<HTMLElement>('#f-tree > .btn')].at(-1);
    if (button2 === undefined) throw new Error('No reload button');
    click(button2);
    await settle(() => treeNames().includes('NEW.md'), 'the new file');
  });
});

describe('show_file on the web', () => {
  const shown = (
    id: number,
    path: string,
    extra: Record<string, unknown> = {},
  ): ApiEventEnvelope => ({
    id,
    timestamp: 1_700_000_000_000 + id,
    type: 'files.shown',
    schemaVersion: 1,
    payload: {
      scenarioId: 'S1',
      playId: 'P1',
      demandId: 'D1',
      role: 'developer',
      path,
      mode: 'auto',
      outcome: 'shown',
      ...extra,
    },
    scenarioId: 'S1',
    daemonId: '3f0c9b52-6d5e-4b8e-9d57-0a1b2c3d4e5f',
  });

  const tabOn = (): string | null =>
    mounted().container.querySelector('.wtab.on')?.getAttribute('data-tab') ?? null;

  it('opens the Files tab on the file, even with the tab closed and no scenario picked', async () => {
    const daemon = worktree();
    await mountApi(daemon, false);
    // The tab was opened by `mountApi`; close it, as the person may have.
    click(query(mounted().container, '.wtab[data-tab="files"] .x'));
    expect(mounted().container.querySelector('.wtab[data-tab="files"]')).toBeNull();
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );

    daemon.push(shown(6, 'src/a.ts'));
    await settle(() => tabOn() === 'files', 'the tab');
    await settle(() => viewerPath() === 'src/a.ts', 'the file');
    // The folders that hold it opened in the tree.
    expect(treeNames()).toContain('a.ts');
  });

  it('opens the file when the tab is already open, and a later one replaces it', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await settle(() => treeNames().length === 2, 'the root');
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );
    daemon.push(shown(6, 'README.md'));
    await settle(() => viewerPath() === 'README.md', 'the first file');
    daemon.push(shown(7, 'src/b.ts', { line: 1 }));
    await settle(() => viewerPath() === 'src/b.ts', 'the second file');
  });

  it('ignores a show_file that was denied or turned off', async () => {
    const daemon = worktree();
    await mountApi(daemon);
    await settle(() => treeNames().length === 2, 'the root');
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );
    daemon.push(shown(6, 'README.md', { outcome: 'denied', mode: 'ask' }));
    daemon.push(shown(7, 'README.md', { outcome: 'disabled', mode: 'off' }));
    // A later event that does count proves the first two were read and skipped.
    daemon.push(shown(8, 'src/a.ts'));
    await settle(() => viewerPath() === 'src/a.ts', 'the shown file');
  });
});
