// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError } from '@otheater/client';
import type {
  ActivateWorkflowResult,
  ApiEventEnvelope,
  ApiWorkflowVersion,
  ApiWorkflowVersionDetail,
} from '@otheater/protocol';
import { parseWorkflowYaml, validateWorkflowYaml } from '@otheater/workflows';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TEST_UI_SETTINGS,
  cleanupApps,
  renderApp,
  type RenderedApp,
} from '../../ink.test-support.js';
import { fakeOnline, seedStores, type FakeOnline } from '../../layout.test-support.js';
import type { UiSettings } from '../../settings.js';
import type { WorkflowsApi } from './api.js';
import { workflowIds } from './model.js';
import { createWorkflowsTab } from './workflows-tab.js';

/**
 * The tab Workflows over a fake API (P11 of Phase 11b): a library in memory that checks the text
 * with the same validator the daemon runs, so what the screen sends and what it shows can be
 * said without a daemon. The real daemon is `workflows-tab.integration.test.tsx`.
 */

afterEach(cleanupApps);

// A key is a render of the whole app and a wait for its effects; the editor tests press many.
vi.setConfig({ testTimeout: 40_000 });

const F7 = '\x1b[18~';
const CTRL_HOME = '\x1b[1;5H';
const CTRL_END = '\x1b[1;5F';
const CTRL_S = '\x13';
const CTRL_G = '\x07';
const CTRL_N = '\x0e';
const BACKSPACE = '\x7f';
const ESC = '\x1b';
const HASH = `sha256:${'a'.repeat(64)}`;

function requestError(code: string, status: number, message: string, details?: unknown) {
  return new ApiRequestError(
    { status, body: { code, message, ...(details === undefined ? {} : { details }) } } as never,
    { routeId: 'workflows' },
  );
}

function entry(
  workflowId: string,
  version: string,
  seq: number,
  state: 'active' | 'inactive',
): ApiWorkflowVersion {
  return {
    workflowId,
    version,
    seq,
    hash: HASH,
    source: 'user',
    packageId: null,
    state,
    createdAt: Date.UTC(2026, 10, 20, 12, 0, 0),
    updatedAt: Date.UTC(2026, 10, 20, 12, 0, 0),
    activatedAt: state === 'active' ? Date.UTC(2026, 10, 21, 9, 30, 0) : null,
  } as unknown as ApiWorkflowVersion;
}

const BASE = `id: triage
version: 1.0.0
engine: ">=1 <2"
nodes:
  read:
    step: fetch_issue
edges:
  - read -> done
`;

class FakeWorkflowsApi implements WorkflowsApi {
  versions: ApiWorkflowVersion[] = [];
  texts = new Map<string, string>();
  calls: string[] = [];
  saved: string[] = [];
  running: ActivateWorkflowResult['runningOnChange'] = 'pin';
  saveError: Error | undefined;
  approval: unknown = 'none';

  seed(text: string, state: 'active' | 'inactive'): void {
    const parsed = parseWorkflowYaml(text);
    if (!parsed.ok) throw new Error('bad seed');
    const definition = parsed.value as { id: string; version: string };
    this.versions.push(entry(definition.id, definition.version, this.versions.length + 1, state));
    this.texts.set(`${definition.id}@${definition.version}`, text);
  }

  list(): Promise<readonly ApiWorkflowVersion[]> {
    this.calls.push('list');
    return Promise.resolve([...this.versions]);
  }

  version(workflowId: string, version: string): Promise<ApiWorkflowVersionDetail> {
    this.calls.push(`version ${workflowId}@${version}`);
    const text = this.texts.get(`${workflowId}@${version}`);
    const found = this.versions.find((v) => v.workflowId === workflowId && v.version === version);
    const parsed = text === undefined ? undefined : parseWorkflowYaml(text);
    if (found === undefined || parsed?.ok !== true) {
      return Promise.reject(requestError('not_found', 404, 'no such version'));
    }
    return Promise.resolve({ version: found, definition: parsed.value } as never);
  }

  save(yaml: string): Promise<ApiWorkflowVersion> {
    this.calls.push('save');
    this.saved.push(yaml);
    if (this.saveError !== undefined) return Promise.reject(this.saveError);
    const checked = validateWorkflowYaml(yaml, { requireApproval: [] });
    if (checked.stage === 'yaml' || !checked.ok) {
      return Promise.reject(
        requestError('invalid_input', 400, 'not valid', {
          issues: [{ path: 'edges[0]', code: 'unknown_target', message: 'no node nowhere' }],
        }),
      );
    }
    const { id, version } = checked.workflow;
    const same = this.texts.get(`${id}@${version}`);
    if (same !== undefined && same !== yaml) {
      return Promise.reject(requestError('conflict', 409, 'other content'));
    }
    const existing = this.versions.find((v) => v.workflowId === id && v.version === version);
    if (existing !== undefined) return Promise.resolve(existing);
    const first = !this.versions.some((v) => v.workflowId === id);
    const made = entry(id, version, this.versions.length + 1, first ? 'active' : 'inactive');
    this.versions.push(made);
    this.texts.set(`${id}@${version}`, yaml);
    return Promise.resolve(made);
  }

  activate(workflowId: string, version: string): Promise<ActivateWorkflowResult> {
    this.calls.push(`activate ${workflowId}@${version}`);
    this.versions = this.versions.map<ApiWorkflowVersion>((v) =>
      v.workflowId !== workflowId
        ? v
        : { ...v, state: v.version === version ? 'active' : 'inactive' },
    );
    const made = this.versions.find((v) => v.workflowId === workflowId && v.version === version);
    return Promise.resolve({ version: made, runningOnChange: this.running } as never);
  }

  deactivate(workflowId: string, version: string): Promise<ApiWorkflowVersion> {
    this.calls.push(`deactivate ${workflowId}@${version}`);
    this.versions = this.versions.map<ApiWorkflowVersion>((v) =>
      v.workflowId === workflowId && v.version === version ? { ...v, state: 'inactive' } : v,
    );
    return Promise.resolve(
      this.versions.find((v) => v.workflowId === workflowId && v.version === version) as never,
    );
  }

  config(): Promise<unknown> {
    return Promise.resolve({ workflows: { security: { require_approval: this.approval } } });
  }
}

async function waitUntil(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timeout waiting for the condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function key(app: RenderedApp, sequence: string): Promise<string> {
  app.press(sequence);
  return app.settle();
}

async function keys(app: RenderedApp, sequence: string, times: number): Promise<void> {
  for (let n = 0; n < times; n += 1) await key(app, sequence);
}

function settingsOf(workflowsTab: Partial<UiSettings['workflowsTab']> = {}): UiSettings {
  return {
    ...TEST_UI_SETTINGS,
    workflowsTab: { ...TEST_UI_SETTINGS.workflowsTab, validateDelayMs: 0, ...workflowsTab },
  };
}

async function open(
  api: FakeWorkflowsApi,
  wait: string,
  options: { locale?: string; settings?: UiSettings; online?: { current?: FakeOnline } } = {},
): Promise<RenderedApp> {
  const online = fakeOnline();
  if (options.online !== undefined) options.online.current = online;
  seedStores(online.stores);
  const app = await renderApp({
    connector: online.connector,
    size: { columns: 260, rows: 60 },
    tabContent: { workflows: createWorkflowsTab({ api }) },
    settings: options.settings ?? settingsOf(),
    ...(options.locale === undefined ? {} : { systemLocale: options.locale }),
  });
  await app.waitForText('SCENARIOS').catch(() => app.waitForText('CENÁRIOS'));
  app.press(F7);
  await app.waitForText(wait);
  return app;
}

function standard(api: FakeWorkflowsApi): void {
  api.seed(BASE, 'active');
  api.seed(BASE.replace('version: 1.0.0', 'version: 1.1.0'), 'inactive');
  api.seed(BASE.replace('id: triage', 'id: review'), 'inactive');
}

describe('the tab Workflows', () => {
  it('lists the versions, the newest of each workflow first, and shows which one is active', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    const frame = app.frame();
    expect(frame).toContain('Library');
    expect(frame).toMatch(/review\s+1\.0\.0(?!\s+active)/);
    expect(frame.indexOf('triage  1.1.0')).toBeLessThan(frame.indexOf('triage  1.0.0'));
    expect(frame).toMatch(/triage\s+1\.0\.0\s+active/);
    // The detail of the version under the cursor, in UTC, and where the active one is.
    expect(frame).toContain('Origin: yours');
    expect(frame).toContain('Saved: ');
    expect(frame).toContain('UTC');
    expect(frame).toContain('review has no active version');
    expect(workflowIds(api.versions)).toEqual(['triage', 'review']);
  });

  it('says that a workflow has no active version when it has none', async () => {
    const api = new FakeWorkflowsApi();
    api.seed(BASE, 'inactive');
    const app = await open(api, 'triage');
    expect(app.frame()).toContain('triage has no active version');
    expect(app.frame()).toContain('It never was the active version.');
  });

  it('opens a version in the editor, and leaves with Esc when nothing was changed', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    // The cursor is on the first row: review 1.0.0.
    await key(app, 'e');
    await app.waitForText('review 1.0.0');
    const frame = app.frame();
    expect(frame).toContain('id: review');
    expect(frame).toContain('step: fetch_issue');
    expect(frame).toContain('saved');
    expect(api.calls).toContain('version review@1.0.0');
    await waitUntil(() => app.frame().includes('valid'));
    await key(app, ESC);
    await waitUntil(() => app.frame().includes('Library'));
  });

  it('says why a version cannot be opened', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    api.texts.clear();
    const app = await open(api, 'triage');
    await key(app, 'e');
    await app.waitForText('Could not open the version');
  });

  it('moves between the versions with j and k, and reads the library again with r', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await app.waitForText(/Version\s+triage 1\.1\.0/);
    await key(app, 'j');
    await app.waitForText(/Version\s+triage 1\.0\.0/);
    await key(app, 'k');
    await app.waitForText(/Version\s+triage 1\.1\.0/);
    api.seed(BASE.replace('id: triage', 'id: zeta'), 'inactive');
    await key(app, 'r');
    await app.waitForText('zeta');
  });

  it('activates only after the question, and says what happens to the runs in progress (pin)', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('Activate triage 1.1.0?');
    expect(api.calls.some((c) => c.startsWith('activate'))).toBe(false);
    await key(app, 'y');
    await app.waitForText('triage 1.1.0 is now the active version.');
    expect(api.calls).toContain('activate triage@1.1.0');
    expect(app.frame()).toContain('The runs in progress stay in the version they were born in');
    await waitUntil(() => /triage\s+1\.1\.0\s+active/.test(app.frame()));
  });

  it('shows the mode migrate_at_safe_point when that is what the daemon answers', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    api.running = 'migrate_at_safe_point';
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('Activate triage 1.1.0?');
    await key(app, 'y');
    await app.waitForText('at their next safe point');
  });

  it('cancels the question with any other key, and sends nothing', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('Activate triage 1.1.0?');
    await key(app, 'n');
    await waitUntil(() => !app.frame().includes('Activate triage 1.1.0?'));
    expect(api.calls.some((c) => c.startsWith('activate'))).toBe(false);
  });

  it('activates at once when the settings say direct', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage', { settings: settingsOf({ activate: 'direct' }) });
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('triage 1.1.0 is now the active version.');
    expect(api.calls).toContain('activate triage@1.1.0');
  });

  it('refuses to activate the active one, and to deactivate one that is not', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('triage 1.0.0 is already the active version.');
    await key(app, 'k');
    await key(app, 'd');
    await app.waitForText('triage 1.1.0 is not the active version.');
    expect(api.calls.some((c) => c.startsWith('activate') || c.startsWith('deactivate'))).toBe(
      false,
    );
  });

  it('turns the active version off after the question', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'd');
    await app.waitForText('Turn triage 1.0.0 off?');
    await key(app, 'y');
    await app.waitForText('triage has no active version now.');
    expect(api.calls).toContain('deactivate triage@1.0.0');
  });

  it('shows the error of the daemon when a command fails', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    api.activate = () => Promise.reject(requestError('not_found', 404, 'the version is gone'));
    const app = await open(api, 'triage', { settings: settingsOf({ activate: 'direct' }) });
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('Failed:');
    expect(app.frame()).toContain('the version is gone');
  });

  it('shows a library that cannot be read, and an empty one', async () => {
    const broken = new FakeWorkflowsApi();
    broken.list = () => Promise.reject(requestError('internal', 500, 'the store is down'));
    const first = await open(broken, 'Could not read the library');
    expect(first.frame()).toContain('the store is down');
    cleanupApps();
    const empty = new FakeWorkflowsApi();
    const second = await open(empty, 'The library is empty.');
    expect(second.frame()).toContain('N starts a new workflow');
  });

  it('saves a text that is already in the library as it is, without a second version', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'e');
    await app.waitForText('triage 1.0.0');
    await key(app, CTRL_S);
    await app.waitForText('Saved triage 1.0.0.');
    expect(api.versions).toHaveLength(3);
  });

  it('shows what the daemon refused, at the lines it says, and a version that conflicts', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'e');
    await app.waitForText('triage 1.0.0');
    api.saveError = requestError('invalid_input', 400, 'not valid', {
      issues: [
        {
          path: 'nodes.read.step',
          code: 'unknown_step',
          message: 'no step type x',
          line: 6,
          column: 11,
        },
      ],
    });
    await key(app, CTRL_S);
    await app.waitForText('The daemon did not accept the text: 1 problem');
    expect(app.frame()).toMatch(/6:11\s+nodes\.read\.step: no step type x/);
    api.saveError = requestError('conflict', 409, 'other content');
    await key(app, CTRL_S);
    await app.waitForText('is already saved with other content');
  });

  it('asks for a second Esc before it throws changes away', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage');
    await key(app, 'e');
    await app.waitForText('review 1.0.0');
    await key(app, 'x');
    await app.waitForText('modified');
    await key(app, ESC);
    await app.waitForText('There are changes not saved.');
    expect(app.frame()).toContain('modified');
    await key(app, ESC);
    await waitUntil(() => app.frame().includes('Library'));
    expect(api.saved).toEqual([]);
  });

  it('checks only when saving with validate: save', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const app = await open(api, 'triage', { settings: settingsOf({ validate: 'save' }) });
    await key(app, 'e');
    await app.waitForText('checked when saved');
    await key(app, CTRL_END);
    await key(app, 'x: [');
    await key(app, 'x');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(app.frame()).toContain('checked when saved');
    await key(app, CTRL_S);
    await app.waitForText('Not saved:');
    expect(api.saved).toEqual([]);
  });
});

describe('the editor of the tab Workflows, in both languages', () => {
  const UP = '\x1b[A';
  const DOWN = '\x1b[B';
  const END = '\x1b[F';
  const LANGUAGES = [
    {
      name: 'en',
      locale: 'en_US.UTF-8',
      library: 'Library',
      fresh: 'New workflow',
      valid: 'valid',
      errors: '1 error',
      place: 'line 9, column 5',
      notSaved: 'Not saved: 1 error in the text.',
      savedActive:
        'Saved my-workflow 0.1.0; it is the active version because the workflow had none.',
      ask: 'Save and activate triage 1.0.1?',
      yes: 'y',
      done: 'triage 1.0.1 is now the active version.',
      pin: 'The runs in progress stay in the version they were born in',
    },
    {
      name: 'pt-BR',
      locale: 'pt_BR.UTF-8',
      library: 'Biblioteca',
      fresh: 'Workflow novo',
      valid: 'válido',
      errors: '1 erro',
      place: 'linha 9, coluna 5',
      notSaved: 'Não gravou: 1 erro no texto.',
      savedActive:
        'my-workflow 0.1.0 gravada; ficou como a versão ativa porque o workflow não tinha nenhuma.',
      ask: 'Gravar e ativar triage 1.0.1?',
      yes: 's',
      done: 'triage 1.0.1 é agora a versão ativa.',
      pin: 'As execuções em andamento ficam na versão em que nasceram',
    },
  ] as const;

  for (const language of LANGUAGES) {
    it(`starts a workflow, points the error out, corrects it and saves it (${language.name})`, async () => {
      const api = new FakeWorkflowsApi();
      const app = await open(api, language.library, { locale: language.locale });
      await key(app, 'n');
      await app.waitForText(language.fresh);
      await app.waitForText(language.valid);
      expect(app.frame()).toContain('id: my-workflow');

      // Break the edge of the template: `read -> done` becomes `read -> nowhere`.
      await key(app, CTRL_END);
      await key(app, UP);
      await key(app, END);
      await keys(app, BACKSPACE, 'done'.length);
      await key(app, 'nowhere');
      await app.waitForText(language.errors);
      expect(app.frame()).toMatch(/9:5\s+edges\[0\]/);
      expect(app.frame()).toMatch(/●\s*9 /);
      await key(app, CTRL_HOME);
      await key(app, CTRL_N);
      await app.waitForText(language.place);

      // Saving is refused here, before it reaches the daemon.
      await key(app, CTRL_S);
      await app.waitForText(language.notSaved);
      expect(api.saved).toEqual([]);

      // Correct it: the verdict goes back to valid, and the first version is the active one.
      await key(app, CTRL_END);
      await key(app, UP);
      await key(app, END);
      await keys(app, BACKSPACE, 'nowhere'.length);
      await key(app, 'done');
      await app.waitForText(language.valid);
      expect(app.frame()).not.toMatch(/9:5\s+edges\[0\]/);
      await key(app, CTRL_S);
      await app.waitForText(language.savedActive);
      expect(api.saved).toHaveLength(1);
      expect(api.versions.map((v) => `${v.workflowId}@${v.version}:${v.state}`)).toEqual([
        'my-workflow@0.1.0:active',
      ]);
    });

    it(`edits the active version, corrects the error and activates the new one (${language.name})`, async () => {
      const api = new FakeWorkflowsApi();
      api.seed(BASE, 'active');
      api.running = 'pin';
      const app = await open(api, 'triage', { locale: language.locale });
      await key(app, 'e');
      await app.waitForText('triage 1.0.0');
      await app.waitForText(language.valid);
      // The version in the text: 1.0.0 becomes 1.0.1, and the edge is broken.
      await key(app, CTRL_HOME);
      await key(app, DOWN);
      await key(app, END);
      await key(app, BACKSPACE);
      await key(app, '1');
      await key(app, CTRL_END);
      await key(app, UP);
      await key(app, END);
      await keys(app, BACKSPACE, 'done'.length);
      await key(app, 'nowhere');
      await app.waitForText(language.errors);
      expect(app.frame()).toMatch(/8:\d+\s+edges\[0\]/);
      await key(app, CTRL_G);
      await app.waitForText(language.notSaved);
      expect(api.saved).toEqual([]);
      // The refused save took the cursor to the problem; go back to the end of the edge to fix it.
      await key(app, CTRL_END);
      await key(app, UP);
      await key(app, END);
      await keys(app, BACKSPACE, 'nowhere'.length);
      await key(app, 'done');
      await app.waitForText(language.valid);
      await key(app, CTRL_G);
      await app.waitForText(language.ask);
      expect(api.saved).toEqual([]);
      await key(app, language.yes);
      await app.waitForText(language.done);
      expect(app.frame()).toContain(language.pin);
      expect(api.calls).toContain('activate triage@1.0.1');
      expect(api.versions.map((v) => `${v.version}:${v.state}`)).toEqual([
        '1.0.0:inactive',
        '1.0.1:active',
      ]);
    });
  }
});

// ---- The library changed (P10e) -----------------------------------------------------------------

function onlineOf(held: { current?: FakeOnline }): FakeOnline {
  if (held.current === undefined) throw new Error('the app was not opened');
  return held.current;
}

let eventId = 6000;
/** What the daemon would say on the stream: `workflow.library.changed`, put in the store of events. */
function libraryChanged(
  online: FakeOnline,
  workflowId: string,
  version: string,
  change: 'installed' | 'activated' | 'deactivated' | 'removed',
): void {
  eventId += 1;
  const events = online.stores.events.getState().events;
  online.stores.events.setState({
    events: [
      ...events,
      {
        id: eventId,
        type: 'workflow.library.changed',
        payload: { workflowId, version, change, source: 'user', packageId: null },
        timestamp: 1,
      } as unknown as ApiEventEnvelope,
    ],
  } as never);
}

describe('the tab Workflows, when the library changes somewhere else (P10e)', () => {
  it('reloads the list on its own with onLibraryChange: reload (the default)', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', { online: held });
    expect(app.frame()).not.toContain('zeta');
    api.seed(BASE.replace('id: triage', 'id: zeta'), 'active');
    libraryChanged(onlineOf(held), 'zeta', '1.0.0', 'installed');
    await app.waitForText('zeta');
    // No message: the list just moved.
    expect(app.frame()).not.toContain('The library changed');
  });

  it('only says so with onLibraryChange: notify, and the list stays until R', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', {
      online: held,
      settings: settingsOf({ onLibraryChange: 'notify' }),
    });
    const reads = api.calls.filter((c) => c === 'list').length;
    api.seed(BASE.replace('id: triage', 'id: zeta'), 'active');
    libraryChanged(onlineOf(held), 'zeta', '1.0.0', 'installed');
    await app.waitForText('The library changed (zeta 1.0.0: saved). R reloads the list.');
    expect(app.frame()).not.toMatch(/zeta\s+1\.0\.0\s+active/);
    expect(api.calls.filter((c) => c === 'list')).toHaveLength(reads);
    await key(app, 'r');
    await app.waitForText(/zeta\s+1\.0\.0\s+active/);
  });

  it('does nothing with onLibraryChange: off', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', {
      online: held,
      settings: settingsOf({ onLibraryChange: 'off' }),
    });
    const reads = api.calls.filter((c) => c === 'list').length;
    api.seed(BASE.replace('id: triage', 'id: zeta'), 'active');
    libraryChanged(onlineOf(held), 'zeta', '1.0.0', 'installed');
    await new Promise((resolve) => setTimeout(resolve, 200));
    await app.settle();
    expect(app.frame()).not.toContain('zeta');
    expect(app.frame()).not.toContain('The library changed');
    expect(api.calls.filter((c) => c === 'list')).toHaveLength(reads);
  });

  it('does not take its own activation for a change from elsewhere', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', {
      online: held,
      settings: settingsOf({ onLibraryChange: 'notify' }),
    });
    await key(app, 'j');
    await key(app, 'a');
    await app.waitForText('Activate triage 1.1.0?');
    await key(app, 'y');
    await app.waitForText('triage 1.1.0 is now the active version.');
    libraryChanged(onlineOf(held), 'triage', '1.1.0', 'activated');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.settle();
    // The line of the activation is still the one on the screen: nothing replaced it.
    expect(app.frame()).toContain('triage 1.1.0 is now the active version.');
    expect(app.frame()).not.toContain('The library changed');
  });

  it('warns in the open editor, keeps the text as it is, and still reloads the list', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', { online: held });
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'e');
    await app.waitForText('triage 1.0.0');
    await key(app, CTRL_END);
    await key(app, '# mine');
    await app.waitForText('modified');
    const before = app.frame();
    expect(before).toContain('# mine');
    const reads = api.calls.filter((c) => c === 'list').length;

    api.seed(BASE.replace('version: 1.0.0', 'version: 1.2.0'), 'inactive');
    libraryChanged(onlineOf(held), 'triage', '1.2.0', 'installed');
    await app.waitForText('Changed elsewhere while you edit: triage 1.2.0 saved.');
    expect(app.frame()).toContain('Your text was not touched');
    expect(app.frame()).toContain('# mine');
    expect(app.frame()).toContain('modified');
    await waitUntil(() => api.calls.filter((c) => c === 'list').length > reads);
    // The text under edit is still there after the list was reloaded, and a key still types.
    await key(app, '!');
    expect(app.frame()).toContain('# mine!');
  });

  it('says the version that was opened is the one removed', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', { online: held });
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'e');
    await app.waitForText('triage 1.0.0');
    libraryChanged(onlineOf(held), 'triage', '1.0.0', 'removed');
    await app.waitForText('triage 1.0.0, the version you opened, was removed elsewhere.');
  });

  it('stays quiet in the editor about another workflow, and warns in the notify and off modes too', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', {
      online: held,
      settings: settingsOf({ onLibraryChange: 'off' }),
    });
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'e');
    await app.waitForText('triage 1.0.0');
    libraryChanged(onlineOf(held), 'review', '1.0.0', 'activated');
    await new Promise((resolve) => setTimeout(resolve, 150));
    await key(app, '!');
    expect(app.frame()).not.toContain('Changed elsewhere');
    libraryChanged(onlineOf(held), 'triage', '1.1.0', 'activated');
    await app.waitForText('Changed elsewhere while you edit: triage 1.1.0 activated.');
  });

  it('clears the warning once the text is saved', async () => {
    const api = new FakeWorkflowsApi();
    standard(api);
    const held: { current?: FakeOnline } = {};
    const app = await open(api, 'triage', { online: held });
    await key(app, 'j');
    await key(app, 'j');
    await key(app, 'e');
    await app.waitForText('triage 1.0.0');
    libraryChanged(onlineOf(held), 'triage', '1.1.0', 'deactivated');
    await app.waitForText('Changed elsewhere while you edit');
    await key(app, CTRL_S);
    await app.waitForText('Saved triage 1.0.0.');
    await waitUntil(() => !app.frame().includes('Changed elsewhere'));
  });
});
