// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { ApiClient } from '../../../client.js';
import type { FetchLike } from '../../../http.js';
import { liveRunsByWorkflow, setEditorMode, setRunningOnChange, workflowRolesOf } from './api.js';

const HASH = `sha256:${'b'.repeat(64)}`;

function run(workflowId: string, index: number) {
  return {
    runId: `r${String(index)}`,
    scenarioId: 's',
    workflow: { id: workflowId, version: '1.0.0', hash: HASH },
    born: null,
    state: 'start',
    steps: 0,
    migrationPending: false,
    need: 'n',
    createdAt: 1,
    updatedAt: 1,
    finishedAt: null,
  };
}

function role(id: string) {
  return {
    role: id,
    origin: 'framework',
    extends: null,
    source: 'preset',
    whenExhausted: 'wait',
    executors: [],
    next: null,
  };
}

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly search: string;
  readonly body: unknown;
}

function clientOver(answer: (seen: Seen) => unknown): { client: ApiClient; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: FetchLike = (url, init) => {
    const parsed = new URL(url);
    const entry: Seen = {
      method: init.method ?? 'GET',
      path: parsed.pathname,
      search: parsed.search,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    seen.push(entry);
    return Promise.resolve(Response.json(answer(entry)));
  };
  return { client: new ApiClient({ url: 'http://127.0.0.1:7777', fetch, timeoutMs: 0 }), seen };
}

describe('liveRunsByWorkflow', () => {
  it('counts the open runs by workflow, following the pages', async () => {
    const { client, seen } = clientOver((call) =>
      call.search.includes('after=p2')
        ? { items: [run('pr-review', 3)], nextCursor: null }
        : { items: [run('pr-review', 1), run('ci-fix', 2)], nextCursor: 'p2' },
    );
    const counts = await liveRunsByWorkflow(client);
    expect(counts.get('pr-review')).toBe(2);
    expect(counts.get('ci-fix')).toBe(1);
    expect(counts.get('nothing')).toBeUndefined();
    expect(seen).toHaveLength(2);
    expect(seen[0]?.search).toContain('status=open');
  });

  it('is empty when no run is open', async () => {
    const { client } = clientOver(() => ({ items: [], nextCursor: null }));
    expect((await liveRunsByWorkflow(client)).size).toBe(0);
  });
});

describe('workflowRolesOf', () => {
  it('lists the role ids of the daemon, once each', async () => {
    const { client } = clientOver(() => ({
      preset: 'balanced',
      capabilityCheck: 'warn',
      allowedProfiles: null,
      roles: [role('author'), role('critic'), role('author')],
      notes: [],
    }));
    expect(await workflowRolesOf(client)).toEqual(['author', 'critic']);
  });
});

describe('the keys the tab writes', () => {
  const edited = {
    appliesOn: 'restart',
    set: ['x'],
    removed: [],
    hot: [],
    restart: ['x'],
  };

  it('writes workflows.running_on_change', async () => {
    const { client, seen } = clientOver(() => edited);
    await setRunningOnChange(client, 'migrate_at_safe_point');
    expect(seen[0]?.method).toBe('PUT');
    expect(seen[0]?.path).toBe('/v1/config');
    expect(seen[0]?.body).toEqual({
      set: [{ path: ['workflows', 'running_on_change'], value: 'migrate_at_safe_point' }],
    });
  });

  it('writes web.workflows.editor', async () => {
    const { client, seen } = clientOver(() => edited);
    await setEditorMode(client, 'graph');
    expect(seen[0]?.body).toEqual({
      set: [{ path: ['web', 'workflows', 'editor'], value: 'graph' }],
    });
  });
});
