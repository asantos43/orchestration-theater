// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { BUILTIN_STEP_TYPES, TERMINALS } from '@otheater/workflows';
import { describe, expect, it } from 'vitest';
import {
  NODE_H,
  NODE_W,
  STEP_DEFAULT_PARAMS,
  addEdge,
  addNode,
  entryOf,
  issueTargetOf,
  layoutGraph,
  lostComments,
  mainPath,
  paletteOf,
  readWorkflowGraph,
  removeEdge,
  removeNode,
  renameNode,
  setEdgeWhen,
  setNodeField,
  setNodeParam,
  simulationOf,
  stepCatalog,
  type GraphEdit,
  type WorkflowGraph,
} from './graph.js';
import { checkYaml } from './model.js';

/** The ready-made workflows of the repository: the four of the daemon and the one of the bundle tech-docs. */
const READY = [
  'packages/daemon/src/workflows/definitions/github-issues.yaml',
  'packages/daemon/src/workflows/definitions/pr-review.yaml',
  'packages/daemon/src/workflows/definitions/ci-fix.yaml',
  'packages/daemon/src/workflows/definitions/bundle-author.yaml',
  'examples/bundles/tech-docs/workflows/publish-docs.yaml',
].map((path) => ({
  path,
  text: readFileSync(new URL(`../../../../../../${path}`, import.meta.url), 'utf8'),
}));

function graphOf(text: string): WorkflowGraph {
  const read = readWorkflowGraph(text);
  if (!read.ok) throw new Error(read.errors.map((e) => e.message).join('; '));
  return read.graph;
}

function applied(edit: GraphEdit): { text: string; lost: readonly string[] } {
  if (!edit.ok) throw new Error(`edit refused: ${edit.reason}`);
  return edit;
}

/** The edges as a set of strings, so a test compares them whatever their order. */
const edgeSet = (graph: WorkflowGraph): string[] =>
  graph.edges.map((e) => `${e.from} -> ${e.to} | ${e.when ?? ''} | ${e.limit ?? ''}`).sort();

const SMALL = `# header comment
id: small
version: 1.0.0
engine: '>=1 <2'
nodes:
  # the first step
  read: { step: fetch_pr } # trailing
  ask:
    step: approval
    params:
      prompt: 'Ok?'
      timeout: 24h
  post: { step: comment, params: { target: pr, body: 'hi \${nodes.read.summary}' } }
edges:
  - read -> ask
  - ask -> post when output.approved
  - { "ask -> cancelled when": output.rejected }
  - post -> done
`;

describe('the graph of the ready-made workflows', () => {
  for (const { path, text } of READY) {
    const name = path.split('/').pop() ?? path;

    it(`${name}: reads every node and every edge, in the order of the text`, () => {
      const read = readWorkflowGraph(text);
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect(read.editable).toBe(true);
      expect(read.graph.nodes.length).toBeGreaterThan(1);
      expect(read.graph.edges.length).toBeGreaterThan(1);
      read.graph.edges.forEach((edge, i) => {
        expect(edge.index).toBe(i);
      });
      for (const node of read.graph.nodes) expect(node.step).not.toBe('');
    });

    it(`${name}: an edit that changes nothing keeps the text, the comments and the verdict`, () => {
      const graph = graphOf(text);
      const first = graph.edges[0];
      if (first === undefined) throw new Error('no edge');
      const out = applied(setEdgeWhen(text, 0, first.when ?? ''));
      expect(out.lost).toEqual([]);
      expect(graphOf(out.text)).toEqual(graph);
      // Only the padding of a flow list may move (`[a, b]` to `[ a, b ]`); never a line count.
      expect(out.text.split('\n').length).toBe(text.split('\n').length);
      const before = checkYaml(text);
      const after = checkYaml(out.text);
      expect(after.errors).toBe(before.errors);
      expect(after.warnings).toBe(before.warnings);
      expect(lostComments(text, out.text)).toEqual([]);
    });

    it(`${name}: the graph written edge by edge gives the same graph and the same verdict`, () => {
      const graph = graphOf(text);
      let current = text;
      // Take every edge out, then put them back in their order.
      for (let i = graph.edges.length - 1; i >= 0; i -= 1) {
        current = applied(removeEdge(current, i)).text;
      }
      expect(graphOf(current).edges).toEqual([]);
      for (const edge of graph.edges) {
        const made = applied(addEdge(current, edge.from, edge.to, edge.when));
        current = made.text;
        expect(made.lost).toEqual([]);
      }
      const back = graphOf(current);
      expect(edgeSet(back)).toEqual(edgeSet(graph));
      expect(back.nodes).toEqual(graph.nodes);
      expect(checkYaml(current).errors).toBe(checkYaml(text).errors);
      expect(lostComments(text, current)).toEqual([]);
    });

    it(`${name}: a node added and taken out, a node renamed and renamed back, leave the graph as it was`, () => {
      const graph = graphOf(text);
      const added = addNode(text, { step: 'notify', params: { message: 'x' } });
      const made = applied(added);
      const id = added.ok ? added.id : undefined;
      if (id === undefined) throw new Error('no id');
      expect(graphOf(made.text).nodes.map((n) => n.id)).toEqual([
        ...graph.nodes.map((n) => n.id),
        id,
      ]);
      const removed = applied(removeNode(made.text, id));
      expect(graphOf(removed.text)).toEqual(graph);

      const first = graph.nodes[0]?.id;
      if (first === undefined) throw new Error('no node');
      const there = applied(renameNode(text, first, 'renamed_node'));
      const moved = graphOf(there.text);
      expect(moved.nodes.map((n) => n.id)).toEqual(
        graph.nodes.map((n) => (n.id === first ? 'renamed_node' : n.id)),
      );
      expect(moved.edges.some((e) => e.from === first || e.to === first)).toBe(false);
      const home = applied(renameNode(there.text, 'renamed_node', first));
      expect(graphOf(home.text)).toEqual(graph);
      expect(checkYaml(home.text).errors).toBe(checkYaml(text).errors);
    });

    it(`${name}: the layout puts every node somewhere, with no two boxes on each other`, () => {
      const graph = graphOf(text);
      const layout = layoutGraph(graph);
      for (const node of graph.nodes) expect(layout.boxes[node.id]).toBeDefined();
      const boxes = Object.values(layout.boxes);
      for (let a = 0; a < boxes.length; a += 1) {
        for (let b = a + 1; b < boxes.length; b += 1) {
          const p = boxes[a];
          const q = boxes[b];
          if (p === undefined || q === undefined) continue;
          const apart =
            p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y;
          expect(apart).toBe(true);
        }
      }
      expect(layout.edges.length).toBe(graph.edges.length);
      expect(entryOf(graph)).toBe(graph.nodes[0]?.id);
      expect(mainPath(graph).length).toBeGreaterThan(1);
    });
  }
});

describe('editing the YAML through the graph', () => {
  it('keeps the comments and the order of the keys of what the edit does not touch', () => {
    const out = applied(setEdgeWhen(SMALL, 1, 'output.ok'));
    expect(out.lost).toEqual([]);
    expect(out.text).toContain('# header comment');
    expect(out.text).toContain('# the first step');
    expect(out.text).toContain('# trailing');
    expect(out.text).toContain('- ask -> post when output.ok');
    expect(graphOf(out.text).nodes.map((n) => n.id)).toEqual(['read', 'ask', 'post']);
  });

  it('writes the condition of an edge in the form the edge has', () => {
    const map = applied(setEdgeWhen(SMALL, 2, 'output.no'));
    expect(map.text).toContain('"ask -> cancelled when": output.no');
    const plain = applied(setEdgeWhen(map.text, 2, ''));
    expect(plain.text).toContain('- ask -> cancelled');
    expect(graphOf(plain.text).edges[2]).toMatchObject({ from: 'ask', to: 'cancelled' });
    const cleared = applied(setEdgeWhen(SMALL, 1, ''));
    expect(cleared.text).toContain('- ask -> post\n');
  });

  it('says which comments the edit took away', () => {
    const out = applied(removeNode(SMALL, 'read'));
    expect(out.lost).toContain('trailing');
    expect(out.text).toContain('# header comment');
    // The comment above the first node belongs to the `nodes` map (the `yaml` package), so it stays.
    expect(out.lost).not.toContain('the first step');
    expect(out.text).toContain('# the first step');
    // The comment above any other node follows it.
    const second = applied(removeNode(SMALL.replace('  ask:\n', '  # asks\n  ask:\n'), 'ask'));
    expect(second.lost).toContain('asks');
    expect(second.text).not.toContain('# asks');
    const graph = graphOf(out.text);
    expect(graph.nodes.map((n) => n.id)).toEqual(['ask', 'post']);
    expect(graph.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
      'ask>post',
      'ask>cancelled',
      'post>done',
    ]);
    expect(lostComments(SMALL, SMALL)).toEqual([]);
  });

  it('renames a node in its edges, in its start and in the references of the texts', () => {
    const start = SMALL.replace('nodes:', 'start: read\nnodes:');
    const out = applied(renameNode(start, 'read', 'fetch'));
    expect(out.text).toContain('start: fetch');
    expect(out.text).toContain('nodes.fetch.summary');
    expect(out.text).not.toContain('nodes.read.');
    expect(graphOf(out.text).edges[0]).toMatchObject({ from: 'fetch', to: 'ask' });
    expect(renameNode(SMALL, 'read', 'ask')).toEqual({ ok: false, reason: 'exists' });
    expect(renameNode(SMALL, 'read', 'Bad-Id')).toEqual({ ok: false, reason: 'invalid_id' });
    expect(renameNode(SMALL, 'read', 'done')).toEqual({ ok: false, reason: 'invalid_id' });
    expect(renameNode(SMALL, 'nope', 'x')).toEqual({ ok: false, reason: 'missing' });
  });

  it('sets the fields and the params of a node', () => {
    const role = applied(setNodeField(SMALL, 'ask', 'role', 'critic'));
    expect(graphOf(role.text).nodes[1]?.role).toBe('critic');
    const none = applied(setNodeField(role.text, 'ask', 'role', ''));
    expect(graphOf(none.text).nodes[1]?.role).toBeUndefined();
    const param = applied(setNodeParam(SMALL, 'ask', 'timeout', '48h'));
    expect(graphOf(param.text).nodes[1]?.params).toMatchObject({ timeout: '48h', prompt: 'Ok?' });
    const fresh = applied(setNodeParam(SMALL, 'read', 'number', 7));
    expect(graphOf(fresh.text).nodes[0]?.params).toEqual({ number: 7 });
    const gone = applied(setNodeParam(fresh.text, 'read', 'number', undefined));
    expect(graphOf(gone.text).nodes[0]?.params).toEqual({});
    expect(gone.text).toContain('read: { step: fetch_pr }');
    expect(gone.text).not.toContain('number');
    const multi = applied(setNodeParam(SMALL, 'ask', 'prompt', 'one\ntwo: three # not a comment'));
    expect(graphOf(multi.text).nodes[1]?.params.prompt).toBe('one\ntwo: three # not a comment');
  });

  it('refuses the links and the nodes that cannot be', () => {
    expect(addEdge(SMALL, 'read', 'read')).toEqual({ ok: false, reason: 'self' });
    expect(addEdge(SMALL, 'done', 'read')).toEqual({ ok: false, reason: 'terminal_source' });
    expect(addEdge(SMALL, 'read', 'nowhere')).toEqual({ ok: false, reason: 'unknown_target' });
    expect(addEdge(SMALL, 'read', 'ask')).toEqual({ ok: false, reason: 'exists' });
    expect(addEdge(SMALL, 'read', 'failed').ok).toBe(true);
    expect(addNode(SMALL, { step: 'notify' }, 'read')).toEqual({ ok: false, reason: 'exists' });
    expect(addNode(SMALL, { step: 'notify' }, 'done')).toEqual({ ok: false, reason: 'invalid_id' });
    expect(removeEdge(SMALL, 9)).toEqual({ ok: false, reason: 'missing' });
    const fresh = applied(addNode(SMALL, { step: 'notify' }));
    expect(graphOf(fresh.text).nodes.at(-1)).toMatchObject({ id: 'notify', step: 'notify' });
    const second = applied(addNode(fresh.text, { step: 'notify', role: 'critic' }));
    expect(graphOf(second.text).nodes.at(-1)).toMatchObject({ id: 'notify2', role: 'critic' });
  });

  it('is read only when the text has an alias, or when the graph cannot hold what the text says', () => {
    const alias = `id: a
version: 1.0.0
engine: '>=1 <2'
nodes:
  one: &shared { step: notify }
  two: *shared
edges:
  - one -> two
`;
    const read = readWorkflowGraph(alias);
    expect(read.ok && read.editable).toBe(false);
    expect(read.ok && read.why).toBe('alias');
    expect(removeNode(alias, 'one')).toEqual({ ok: false, reason: 'read_only' });
    const bad = readWorkflowGraph(SMALL.replace('- post -> done', '- post then done'));
    expect(bad.ok && bad.editable).toBe(false);
    expect(bad.ok && bad.why).toBe('edge');
    const notYaml = readWorkflowGraph('nodes: [unclosed');
    expect(notYaml.ok).toBe(false);
    const flat = readWorkflowGraph('id: x\nnodes: 3\nedges: []\n');
    expect(flat.ok).toBe(false);
  });

  it('counts the comments inside nodes and edges, the ones an edit may take away', () => {
    const read = readWorkflowGraph(SMALL);
    expect(read.ok && read.comments).toBe(2);
    const plain = readWorkflowGraph(READY[1]?.text ?? '');
    expect(plain.ok && plain.comments).toBe(0);
  });
});

describe('the layout', () => {
  const loop: WorkflowGraph = {
    nodes: [
      { id: 'a', step: 'notify', params: {} },
      { id: 'b', step: 'notify', params: {} },
      { id: 'c', step: 'notify', params: {} },
    ],
    edges: [
      { index: 0, from: 'a', to: 'b' },
      { index: 1, from: 'b', to: 'c' },
      { index: 2, from: 'c', to: 'b', when: 'output.again' },
      { index: 3, from: 'a', to: 'c' },
      { index: 4, from: 'c', to: 'done' },
    ],
  };

  it('puts the nodes in columns by the longest path, and the ends in boxes of their own size', () => {
    const layout = layoutGraph(loop);
    const a = layout.boxes.a;
    const b = layout.boxes.b;
    const c = layout.boxes.c;
    const done = layout.boxes.done;
    expect([a?.w, a?.h]).toEqual([NODE_W, NODE_H]);
    expect([done?.w, done?.h, done?.terminal]).toEqual([96, 30, true]);
    expect((b?.x ?? 0) > (a?.x ?? 0)).toBe(true);
    expect((c?.x ?? 0) > (b?.x ?? 0)).toBe(true);
    expect((done?.x ?? 0) > (c?.x ?? 0)).toBe(true);
    expect(layout.ids).toEqual(['a', 'b', 'c', 'done']);
  });

  it('draws the edge that goes back, and the one that skips a column, in a lane under the nodes', () => {
    const layout = layoutGraph(loop);
    const back = layout.edges.find((e) => e.index === 2);
    const skip = layout.edges.find((e) => e.index === 3);
    const plain = layout.edges.find((e) => e.index === 0);
    expect(back?.back).toBe(true);
    expect(skip?.back).toBe(false);
    expect(plain?.back).toBe(false);
    const lowest = Math.max(...Object.values(layout.boxes).map((box) => box.y + box.h));
    expect(back?.my ?? 0).toBeGreaterThan(lowest);
    expect(skip?.my ?? 0).toBeGreaterThan(lowest);
    expect(plain?.my ?? 0).toBeLessThan(lowest);
    expect(layout.height).toBeGreaterThan(lowest);
    expect(back?.when).toBe('output.again');
  });

  it('is the same every time, and empty for a graph without nodes', () => {
    expect(layoutGraph(loop)).toEqual(layoutGraph(loop));
    const empty = layoutGraph({ nodes: [], edges: [] });
    expect(empty.ids).toEqual([]);
    expect(Object.keys(empty.boxes)).toEqual([]);
  });

  it('walks the main path from the start, the first edge of each node', () => {
    expect(mainPath(loop)).toEqual(['a', 'b', 'c', 'b']);
    expect(mainPath({ nodes: [], edges: [] })).toEqual([]);
    expect(mainPath({ ...loop, start: 'c' })).toEqual(['c', 'b', 'c']);
    expect(entryOf({ ...loop, start: 'zzz' })).toBe('a');
  });
});

describe('the step types and the palette', () => {
  const catalog = stepCatalog();

  it('knows every step type of the registry, with its role and its fields', () => {
    expect(catalog.size).toBe(BUILTIN_STEP_TYPES.length);
    expect(catalog.get('agent')?.role).toMatchObject({ allowed: 'registered', required: true });
    expect(catalog.get('plan')?.role).toMatchObject({ default: 'director', required: false });
    expect(catalog.get('fetch_pr')?.role).toBeNull();
    const comment = catalog.get('comment')?.fields.find((f) => f.name === 'target');
    expect(comment).toMatchObject({ kind: 'select', required: true, options: ['issue', 'pr'] });
    const prompt = catalog.get('agent')?.fields.find((f) => f.name === 'prompt');
    expect(prompt).toMatchObject({ kind: 'area', required: true });
    expect(catalog.get('fetch_issue')?.fields.find((f) => f.name === 'number')?.kind).toBe(
      'number',
    );
  });

  it('puts every step type of the registry in one group of the palette, once', () => {
    const listed = paletteOf().flatMap((group) => group.steps);
    expect([...listed].sort()).toEqual(BUILTIN_STEP_TYPES.map((s) => s.id).sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('starts a new node with params that exist in its step type', () => {
    for (const [step, params] of Object.entries(STEP_DEFAULT_PARAMS)) {
      const names = catalog.get(step)?.fields.map((f) => f.name) ?? [];
      for (const name of Object.keys(params)) expect(names).toContain(name);
    }
  });

  it('points an issue of the validator at its node or its edge', () => {
    expect(issueTargetOf('nodes.review.params.prompt')).toEqual({ kind: 'node', id: 'review' });
    expect(issueTargetOf('edges[3]')).toEqual({ kind: 'edge', index: 3 });
    expect(issueTargetOf('edges.2.when')).toEqual({ kind: 'edge', index: 2 });
    expect(issueTargetOf('limits.redo')).toBeUndefined();
    expect(issueTargetOf('')).toBeUndefined();
    expect(TERMINALS).toContain('failed');
  });

  it('points the issues the real validator gives at the graph', () => {
    const broken = SMALL.replace('step: fetch_pr', 'step: no_such_step').replace(
      '- post -> done',
      '- post -> nowhere',
    );
    const check = checkYaml(broken);
    expect(check.ok).toBe(false);
    const targets = check.issues.map((issue) => issueTargetOf(issue.path));
    expect(targets.some((t) => t?.kind === 'node' && t.id === 'read')).toBe(true);
    expect(targets.some((t) => t?.kind === 'edge')).toBe(true);
  });
});

describe('the simulation as the graph shows it', () => {
  it('turns the path of the daemon into states of nodes and edges taken', () => {
    const view = simulationOf({
      ok: true,
      mode: 'fake_agent',
      workflow: { id: 'w', version: '1.0.0' },
      status: 'failed',
      ended: 'failed',
      inputs: {},
      path: [
        {
          node: 'read',
          step: 'fetch_pr',
          role: null,
          output: {},
          effects: [],
          via: 'edge',
          to: 'ask',
        },
        {
          node: 'ask',
          step: 'approval',
          role: null,
          output: {},
          effects: [],
          via: 'step_failed',
          to: 'failed',
        },
      ],
      counts: {},
      warnings: [],
    });
    expect(view.states).toEqual({ read: 'ok', ask: 'fail' });
    expect(view.edges).toEqual(['read>ask']);
    expect(view.status).toBe('failed');
  });
});
