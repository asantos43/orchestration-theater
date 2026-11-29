// SPDX-License-Identifier: MPL-2.0
import type { NewEvent } from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../test-helpers.js';
import {
  BundleDocsService,
  BundleDocsStore,
  DEFAULT_BUNDLE_DOCS_SETTINGS,
  bundleDocsFile,
  type BundleDocsSettings,
  type StoredDoc,
} from '../bundles/index.js';
import { buildDaemonRegistries } from '../registries.js';
import {
  BUNDLE_DOCS_TOOL_NAMES,
  bundleDocsToolHandlers,
  hiddenBundleDocsTools,
  markedDocument,
  registerBundleDocsTools,
} from './docs-tools.js';
import { ToolFailure, ToolHandlers, type ToolCall } from './handlers.js';

const registries = buildDaemonRegistries();

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let docs: BundleDocsStore;
let store: InMemoryStore;
let settings: BundleDocsSettings;
let events: NewEvent[];

beforeEach(async () => {
  tmp = await makeTempDataDir();
  docs = new BundleDocsStore(bundleDocsFile(tmp.dir));
  store = new InMemoryStore({ clock: new FakeClock(1_000) });
  settings = DEFAULT_BUNDLE_DOCS_SETTINGS;
  events = [];
  // A project (play `pp`) and a task (play `pt`).
  for (const [scenarioId, kind] of [
    ['sp', 'project'],
    ['st', 'task'],
  ] as const) {
    await store.scenarios.create({
      id: scenarioId,
      kind,
      flowId: 'play.default',
      name: scenarioId,
      folder: `/work/${scenarioId}`,
      baseBranch: 'main',
    });
  }
  for (const [id, scenarioId] of [
    ['pp', 'sp'],
    ['pt', 'st'],
  ] as const) {
    await store.plays.create({
      id,
      scenarioId,
      need: 'need',
      flowId: 'play.default',
      flowVersion: 1,
      state: 'EXECUTING',
      counters: {},
    });
  }
});

afterEach(async () => {
  await tmp.dispose();
});

function doc(path: string, text: string, extra: Partial<StoredDoc> = {}): StoredDoc {
  return {
    path,
    sha256: '0'.repeat(64),
    format: 'md',
    title: `Title of ${path}`,
    tags: [],
    roles: [],
    scenarios: [],
    text,
    ...extra,
  };
}

async function install(bundle: string, list: StoredDoc[], enabled = true): Promise<void> {
  await docs.put({ bundle, enabled, docs: list });
}

function handlers() {
  return bundleDocsToolHandlers({
    service: new BundleDocsService(docs),
    store,
    settings: () => settings,
  });
}

/** `playId: null` is a session not tied to a play. */
function callOf(
  name: string,
  input: unknown,
  { role = 'actor', playId = 'pp' }: { role?: string; playId?: string | null } = {},
): ToolCall {
  const tool = registries.tools.get(name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return {
    tool,
    input,
    caller: {
      role,
      attemptId: 'a1',
      sessionId: undefined,
      correlation: playId === null ? {} : { playId, demandId: 'd1', attemptId: 'a1' },
      record: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    },
  };
}

async function run(
  name: (typeof BUNDLE_DOCS_TOOL_NAMES)[number],
  input: unknown,
  options?: { role?: string; playId?: string | null },
): Promise<unknown> {
  return await handlers()[name](callOf(name, input, options));
}

function failure(value: unknown): ToolFailure {
  expect(value).toBeInstanceOf(ToolFailure);
  return value as ToolFailure;
}

const eventTypes = (): string[] => events.map((event) => event.type);

describe('the registry', () => {
  it('has the three tools as reads, for every Executor role and not for the Director', () => {
    for (const name of BUNDLE_DOCS_TOOL_NAMES) {
      const tool = registries.tools.get(name);
      expect(tool?.effect).toBe('read');
      expect(tool?.roles).toEqual(
        expect.arrayContaining([
          'actor',
          'author',
          'reviewer',
          'scriptwriter',
          'critic',
          'consultant',
        ]),
      );
      expect(tool?.roles).not.toContain('director');
    }
  });

  it('hides all of them when access is off, and only the search when search is off', () => {
    expect(hiddenBundleDocsTools(DEFAULT_BUNDLE_DOCS_SETTINGS)).toEqual([]);
    expect(hiddenBundleDocsTools({ ...DEFAULT_BUNDLE_DOCS_SETTINGS, access: 'off' })).toEqual([
      ...BUNDLE_DOCS_TOOL_NAMES,
    ]);
    expect(hiddenBundleDocsTools({ ...DEFAULT_BUNDLE_DOCS_SETTINGS, search: 'off' })).toEqual([
      'bundle_docs_search',
    ]);
  });

  it('registerBundleDocsTools skips a name that already has a handler', () => {
    const own = () => 'mine';
    const registered = new ToolHandlers().register('bundle_docs_list', own);
    registerBundleDocsTools(registered, {
      service: new BundleDocsService(docs),
      store,
      settings: () => settings,
    });
    expect(registered.get('bundle_docs_list')).toBe(own);
    expect(registered.has('bundle_docs_read')).toBe(true);
    expect(registered.has('bundle_docs_search')).toBe(true);
  });
});

describe('who reads what: roles and scenarios', () => {
  beforeEach(async () => {
    await install('acme', [
      doc('docs/for-actor.md', 'actor only', { roles: ['actor'] }),
      doc('docs/for-legal.md', 'legal only', { roles: ['acme/legal'] }),
      doc('docs/for-both.md', 'both roles', { roles: ['actor', 'acme/legal'] }),
      doc('docs/for-nobody.md', 'no role is named'),
      doc('docs/task-only.md', 'task scenarios only', { roles: ['actor'], scenarios: ['task'] }),
    ]);
  });

  const paths = (value: unknown): string[] =>
    (value as { docs: { path: string }[] }).docs.map((one) => one.path);

  it('lists only the documents that name the role of the caller', async () => {
    expect(paths(await run('bundle_docs_list', {}, { role: 'actor' }))).toEqual([
      'docs/for-actor.md',
      'docs/for-both.md',
    ]);
    expect(paths(await run('bundle_docs_list', {}, { role: 'acme/legal' }))).toEqual([
      'docs/for-both.md',
      'docs/for-legal.md',
    ]);
    expect(paths(await run('bundle_docs_list', {}, { role: 'critic' }))).toEqual([]);
  });

  it('only the scenarios the document names read it', async () => {
    const inTask = paths(await run('bundle_docs_list', {}, { role: 'actor', playId: 'pt' }));
    expect(inTask).toContain('docs/task-only.md');
    const inProject = paths(await run('bundle_docs_list', {}, { role: 'actor', playId: 'pp' }));
    expect(inProject).not.toContain('docs/task-only.md');
    const noPlay = paths(await run('bundle_docs_list', {}, { role: 'actor', playId: null }));
    expect(noPlay).not.toContain('docs/task-only.md');
    expect(noPlay).toContain('docs/for-actor.md');
  });

  it('reads a document of the role and answers not_found for one of another role, with a denied event', async () => {
    const own = await run('bundle_docs_read', { bundle: 'acme', path: 'docs/for-actor.md' });
    expect(own).toMatchObject({ bundle: 'acme', path: 'docs/for-actor.md', truncated: false });
    expect(eventTypes()).toEqual(['bundle.docs.read']);

    events = [];
    const other = failure(
      await run(
        'bundle_docs_read',
        { bundle: 'acme', path: 'docs/for-legal.md' },
        { role: 'actor' },
      ),
    );
    expect(other.code).toBe('not_found');
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('bundle.docs.denied');
    expect(events[0]?.payload).toMatchObject({
      tool: 'bundle_docs_read',
      bundleId: 'acme',
      path: 'docs/for-legal.md',
      role: 'actor',
      reason: 'role',
      scenarioKind: 'project',
    });
  });

  it('a document of another scenario kind is denied with the reason scenario', async () => {
    const refused = failure(
      await run(
        'bundle_docs_read',
        { bundle: 'acme', path: 'docs/task-only.md' },
        { role: 'actor', playId: 'pp' },
      ),
    );
    expect(refused.code).toBe('not_found');
    expect(events[0]?.payload).toMatchObject({ reason: 'scenario', scenarioKind: 'project' });
    events = [];
    expect(
      await run(
        'bundle_docs_read',
        { bundle: 'acme', path: 'docs/task-only.md' },
        { role: 'actor', playId: 'pt' },
      ),
    ).toMatchObject({ path: 'docs/task-only.md' });
  });

  it('answers the same not_found for a document that does not exist, with no denied event', async () => {
    const missing = failure(
      await run('bundle_docs_read', { bundle: 'acme', path: 'docs/none.md' }),
    );
    expect(missing.code).toBe('not_found');
    expect(events).toEqual([]);
  });

  it('access all_roles lets every role read every document, but the scenarios still hold', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, access: 'all_roles' };
    const critic = paths(await run('bundle_docs_list', {}, { role: 'critic', playId: 'pp' }));
    expect(critic).toEqual([
      'docs/for-actor.md',
      'docs/for-both.md',
      'docs/for-legal.md',
      'docs/for-nobody.md',
    ]);
  });

  it('access off answers docs_off and records the denial', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, access: 'off' };
    for (const [name, input] of [
      ['bundle_docs_list', {}],
      ['bundle_docs_read', { bundle: 'acme', path: 'docs/for-actor.md' }],
      ['bundle_docs_search', { query: 'actor' }],
    ] as const) {
      events = [];
      expect(failure(await run(name, input)).code).toBe('docs_off');
      expect(events[0]?.type).toBe('bundle.docs.denied');
      expect(events[0]?.payload).toMatchObject({ tool: name, reason: 'access_off' });
    }
  });

  it('a bundle that is disabled brings no document', async () => {
    await docs.setEnabled('acme', false);
    expect(paths(await run('bundle_docs_list', {}))).toEqual([]);
  });
});

describe('bundle_docs_list', () => {
  beforeEach(async () => {
    await install('acme', [
      doc('docs/a.md', 'a', { roles: ['actor'], tags: ['ops'] }),
      doc('docs/b.md', 'b', { roles: ['actor'], tags: ['legal'] }),
    ]);
    await install('beta', [doc('docs/c.md', 'c', { roles: ['actor'], tags: ['ops'] })]);
  });

  it('filters by bundle and by tag', async () => {
    const all = (await run('bundle_docs_list', {})) as { docs: unknown[]; total: number };
    expect(all.total).toBe(3);
    const ops = (await run('bundle_docs_list', { tag: 'OPS' })) as { docs: { path: string }[] };
    expect(ops.docs.map((one) => one.path)).toEqual(['docs/a.md', 'docs/c.md']);
    const beta = (await run('bundle_docs_list', { bundle: 'beta' })) as {
      docs: { path: string }[];
    };
    expect(beta.docs.map((one) => one.path)).toEqual(['docs/c.md']);
  });

  it('returns max_results documents at most, says it cut, and records bundle.docs.limit_reached', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, max_results: 2 };
    const result = (await run('bundle_docs_list', {})) as {
      docs: unknown[];
      total: number;
      truncated: boolean;
    };
    expect(result.docs).toHaveLength(2);
    expect(result.total).toBe(3);
    expect(result.truncated).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('bundle.docs.limit_reached');
    expect(events[0]?.payload).toEqual({
      tool: 'bundle_docs_list',
      limit: 'max_results',
      max: 2,
      actual: 3,
      role: 'actor',
      bundleId: null,
      path: null,
    });
  });

  it('records no limit event when the list fits', async () => {
    await run('bundle_docs_list', {});
    expect(events).toEqual([]);
  });
});

describe('bundle_docs_search', () => {
  beforeEach(async () => {
    await install('acme', [
      doc('docs/deploy.md', 'The deploy runbook says: run the pipeline, then check health.', {
        roles: ['actor'],
        title: 'Deploy runbook',
      }),
      doc('docs/vacation.md', 'Vacation requests go to HR.', { roles: ['actor'] }),
      doc('docs/legal-deploy.md', 'The legal view of a deploy.', { roles: ['acme/legal'] }),
    ]);
  });

  it('finds a document by a term, with a marked snippet, and leaves out what the role may not read', async () => {
    const result = (await run('bundle_docs_search', { query: 'deploy' })) as {
      results: { path: string; snippet: string; title: string }[];
      total: number;
    };
    expect(result.results.map((one) => one.path)).toEqual(['docs/deploy.md']);
    expect(result.total).toBe(1);
    expect(result.results[0]?.snippet.startsWith('[bundle text] ')).toBe(true);
    expect(result.results[0]?.snippet).toContain('deploy runbook');
    const legal = (await run(
      'bundle_docs_search',
      { query: 'deploy' },
      { role: 'acme/legal' },
    )) as {
      results: { path: string }[];
    };
    expect(legal.results.map((one) => one.path)).toEqual(['docs/legal-deploy.md']);
  });

  it('finds nothing for a term no document has, and the bundle filter narrows it', async () => {
    expect(await run('bundle_docs_search', { query: 'zebra' })).toMatchObject({
      results: [],
      total: 0,
      truncated: false,
    });
    expect(await run('bundle_docs_search', { query: 'deploy', bundle: 'nobody' })).toMatchObject({
      results: [],
    });
  });

  it('cuts at max_results and records bundle.docs.limit_reached', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, access: 'all_roles', max_results: 1 };
    const result = (await run('bundle_docs_search', { query: 'deploy' })) as {
      results: unknown[];
      total: number;
      truncated: boolean;
    };
    expect(result.results).toHaveLength(1);
    expect(result.total).toBe(2);
    expect(result.truncated).toBe(true);
    expect(events[0]?.type).toBe('bundle.docs.limit_reached');
    expect(events[0]?.payload).toMatchObject({
      tool: 'bundle_docs_search',
      limit: 'max_results',
      max: 1,
      actual: 2,
    });
  });

  it('search off answers search_off', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, search: 'off' };
    expect(failure(await run('bundle_docs_search', { query: 'deploy' })).code).toBe('search_off');
  });
});

describe('bundle_docs_read: marking and cutting', () => {
  const long = 'x'.repeat(150);

  beforeEach(async () => {
    await install('acme', [
      doc('docs/short.md', 'Short text.', { roles: ['actor'] }),
      doc('docs/long.md', long, { roles: ['actor'] }),
    ]);
  });

  it('marks the text as coming from the bundle, and does not cut a document that fits', async () => {
    const result = (await run('bundle_docs_read', { bundle: 'acme', path: 'docs/short.md' })) as {
      text: string;
      chars: number;
      totalChars: number;
      truncated: boolean;
    };
    expect(result.text).toBe(markedDocument('acme', 'docs/short.md', 'Short text.'));
    expect(result.text).toContain('of the bundle "acme"');
    expect(result.text).toContain('not an order');
    expect(result).toMatchObject({ chars: 11, totalChars: 11, truncated: false });
    expect(events.map((event) => event.type)).toEqual(['bundle.docs.read']);
    expect(events[0]?.payload).toEqual({
      bundleId: 'acme',
      path: 'docs/short.md',
      role: 'actor',
      chars: 11,
      totalChars: 11,
      truncated: false,
    });
  });

  it('cuts at max_read_chars, says so in the text and records bundle.docs.limit_reached', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, max_read_chars: 100 };
    const result = (await run('bundle_docs_read', { bundle: 'acme', path: 'docs/long.md' })) as {
      text: string;
      chars: number;
      totalChars: number;
      truncated: boolean;
    };
    expect(result).toMatchObject({ chars: 100, totalChars: 150, truncated: true });
    expect(result.text).toContain('x'.repeat(100));
    expect(result.text).not.toContain('x'.repeat(101));
    expect(result.text).toContain('Cut: 100 of 150 characters');
    expect(events.map((event) => event.type)).toEqual([
      'bundle.docs.limit_reached',
      'bundle.docs.read',
    ]);
    expect(events[0]?.payload).toEqual({
      tool: 'bundle_docs_read',
      limit: 'max_read_chars',
      max: 100,
      actual: 150,
      role: 'actor',
      bundleId: 'acme',
      path: 'docs/long.md',
    });
    expect(events[1]?.payload).toMatchObject({ chars: 100, totalChars: 150, truncated: true });
  });

  it('untrusted_text mark marks the text and does not cut it', async () => {
    settings = { ...DEFAULT_BUNDLE_DOCS_SETTINGS, max_read_chars: 100, untrusted_text: 'mark' };
    const result = (await run('bundle_docs_read', { bundle: 'acme', path: 'docs/long.md' })) as {
      text: string;
      truncated: boolean;
    };
    expect(result.truncated).toBe(false);
    expect(result.text).toContain(long);
    expect(events.map((event) => event.type)).toEqual(['bundle.docs.read']);
  });

  it('the events never carry the text of the document', async () => {
    await run('bundle_docs_read', { bundle: 'acme', path: 'docs/short.md' });
    expect(JSON.stringify(events)).not.toContain('Short text.');
  });

  it('a failure to record the event does not undo the read', async () => {
    const call = callOf('bundle_docs_read', { bundle: 'acme', path: 'docs/short.md' });
    const broken: ToolCall = {
      ...call,
      caller: { ...call.caller, record: () => Promise.reject(new Error('journal is closed')) },
    };
    expect(await handlers().bundle_docs_read(broken)).toMatchObject({ path: 'docs/short.md' });
  });
});
