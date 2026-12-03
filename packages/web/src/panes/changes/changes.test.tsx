// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import {
  createIndicationRegistry,
  parseDiffFiles,
  type IndicationRegistry,
} from '@otheater/client';
import type { ApiIntegrationDiff } from '@otheater/protocol';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndicationsContext } from '../../components/chat/chat-context.js';
import { createWebI18n } from '../../i18n.js';
import { SAMPLE_CHANGE_FILES } from '../../sample.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  fakeDemand,
  fakePlay,
  fakeScenario,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../../test-support.js';
import { DiffViewer } from './DiffViewer.js';

/*
 * The Changes tab (P11 of docs/32): the `sample` screen of the mockup, the `api` screen over the
 * routes of the fake daemon (the integration and a demand), and the viewer itself with a registry of
 * its own, to see the comment reach the tray of the chat.
 */

let app: MountedApp | undefined;
let root: Root | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  if (root !== undefined) {
    const mounted = root;
    act(() => {
      mounted.unmount();
    });
  }
  root = undefined;
  host?.remove();
  host = undefined;
});

function pane(container: HTMLElement): HTMLElement {
  return query(container, '.pane[data-pane="changes"]');
}

function openChanges(mounted: MountedApp): HTMLElement {
  click(query(mounted.container, '#menu-add .ib'));
  click(query(mounted.container, '#menu-pop [data-open="changes"]'));
  return pane(mounted.container);
}

function button(parent: ParentNode, label: string): HTMLElement {
  const found = [...parent.querySelectorAll<HTMLElement>('button')].find(
    (item) => item.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`No button "${label}"`);
  return found;
}

function write(area: HTMLElement, value: string): void {
  act(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    descriptor?.set?.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const DIFF_TEXT = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@',
  ' keep',
  '-old',
  '+new',
  ' tail',
  '@@ -20,2 +20,3 @@',
  ' far',
  '+extra',
  ' end',
  'diff --git a/src/b.ts b/src/b.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/b.ts',
  '@@ -0,0 +1,2 @@',
  '+one',
  '+two',
].join('\n');

function integration(extra: Partial<ApiIntegrationDiff> = {}): ApiIntegrationDiff {
  return {
    playId: 'P1',
    available: true,
    unavailable: null,
    diff: DIFF_TEXT,
    truncated: false,
    ...extra,
  };
}

function populated(): FakeDaemon {
  const daemon = new FakeDaemon();
  daemon.head = 5;
  daemon.scenarios = [fakeScenario('S1', { name: 'Loja' })];
  const play = fakePlay('P1', 'S1', { state: 'EXECUTING', need: 'Add checkout' });
  daemon.plays = [play];
  daemon.details.set('P1', {
    play,
    stages: [],
    demands: [fakeDemand('P1', 'D1', 'approved')],
  });
  return daemon;
}

async function mountSelected(daemon: FakeDaemon): Promise<HTMLElement> {
  app = await mountApp({ locale: 'en', session: createTestSession(daemon.fetch) });
  const { container } = app;
  await settle(
    () => container.querySelectorAll('[data-sec="cen"] .item').length > 0,
    'the scenarios',
  );
  const row = [...container.querySelectorAll<HTMLElement>('[data-sec="cen"] .item')].find(
    (item) => item.querySelector('.nm > div')?.textContent === 'Loja',
  );
  if (row === undefined) throw new Error('No scenario row');
  click(row);
  return openChanges(app);
}

/** The viewer alone, over a registry the test holds. */
async function mountViewer(
  diff: string,
  view: 'unified' | 'side_by_side' = 'unified',
): Promise<{ readonly registry: IndicationRegistry; readonly container: HTMLElement }> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const i18n = await createWebI18n('en');
  const registry = createIndicationRegistry();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const files = parseDiffFiles(diff);
  const mounted = root;
  act(() => {
    mounted.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <IndicationsContext.Provider value={registry}>
            <DiffViewer files={files} defaultView={view} />
          </IndicationsContext.Provider>
        </I18nextProvider>
      </StrictMode>,
    );
  });
  return { registry, container: host };
}

describe('the Changes tab in the sample data mode', () => {
  it('keeps the mockup look: three files at the left and the first one open at the right', async () => {
    app = await mountApp({ locale: 'en' });
    const changes = openChanges(app);
    expect(changes.querySelectorAll('.traj .att button')).toHaveLength(SAMPLE_CHANGE_FILES.length);
    expect(changes.querySelector('.rowbar b')?.textContent).toBe('3 files changed');
    expect(changes.querySelectorAll('.diff:not(.sbs) .dl').length).toBe(
      SAMPLE_CHANGE_FILES[0]?.lines.length,
    );
    expect(query(changes, '.diff .dh').textContent).toContain('(summary)');
    click(button(changes, 'Side by side'));
    expect(changes.querySelector('.diff.sbs')).not.toBeNull();
  });
});

describe('the Changes tab in the api data mode', () => {
  it('asks to pick a scenario', async () => {
    app = await mountApp({
      locale: 'en',
      session: createTestSession(populated().fetch),
    });
    const changes = openChanges(app);
    await settle(() => changes.textContent.includes('Pick a scenario'), 'the note');
  });

  it('shows the diff of the integration and the one of a demand', async () => {
    const daemon = populated();
    daemon.answers.set('/v1/plays/P1/integration/diff', integration());
    daemon.answers.set('/v1/plays/P1/demands/D1/diff', {
      playId: 'P1',
      demandId: 'D1',
      attemptId: 'P1/a/1',
      available: true,
      unavailable: null,
      diff: ['--- /dev/null', '+++ b/only-demand.txt', '@@ -0,0 +1 @@', '+from the demand'].join(
        '\n',
      ),
      truncated: false,
    });
    const changes = await mountSelected(daemon);
    await settle(() => changes.querySelectorAll('.traj .att button').length === 2, 'the files');
    expect(changes.textContent).toContain('src/a.ts');
    expect(changes.textContent).toContain('2 files changed');
    // Not the examples of the mockup.
    expect(changes.textContent).not.toContain('oauth');

    const source = query(changes, 'select[aria-label="Diff source"]') as HTMLSelectElement;
    act(() => {
      source.value = 'D1';
      source.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(() => changes.textContent.includes('only-demand.txt'), 'the diff of the demand');
    expect(changes.querySelectorAll('.traj .att button')).toHaveLength(1);
  });

  it('says why a diff is not there', async () => {
    const daemon = populated();
    daemon.answers.set(
      '/v1/plays/P1/integration/diff',
      integration({ available: false, unavailable: 'no_vcs', diff: '' }),
    );
    const changes = await mountSelected(daemon);
    await settle(() => changes.textContent.includes('no version control'), 'the reason');
    expect(changes.querySelector('.diff')).toBeNull();
  });

  it('says when the diff has no change and when it was cut', async () => {
    const daemon = populated();
    daemon.answers.set('/v1/plays/P1/integration/diff', integration({ diff: '' }));
    const changes = await mountSelected(daemon);
    await settle(() => changes.textContent.includes('No changes in this diff'), 'the empty note');

    daemon.answers.set('/v1/plays/P1/integration/diff', integration({ truncated: true }));
    click(button(changes, 'Refresh'));
    await settle(() => changes.textContent.includes('cut by the size limit'), 'the cut note');
  });
});

describe('the diff viewer', () => {
  it('turns a comment on a line into a code_snippet in the tray', async () => {
    const { registry, container } = await mountViewer(DIFF_TEXT);
    // The first line of the hunk is context; the second is the removed one.
    const lines = container.querySelectorAll<HTMLElement>('.diff .dl');
    expect(lines).toHaveLength(4);
    click(query(lines[2] ?? container, 'button.cm'));
    const area = query(container, '.dcm textarea');
    expect(button(container, 'Send to chat').hasAttribute('disabled')).toBe(true);
    write(area, 'rename this');
    click(button(container, 'Send to chat'));

    const [added] = registry.list();
    expect(registry.list()).toHaveLength(1);
    expect(added).toMatchObject({ kind: 'code_snippet', tab: 'changes' });
    expect(added?.label).toContain('src/a.ts');
    expect(added?.content).toContain('+new');
    expect(added?.content).toContain('rename this');
    expect(container.querySelector('.dcm textarea')).toBeNull();
    expect(query(container, '.dcm').textContent).toContain('sent to the chat');
  });

  it('does not send an empty comment and drops one on cancel', async () => {
    const { registry, container } = await mountViewer(DIFF_TEXT);
    click(query(container.querySelectorAll<HTMLElement>('.diff .dl')[1] ?? container, 'button.cm'));
    write(query(container, '.dcm textarea'), '   ');
    click(button(container, 'Send to chat'));
    expect(registry.list()).toHaveLength(0);
    click(button(container, 'Cancel'));
    expect(container.querySelector('.dcm')).toBeNull();
  });

  it('steps through the hunks and the files', async () => {
    const { container } = await mountViewer(DIFF_TEXT);
    const header = (): string => query(container, '.diff .dh').textContent;
    expect(header()).toContain('hunk 1 of 2');
    click(button(container, 'Next hunk (n)'));
    expect(header()).toContain('hunk 2 of 2');
    expect(header()).toContain('@@ -20,2 +20,3 @@');
    click(button(container, 'Previous hunk (p)'));
    expect(header()).toContain('hunk 1 of 2');

    const files = container.querySelectorAll<HTMLElement>('.att button');
    click(files[1] ?? container);
    expect(header()).toContain('src/b.ts');
  });

  it('shows the two sides in the side by side view', async () => {
    const { container } = await mountViewer(DIFF_TEXT, 'side_by_side');
    expect(container.querySelector('.diff.sbs')).not.toBeNull();
    // The removed and the added line are paired in one row: context, pair, context.
    expect(container.querySelectorAll('.diff .dl')).toHaveLength(3);
    click(button(container, 'Unified'));
    expect(container.querySelector('.diff.sbs')).toBeNull();
    expect(container.querySelectorAll('.diff .dl')).toHaveLength(4);
  });
});
