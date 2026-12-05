// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { EditorView } from '@codemirror/view';
import { checkYaml } from '@otheater/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabRegistry } from '../../registry.js';
import { SAMPLE_WORKFLOW_YAMLS, SAMPLE_WORKFLOWS, sampleWorkflowStub } from '../../sample.js';
import {
  click,
  createTestSession,
  FakeDaemon,
  mountApp,
  query,
  settle,
  type MountedApp,
} from '../../test-support.js';
import { FakeWorkflows } from '../../workflows.test-support.js';
import { graphBoxHeight } from './GraphView.js';
import { WorkflowsPane } from './WorkflowsPane.js';

/*
 * What the graph asks xyflow to do with the viewport (P21e): `fitView` is the `fit` mode of
 * `web.workflows.graph_fit`, `setViewport` is the `mockup` mode (the `Home`). happy-dom has no
 * layout, so the tests count the calls instead of reading the viewport. Everything else is real.
 */
const viewport = vi.hoisted(() => ({ fit: 0, home: 0 }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('@xyflow/react')>();
  const wrapped = new WeakMap<object, ReturnType<typeof real.useReactFlow>>();
  return {
    ...real,
    useReactFlow: () => {
      const flow = real.useReactFlow();
      let counted = wrapped.get(flow);
      if (counted === undefined) {
        counted = {
          ...flow,
          fitView: (options) => {
            viewport.fit += 1;
            return flow.fitView(options);
          },
          setViewport: (next, options) => {
            viewport.home += 1;
            return flow.setViewport(next, options);
          },
        };
        wrapped.set(flow, counted);
      }
      return counted;
    },
  };
});

/*
 * The tab Workflows (P15b of Phase 12), in the `api` data mode over the fake daemon and in the `sample`
 * mode over the example data of the mockup. The graph is driven through the palette and the form of
 * the node, and the YAML is read and written through the CodeMirror view: the tests do not depend on
 * how xyflow lays the graph out.
 */

let app: MountedApp | undefined;

beforeEach(() => {
  localStorage.clear();
  viewport.fit = 0;
  viewport.home = 0;
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

function Pane() {
  return <WorkflowsPane stepMs={0} />;
}

function workflowsRegistry(): TabRegistry {
  return new TabRegistry([{ id: 'workflows', labelKey: 'tabs.workflows', Pane }]);
}

/** The definition a seed of the fake library holds: two nodes and the way out. */
function definition(id: string, version: string): Record<string, unknown> {
  return {
    id,
    version,
    engine: '>=1 <2',
    nodes: { first: { step: 'fetch_issue' }, second: { step: 'fetch_issue' } },
    edges: ['first -> second', 'second -> done'],
  };
}

function library(): FakeWorkflows {
  return new FakeWorkflows([
    { id: 'notes', version: '1.0.0', definition: definition('notes', '1.0.0') },
    { id: 'notes', version: '1.1.0', active: true, definition: definition('notes', '1.1.0') },
    { id: 'other', version: '2.0.0', active: true, definition: definition('other', '2.0.0') },
  ]);
}

interface Mounted {
  readonly app: MountedApp;
  readonly container: HTMLElement;
  readonly daemon: FakeDaemon;
  readonly fake: FakeWorkflows;
}

/** The app over the fake daemon with the tab open and the first workflow in the editor. */
async function mountApi(
  fake: FakeWorkflows = library(),
  locale: 'en' | 'pt-BR' = 'en',
): Promise<Mounted> {
  const daemon = new FakeDaemon();
  fake.attach(daemon);
  const session = createTestSession(daemon.fetch);
  app = await mountApp({ session, registry: workflowsRegistry(), locale });
  openTab(app);
  await settle(() => app?.container.querySelector('.cm-editor') != null, 'the editor');
  return { app, container: app.container, daemon, fake };
}

function openTab(mounted: MountedApp): void {
  click(query(mounted.container, '#menu-add .ib'));
  click(query(mounted.container, '#menu-pop [data-open="workflows"]'));
}

function viewOf(container: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(query(container, '.cm-editor'));
  if (view === null) throw new Error('No CodeMirror view in the tab');
  return view;
}

function yamlOf(container: HTMLElement): string {
  return viewOf(container).state.doc.toString();
}

function setYaml(container: HTMLElement, text: string): void {
  const view = viewOf(container);
  act(() => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  });
}

function textOf(container: HTMLElement, testId: string): string {
  return container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '';
}

function press(container: HTMLElement, action: string): void {
  click(query(container, `[data-act="${action}"]`));
}

function seg(container: HTMLElement, name: string, value: string): HTMLElement {
  return query(container, `button[data-seg="${name}"][data-v="${value}"]`);
}

/** The id and the version of the text in the editor. */
function openedOf(container: HTMLElement): { id: string; version: string } {
  const text = yamlOf(container);
  return {
    id: /^id: (.+)$/m.exec(text)?.[1] ?? '',
    version: /^version: (.+)$/m.exec(text)?.[1] ?? '',
  };
}

/** The text in the editor with another version. */
function withVersion(container: HTMLElement, version: string): string {
  return yamlOf(container).replace(/^version: .*$/m, `version: ${version}`);
}

function saves(fake: FakeWorkflows): { yaml: string }[] {
  return fake.commands
    .filter((command) => command.kind === 'save')
    .map((c) => c.body as { yaml: string });
}

function rowsOf(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('tbody tr')];
}

async function until(container: HTMLElement, testId: string, pattern: RegExp): Promise<void> {
  await settle(
    () => pattern.test(textOf(container, testId)),
    `${testId} to match ${String(pattern)}`,
  );
}

describe('the library, in the api mode', () => {
  it('lists the workflows with the active version and opens the first row in the editor', async () => {
    const { container, fake } = await mountApi();
    fake.openRuns.push('notes', 'notes');
    const rows = rowsOf(container);
    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((row) => [row.querySelector('b')?.textContent ?? '', row]));
    const notes = byId.get('notes');
    const other = byId.get('other');
    expect(notes?.textContent).toContain('1.1.0');
    expect(notes?.querySelectorAll('td')[2]?.textContent).toBe('2');
    expect(other?.textContent).toContain('2.0.0');
    const first = rows[0];
    expect(first?.textContent).toContain('in the editor');
    expect(yamlOf(container)).toContain(`id: ${first?.querySelector('b')?.textContent ?? '?'}`);
    expect(container.textContent).toContain('Editor · ');
  });

  it('counts the open runs of the workflow engine in the column of live runs', async () => {
    const fake = library();
    fake.openRuns.push('notes', 'notes', 'other');
    const { container } = await mountApi(fake);
    const live = (id: string): string | undefined =>
      rowsOf(container)
        .find((row) => row.querySelector('b')?.textContent === id)
        ?.querySelectorAll('td')[4]?.textContent;
    expect(live('notes')).toBe('2');
    expect(live('other')).toBe('1');
  });

  it('opens another workflow with the Edit button', async () => {
    const { container } = await mountApi();
    const other = openedOf(container).id === 'notes' ? 'other' : 'notes';
    click(query(container, `button[data-act="w-edit"][data-arg="${other}"]`));
    await settle(() => openedOf(container).id === other, 'the other workflow in the editor');
  });
});

describe('the graph edits the YAML, and the YAML redraws the graph', () => {
  it('adds a node from the palette and rewrites the text', async () => {
    const { container } = await mountApi();
    expect(textOf(container, 'wf-summary')).toMatch(/2 nodes and 2 edges read/);
    click(query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]'));
    expect(textOf(container, 'wf-summary')).toMatch(/3 nodes and \d+ edges read/);
    expect(yamlOf(container).match(/step: fetch_issue/g)).toHaveLength(3);
    expect(container.querySelectorAll('.wnode:not(.n-end)').length).toBe(3);
  });

  it('draws the graph again when the YAML is edited', async () => {
    const { container } = await mountApi();
    const text = yamlOf(container)
      .replace('second -> done', 'second -> third\n  - third -> done')
      .replace(/(nodes:\n)/, '$1  third:\n    step: fetch_issue\n');
    setYaml(container, text);
    expect(textOf(container, 'wf-summary')).toMatch(/3 nodes and 3 edges read/);
    expect(container.querySelectorAll('.wnode:not(.n-end)').length).toBe(3);
  });

  it('shows what the validator says and points at the node', async () => {
    const { container } = await mountApi();
    setYaml(
      container,
      yamlOf(container).replace(
        'second:\n    step: fetch_issue',
        'second:\n    step: no_such_step',
      ),
    );
    expect(query(container, '[data-testid="wf-summary"]').classList.contains('err')).toBe(true);
    expect(container.querySelectorAll('[data-goto]').length).toBeGreaterThan(0);
  });

  it('keeps the last graph and says so when the YAML cannot be read', async () => {
    const { container } = await mountApi();
    setYaml(container, 'nodes: [');
    expect(textOf(container, 'wf-summary')).toMatch(/unreadable YAML/);
    expect(query(container, '[data-testid="wf-summary"]').classList.contains('err')).toBe(true);
  });

  it('refuses the save and the simulation while the text has errors, and sends nothing', async () => {
    const { container, fake } = await mountApi();
    setYaml(
      container,
      yamlOf(container).replace(
        'second:\n    step: fetch_issue',
        'second:\n    step: no_such_step',
      ),
    );
    press(container, 'w-save');
    expect(textOf(container, 'wf-result')).toMatch(/Not saved: \d+ errors? in the text/);
    press(container, 'w-sim');
    await settle(
      () => textOf(container, 'wf-sim').includes('fix the validator errors'),
      'the note',
    );
    expect(saves(fake)).toHaveLength(0);
    expect(fake.commands.filter((command) => command.kind === 'simulate')).toHaveLength(0);
  });

  it('adds what the daemon says when Validate is pressed', async () => {
    const fake = library();
    fake.validateErrors = [
      { path: 'nodes.first', code: 'daemon_says_no', message: 'the daemon says no' },
    ];
    const { container } = await mountApi(fake);
    press(container, 'w-val');
    await settle(
      () => container.textContent.includes('the daemon says no'),
      'the issue of the daemon',
    );
    expect(fake.commands.some((command) => command.kind === 'validate')).toBe(true);
  });

  it('starts a new workflow from the template', async () => {
    const { container } = await mountApi();
    const before = yamlOf(container);
    press(container, 'w-new');
    expect(yamlOf(container)).not.toBe(before);
    expect(container.textContent).toContain('Editor · new workflow');
    expect(textOf(container, 'wf-summary')).toMatch(/nodes and \d+ edges read/);
  });
});

describe('the simulation', () => {
  it('walks the main path with the fake agent and paints each node', async () => {
    const { container, fake } = await mountApi();
    press(container, 'w-sim');
    await until(container, 'wf-sim', /The walk ended done/);
    expect(container.querySelectorAll('[data-testid="wf-sim"] .wsi[data-state="ok"]').length).toBe(
      2,
    );
    const sent = fake.commands.find((command) => command.kind === 'simulate')?.body as {
      mode: string;
      fail?: string[];
    };
    expect(sent.mode).toBe('fake_agent');
    expect(sent.fail).toBeUndefined();
  });

  it('fails a node in the middle when asked', async () => {
    const { container, fake } = await mountApi();
    click(seg(container, 'simres', 'fail'));
    press(container, 'w-sim');
    await until(container, 'wf-sim', /The walk ended failed/);
    expect(
      container.querySelectorAll('[data-testid="wf-sim"] .wsi[data-state="fail"]').length,
    ).toBe(1);
    const sent = fake.commands.find((command) => command.kind === 'simulate')?.body as {
      fail?: string[];
    };
    expect(sent.fail).toHaveLength(1);
  });
});

describe('save and activate', () => {
  it('saves a new version without activating it', async () => {
    const { container, fake } = await mountApi();
    const { id } = openedOf(container);
    setYaml(container, withVersion(container, '5.0.0'));
    press(container, 'w-save');
    await until(container, 'wf-result', /Saved .+ 5\.0\.0\./);
    expect(textOf(container, 'wf-result')).toContain(id);
    expect(saves(fake)).toHaveLength(1);
    expect(saves(fake)[0]?.yaml).toContain('version: 5.0.0');
    expect(fake.commands.some((command) => command.kind === 'activate')).toBe(false);
    // The library is read again: the new version counts.
    await settle(
      () =>
        rowsOf(container)
          .find((row) => row.querySelector('b')?.textContent === id)
          ?.querySelectorAll('td')[2]?.textContent === (id === 'notes' ? '3' : '2'),
      'the library with the new version',
    );
  });

  it('saves and activates, and says what happens to the runs in progress', async () => {
    const { container, fake } = await mountApi();
    const { id } = openedOf(container);
    setYaml(container, withVersion(container, '6.0.0'));
    press(container, 'w-act');
    await until(container, 'wf-result', /6\.0\.0 is now the active version/);
    expect(textOf(container, 'wf-result')).toContain('workflows.running_on_change: pin');
    expect(fake.commands.some((command) => command.kind === 'activate')).toBe(true);
    await settle(
      () =>
        rowsOf(container)
          .find((row) => row.querySelector('b')?.textContent === id)
          ?.querySelectorAll('td')[1]?.textContent === '6.0.0',
      'the new active version in the library',
    );
  });

  it('says so when the version exists with other content', async () => {
    const { container, fake } = await mountApi();
    press(container, 'w-save');
    await until(container, 'wf-result', /already saved with other content/);
    expect(saves(fake)).toHaveLength(1);
  });

  it('lists what the daemon refused, under the text', async () => {
    const fake = library();
    fake.refuseSave = [
      { path: 'nodes.first', code: 'daemon_refuses', message: 'refused by the daemon' },
    ];
    const { container } = await mountApi(fake);
    setYaml(container, withVersion(container, '7.0.0'));
    press(container, 'w-save');
    await until(container, 'wf-result', /did not accept the text: 1 problem/);
    expect(container.textContent).toContain('refused by the daemon');
  });

  it('warns about the comments the graph does not keep, and undoes the conversion', async () => {
    const { container, fake } = await mountApi();
    const original = yamlOf(container).replace(
      'first:\n    step: fetch_issue',
      'first:\n    step: no_such_step # the first step',
    );
    setYaml(container, original);
    // The issue points at the node; picking it shows the form, and deleting the node drops its comment.
    click(query(container, '[data-goto="n:first"]'));
    click(query(container, '[data-act="w-del"]'));
    expect(textOf(container, 'wf-lost')).toContain('the first step');
    expect(textOf(container, 'wf-summary')).toMatch(/1 nodes? and \d+ edges? read/);

    // The warning goes along with the save, and does not stop it.
    setYaml(container, withVersion(container, '5.0.0'));
    press(container, 'w-save');
    await until(container, 'wf-result', /Saved .+ 5\.0\.0\./);
    expect(textOf(container, 'wf-result')).toContain('without 1 comment the graph does not keep');
    expect(saves(fake)).toHaveLength(1);
  });

  it('puts the text back with Undo the conversion', async () => {
    const { container } = await mountApi();
    const original = yamlOf(container).replace(
      'first:\n    step: fetch_issue',
      'first:\n    step: no_such_step # the first step',
    );
    setYaml(container, original);
    click(query(container, '[data-goto="n:first"]'));
    click(query(container, '[data-act="w-del"]'));
    expect(yamlOf(container)).not.toBe(original);
    press(container, 'w-undo');
    expect(yamlOf(container)).toBe(original);
    expect(container.querySelector('[data-testid="wf-lost"]')).toBeNull();
  });
});

describe('the library changes somewhere else', () => {
  it('reads the library again and says so when it is the workflow under edit', async () => {
    const { container, daemon, fake } = await mountApi();
    const { id } = openedOf(container);
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );
    fake.seed({ id, version: '9.9.9', definition: definition(id, '9.9.9') });
    daemon.push(fake.changedEvent(1, id, '9.9.9', 'installed'));
    await settle(
      () => container.querySelector('[data-testid="wf-elsewhere"]') !== null,
      'the note',
    );
    expect(textOf(container, 'wf-elsewhere')).toContain('9.9.9');
    await settle(
      () =>
        rowsOf(container)
          .find((row) => row.querySelector('b')?.textContent === id)
          ?.querySelectorAll('td')[2]?.textContent === (id === 'notes' ? '3' : '2'),
      'the library with the new version',
    );
  });

  it('ignores what the tab itself saved', async () => {
    const { container, daemon, fake } = await mountApi();
    const { id } = openedOf(container);
    await settle(
      () => daemon.requests.some((request) => request.path === '/v1/events'),
      'the stream',
    );
    setYaml(container, withVersion(container, '5.0.0'));
    press(container, 'w-save');
    await until(container, 'wf-result', /Saved/);
    daemon.push(fake.changedEvent(1, id, '5.0.0', 'installed'));
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
    });
    expect(container.querySelector('[data-testid="wf-elsewhere"]')).toBeNull();
  });
});

describe('the editor mode (web.workflows.editor)', () => {
  it('opens in the mode of the configuration', async () => {
    const fake = library();
    fake.config = { web: { workflows: { editor: 'graph' } } };
    const { container } = await mountApi(fake);
    expect(seg(container, 'editor', 'graph').getAttribute('aria-pressed')).toBe('true');
    expect(textOf(container, 'wf-hint')).toContain('only the graph edits');
    expect(viewOf(container).state.readOnly).toBe(true);
  });

  it('writes the key when a mode is picked, and the sides follow it', async () => {
    const { container, fake } = await mountApi();
    expect(seg(container, 'editor', 'sync').getAttribute('aria-pressed')).toBe('true');
    expect(viewOf(container).state.readOnly).toBe(false);
    expect(
      query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]').hasAttribute('disabled'),
    ).toBe(false);

    click(seg(container, 'editor', 'yaml'));
    expect(textOf(container, 'wf-hint')).toContain('only the YAML edits');
    expect(
      query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]').hasAttribute('disabled'),
    ).toBe(true);
    expect(viewOf(container).state.readOnly).toBe(false);

    click(seg(container, 'editor', 'graph'));
    expect(viewOf(container).state.readOnly).toBe(true);
    expect(
      query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]').hasAttribute('disabled'),
    ).toBe(false);

    const writes = fake.commands.filter((command) => command.kind === 'config').map((c) => c.body);
    expect(writes).toEqual([
      { set: [{ path: ['web', 'workflows', 'editor'], value: 'yaml' }] },
      { set: [{ path: ['web', 'workflows', 'editor'], value: 'graph' }] },
    ]);
  });

  it('writes workflows.running_on_change when the behaviour is picked', async () => {
    const { container, fake } = await mountApi();
    expect(textOf(container, 'wf-running')).toContain('stay in the version they were born in');
    click(seg(container, 'running', 'migrate_at_safe_point'));
    expect(textOf(container, 'wf-running')).toContain('next safe point');
    const writes = fake.commands.filter((command) => command.kind === 'config').map((c) => c.body);
    expect(writes).toEqual([
      { set: [{ path: ['workflows', 'running_on_change'], value: 'migrate_at_safe_point' }] },
    ]);
  });
});

describe('the graph in its box (web.workflows.graph_fit and graph_max_height, P21e)', () => {
  /** A graph taller than the smallest box: one node fans out to five. */
  const FAN = [
    'id: notes',
    'version: 1.1.0',
    "engine: '>=1 <2'",
    'nodes:',
    '  first: { step: fetch_issue }',
    '  a: { step: fetch_issue }',
    '  b: { step: fetch_issue }',
    '  c: { step: fetch_issue }',
    '  d: { step: fetch_issue }',
    '  e: { step: fetch_issue }',
    'edges:',
    '  - first -> a',
    '  - first -> b',
    '  - first -> c',
    '  - first -> d',
    '  - first -> e',
    '  - a -> done',
    '  - b -> done',
    '  - c -> done',
    '  - d -> done',
    '  - e -> done',
    '',
  ].join('\n');

  function boxHeight(container: HTMLElement): string {
    return query(container, '.gbox').style.height;
  }

  it('mockup (the default) puts the graph at zoom 1 in the corner and never fits it', async () => {
    const { container } = await mountApi();
    expect(viewport.home).toBeGreaterThan(0);
    expect(viewport.fit).toBe(0);
    const before = viewport.home;
    click(query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]'));
    await settle(() => viewport.home > before, 'the graph back at home after the layout changed');
    expect(viewport.fit).toBe(0);
  });

  it('fit calls the fit of xyflow, again when the layout changes, and never goes home', async () => {
    const fake = library();
    fake.config = { web: { workflows: { graph_fit: 'fit' } } };
    const { container } = await mountApi(fake);
    expect(viewport.fit).toBeGreaterThan(0);
    expect(viewport.home).toBe(0);
    const before = viewport.fit;
    click(query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]'));
    await settle(() => viewport.fit > before, 'the graph fitted again after the layout changed');
    expect(viewport.home).toBe(0);
  });

  it('the sample mode keeps the mockup: zoom 1 from the corner, 430 px at most', async () => {
    app = await mountApp({ registry: workflowsRegistry(), locale: 'en' });
    openTab(app);
    await settle(() => app?.container.querySelector('.cm-editor') != null, 'the editor');
    expect(viewport.home).toBeGreaterThan(0);
    expect(viewport.fit).toBe(0);
    expect(Number.parseInt(boxHeight(app.container), 10)).toBeLessThanOrEqual(430);
  });

  it('graph_max_height limits the box, 430 px by default', async () => {
    const small = library();
    small.config = { web: { workflows: { graph_max_height: 120 } } };
    const first = await mountApi(small);
    setYaml(first.container, FAN);
    await settle(() => boxHeight(first.container) === '120px', 'the box at 120 px');
    first.app.unmount();
    app = undefined;

    const { container } = await mountApi();
    setYaml(container, FAN);
    await settle(() => container.querySelectorAll('.wnode:not(.n-end)').length === 6, 'the fan');
    const height = Number.parseInt(boxHeight(container), 10);
    expect(height).toBeGreaterThan(120);
    expect(height).toBeLessThanOrEqual(430);
  });

  it('is as tall as the graph and its border, up to the limit', () => {
    expect(graphBoxHeight(100, 430)).toBe(102);
    expect(graphBoxHeight(900, 430)).toBe(430);
    expect(graphBoxHeight(900, 1000)).toBe(902);
    expect(graphBoxHeight(100, 120)).toBe(102);
    expect(graphBoxHeight(500, 120)).toBe(120);
  });
});

describe('the sample mode (the example data of the mockup)', () => {
  async function mountSample(): Promise<HTMLElement> {
    app = await mountApp({ registry: workflowsRegistry(), locale: 'en' });
    openTab(app);
    await settle(() => app?.container.querySelector('.cm-editor') != null, 'the editor');
    return app.container;
  }

  it('lists the library of the mockup and opens pr-review', async () => {
    const container = await mountSample();
    expect(rowsOf(container)).toHaveLength(SAMPLE_WORKFLOWS.length);
    const row = rowsOf(container).find(
      (item) => item.querySelector('b')?.textContent === 'peca-padrao',
    );
    expect(row?.textContent).toContain('1.2.0');
    expect(row?.querySelectorAll('td')[4]?.textContent).toBe('1');
    expect(yamlOf(container)).toContain('id: pr-review');
    expect(textOf(container, 'wf-summary')).toMatch(/nodes and \d+ edges read/);
    expect(query(container, '[data-testid="wf-summary"]').classList.contains('ok')).toBe(true);
  });

  it('opens another workflow of the library', async () => {
    const container = await mountSample();
    click(query(container, 'button[data-act="w-edit"][data-arg="ci-fix"]'));
    await settle(() => yamlOf(container).includes('id: ci-fix'), 'ci-fix in the editor');
    click(query(container, 'button[data-act="w-edit"][data-arg="peca-padrao"]'));
    await settle(
      () => yamlOf(container).includes('id: peca-padrao'),
      'a row with no text of its own',
    );
  });

  it('edits the graph and simulates, with no daemon', async () => {
    const container = await mountSample();
    click(query(container, 'button.chip.wp-t[data-tipo="fetch_issue"]'));
    expect(yamlOf(container)).toContain('step: fetch_issue');
    // A node nothing reaches is a validator error, and the walk waits for a valid text: link it.
    setYaml(
      container,
      yamlOf(container).replace(
        '  - read -> done\n',
        '  - read -> fetch_issue when output.state == "closed"\n  - fetch_issue -> done\n  - read -> done\n',
      ),
    );
    await settle(
      () => query(container, '[data-testid="wf-summary"]').classList.contains('ok'),
      'the linked text to be valid',
    );
    press(container, 'w-sim');
    await until(container, 'wf-sim', /The walk ended/);
  });

  it('does not save anything and says so', async () => {
    const container = await mountSample();
    press(container, 'w-save');
    await until(container, 'wf-result', /Example data: nothing was sent to a daemon/);
    press(container, 'w-act');
    await until(container, 'wf-result', /Example data/);
  });
});

describe('the example texts', () => {
  it('are valid workflows that carry the id and the version of their row', () => {
    for (const row of SAMPLE_WORKFLOWS) {
      const text = SAMPLE_WORKFLOW_YAMLS[row.id] ?? sampleWorkflowStub(row.id, row.active);
      const check = checkYaml(text);
      expect(
        check.errors,
        `${row.id}: ${check.issues.map((issue) => issue.message).join('; ')}`,
      ).toBe(0);
      expect(check.workflow?.id).toBe(row.id);
      expect(check.workflow?.version).toBe(row.active);
    }
  });
});
