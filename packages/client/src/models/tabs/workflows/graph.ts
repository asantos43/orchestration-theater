// SPDX-License-Identifier: MPL-2.0
import type { SimulateWorkflowResult } from '@otheater/protocol';
import {
  AGENT_STEP_TYPES,
  BRIDGE_STEP_TYPES,
  BUILTIN_STEP_TYPES,
  BUNDLE_AUTHOR_STEP_TYPES,
  CODE_HOST_STEP_TYPES,
  GENERIC_STEP_TYPES,
  PLAY_STEP_TYPES,
  TASK_STEP_TYPES,
  TERMINALS,
  isTerminal,
  normalizeEdge,
  parseWorkflowYaml,
  type EdgeObject,
  type StepTypeSpec,
} from '@otheater/workflows';
import {
  Scalar,
  YAMLMap,
  YAMLSeq,
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  visit,
  type Document,
  type Node,
} from 'yaml';
import { z } from 'zod';

/**
 * The graph of a workflow as the editors draw it (P15b of Phase 12, N393 and N398): the nodes and
 * the edges read from the YAML, the edits of the graph written back into the YAML text, and the
 * automatic layout. The pure part of the tab Workflows that the web uses; no DOM and no React here.
 *
 * The YAML is the source (N399). An edit of the graph changes the `yaml` Document in place and
 * prints it again, so comments, the order of the keys and the style of the items the edit does not
 * touch stay as they were; only the nodes and the edges are ever written. What an edit cannot keep
 * (the comment of an item that was removed, for one) is reported in `lost`, and the editor warns
 * about it before saving and offers to undo the conversion. [proposta]
 * The position of a node is never written: the layout is computed from the graph. [proposta]
 */

// ---- The graph -------------------------------------------------------------------------------

export interface GraphNode {
  readonly id: string;
  readonly step: string;
  readonly role?: string | undefined;
  readonly description?: string | undefined;
  readonly params: Readonly<Record<string, unknown>>;
}

export interface GraphEdge {
  /** The place of the edge in the list `edges` of the text (0-based). */
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly when?: string | undefined;
  readonly limit?: string | undefined;
  readonly onLimit?: string | undefined;
}

export interface WorkflowGraph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  /** The `start` of the text, when it names one. */
  readonly start?: string | undefined;
}

export interface GraphIssue {
  readonly message: string;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

export type GraphRead =
  | {
      readonly ok: true;
      readonly graph: WorkflowGraph;
      /**
       * Whether the graph may be edited. When it may not, `why` says it: an edit would have to
       * rewrite more than the nodes and the edges, or the text is not in a shape the graph understands.
       */
      readonly editable: boolean;
      readonly why?: 'alias' | 'shape' | 'edge' | undefined;
      /** The comments inside `nodes` and `edges`: what an edit of the graph may take away. */
      readonly comments: number;
    }
  | { readonly ok: false; readonly errors: readonly GraphIssue[] };

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Counts the comments of the Document that sit inside the node or the list given. */
function commentsIn(root: Node): number {
  let found = 0;
  visit(root, {
    Node: (_key, node) => {
      const n = node as { comment?: string | null; commentBefore?: string | null };
      if (typeof n.comment === 'string' && n.comment !== '') found += 1;
      if (typeof n.commentBefore === 'string' && n.commentBefore !== '') found += 1;
    },
  });
  return found;
}

function hasAlias(root: Node): boolean {
  let found = false;
  visit(root, {
    Alias: () => {
      found = true;
      return visit.BREAK;
    },
    Node: (_key, node) => {
      const anchor = (node as { anchor?: string }).anchor;
      if (typeof anchor === 'string' && anchor !== '') {
        found = true;
        return visit.BREAK;
      }
      return undefined;
    },
  });
  return found;
}

/**
 * Reads the graph from the YAML text. It is lenient on purpose: a definition the validator does not
 * accept yet (a node without a step, an edge to a node that is not there) still draws, so the editor
 * can show the problem on the graph. Only a text that is not YAML, or whose `nodes` and `edges` are not
 * a map and a list, has no graph.
 */
export function readWorkflowGraph(text: string): GraphRead {
  const parsed = parseWorkflowYaml(text);
  if (!parsed.ok) {
    return {
      ok: false,
      errors: parsed.errors.map((error) => ({
        message: error.message,
        line: error.position?.line,
        column: error.position?.column,
      })),
    };
  }
  const root = recordOf(parsed.value);
  const rawNodes = recordOf(root?.nodes);
  const rawEdges = root?.edges;
  if (root === undefined || rawNodes === undefined) {
    return { ok: false, errors: [{ message: 'nodes is not a map of nodes' }] };
  }
  const edgeList: unknown[] = Array.isArray(rawEdges) ? rawEdges : [];
  const nodes: GraphNode[] = Object.entries(rawNodes).map(([id, raw]) => {
    const node = recordOf(raw);
    return {
      id,
      step: textOf(node?.step) ?? '',
      role: textOf(node?.role),
      description: textOf(node?.description),
      params: recordOf(node?.params) ?? {},
    };
  });
  let bad = false;
  const edges: GraphEdge[] = [];
  for (const [index, raw] of edgeList.entries()) {
    const normal = normalizeEdge(raw);
    if (!normal.ok) {
      bad = true;
      continue;
    }
    edges.push({
      index,
      from: normal.edge.from,
      to: normal.edge.to,
      when: normal.edge.when,
      limit: normal.edge.limit,
      onLimit: normal.edge.on_limit,
    });
  }
  const doc = parsed.document;
  const nodesNode = doc.get('nodes', true);
  const edgesNode = doc.get('edges', true);
  let editable = true;
  let why: 'alias' | 'shape' | 'edge' | undefined;
  if (!isMap(nodesNode) || !isSeq(edgesNode)) {
    editable = false;
    why = 'shape';
  } else if (hasAlias(nodesNode) || hasAlias(edgesNode)) {
    editable = false;
    why = 'alias';
  } else if (bad) {
    editable = false;
    why = 'edge';
  }
  const comments =
    (isMap(nodesNode) ? commentsIn(nodesNode) : 0) + (isSeq(edgesNode) ? commentsIn(edgesNode) : 0);
  return {
    ok: true,
    graph: { nodes, edges, start: textOf(root.start) },
    editable,
    why,
    comments,
  };
}

/** The first node: `start`, else the first node nobody points to, else the first one. */
export function entryOf(graph: WorkflowGraph): string | undefined {
  if (graph.start !== undefined && graph.nodes.some((n) => n.id === graph.start))
    return graph.start;
  const free = graph.nodes.find((n) => !graph.edges.some((e) => e.to === n.id));
  return free?.id ?? graph.nodes[0]?.id;
}

/**
 * The main path: from the entry, the first edge of each node, until an end or a node already seen.
 * It is what the simulation of the editor walks. [proposta]
 */
export function mainPath(graph: WorkflowGraph): readonly string[] {
  const start = entryOf(graph);
  if (start === undefined) return [];
  const path = [start];
  const seen = new Set(path);
  let current = start;
  for (;;) {
    const next = graph.edges.find(
      (e) => e.from === current && (isTerminal(e.to) || graph.nodes.some((n) => n.id === e.to)),
    );
    if (next === undefined) break;
    path.push(next.to);
    if (isTerminal(next.to) || seen.has(next.to)) break;
    seen.add(next.to);
    current = next.to;
  }
  return path;
}

// ---- The layout ------------------------------------------------------------------------------

/** The sizes of the mockup (`wGeo`): a node is 148x48, an end 96x30, 46 between columns, 22 between rows. */
export const NODE_W = 148;
export const NODE_H = 48;
export const END_W = 96;
export const END_H = 30;
const GAP_X = 46;
const GAP_Y = 22;
const PAD = 14;
const LANE = 10;

export interface LayoutBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly terminal: boolean;
}

export interface LayoutEdge {
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly when?: string | undefined;
  /** The SVG path, a curve; a back edge and one that skips a column run under the nodes, in a lane. */
  readonly d: string;
  /** Where the marker of the condition goes. */
  readonly mx: number;
  readonly my: number;
  readonly back: boolean;
}

export interface GraphLayout {
  readonly ids: readonly string[];
  readonly boxes: Readonly<Record<string, LayoutBox>>;
  readonly edges: readonly LayoutEdge[];
  readonly width: number;
  readonly height: number;
}

interface IndexedEdge {
  readonly e: GraphEdge;
  readonly i: number;
}

/** The edges that close a loop: the ones the depth-first walk meets while their target is still open. */
function backEdgesOf(ids: readonly string[], list: readonly IndexedEdge[]): Set<number> {
  const out: Record<string, IndexedEdge[]> = {};
  for (const id of ids) out[id] = [];
  for (const o of list) out[o.e.from]?.push(o);
  const color: Record<string, number> = {};
  const back = new Set<number>();
  const walk = (id: string): void => {
    color[id] = 1;
    for (const o of out[id] ?? []) {
      const next = o.e.to;
      if (color[next] === 1) back.add(o.i);
      else if (color[next] === undefined) walk(next);
    }
    color[id] = 2;
  };
  const roots = ids.filter((id) => !list.some((o) => o.e.to === id));
  for (const id of [...roots, ...ids]) if (color[id] === undefined) walk(id);
  return back;
}

const round = (n: number): number => Math.round(n * 10) / 10;

/**
 * The automatic layered layout, ported from the mockup (`wGeo`): the columns are the longest path
 * from the entries without the back edges, the rows inside a column follow the mean row of the
 * parents, and the edges that go back or skip a column take a lane under the graph. [proposta]
 */
export function layoutGraph(graph: WorkflowGraph): GraphLayout {
  const ids = graph.nodes.map((n) => n.id);
  for (const e of graph.edges) {
    for (const id of [e.from, e.to]) if (isTerminal(id) && !ids.includes(id)) ids.push(id);
  }
  const list: IndexedEdge[] = graph.edges
    .map((e) => ({ e, i: e.index }))
    .filter((o) => ids.includes(o.e.from) && ids.includes(o.e.to) && !isTerminal(o.e.from));
  const back = backEdgesOf(ids, list);
  const layer: Record<string, number> = {};
  for (const id of ids) layer[id] = 0;
  const passes = ids.length;
  for (let pass = 0; pass < passes; pass += 1) {
    for (const o of list) {
      if (back.has(o.i)) continue;
      const from = layer[o.e.from] ?? 0;
      if ((layer[o.e.to] ?? 0) < from + 1) layer[o.e.to] = from + 1;
    }
  }
  const count = Math.max(0, ...ids.map((id) => layer[id] ?? 0)) + 1;
  const cols: string[][] = Array.from({ length: count }, () => []);
  for (const id of ids) cols[layer[id] ?? 0]?.push(id);
  for (let c = 1; c < count; c += 1) {
    const index: Record<string, number> = {};
    (cols[c - 1] ?? []).forEach((id, i) => {
      index[id] = i;
    });
    const mean = (id: string): number => {
      const parents = list.filter(
        (o) => o.e.to === id && !back.has(o.i) && layer[o.e.from] === c - 1,
      );
      if (parents.length === 0) return 99;
      return parents.reduce((sum, o) => sum + (index[o.e.from] ?? 0), 0) / parents.length;
    };
    cols[c] = (cols[c] ?? [])
      .map((id, i) => ({ id, m: mean(id), i }))
      .sort((a, b) => a.m - b.m || a.i - b.i)
      .map((o) => o.id);
  }
  const slot = NODE_H + GAP_Y;
  const rows = Math.max(1, ...cols.map((c) => c.length));
  const tall = rows * slot - GAP_Y;
  const boxes: Record<string, LayoutBox> = {};
  cols.forEach((col, ci) => {
    const h = col.length * slot - GAP_Y;
    const y0 = PAD + (tall - h) / 2;
    col.forEach((id, i) => {
      const terminal = isTerminal(id);
      const hh = terminal ? END_H : NODE_H;
      boxes[id] = {
        x: PAD + ci * (NODE_W + GAP_X),
        y: y0 + i * slot + (NODE_H - hh) / 2,
        w: terminal ? END_W : NODE_W,
        h: hh,
        terminal,
      };
    });
  });
  const boxOf = (id: string): LayoutBox => {
    const found = boxes[id];
    if (found === undefined) throw new Error(`No box for the node ${id}`);
    return found;
  };
  const lane: Record<number, number> = {};
  let lanes = 0;
  for (const o of list) {
    if (back.has(o.i) || (layer[o.e.to] ?? 0) - (layer[o.e.from] ?? 0) > 1) lane[o.i] = lanes++;
  }
  const yb0 = PAD + tall + 16;
  const edges: LayoutEdge[] = list.map((o) => {
    const a = boxOf(o.e.from);
    const b = boxOf(o.e.to);
    const base = { index: o.i, from: o.e.from, to: o.e.to, when: o.e.when };
    if (back.has(o.i)) {
      const sx = a.x + a.w / 2;
      const sy = a.y + a.h;
      const dx = b.x + b.w / 2;
      const dy = b.y + b.h;
      const yb = yb0 + (lane[o.i] ?? 0) * LANE;
      const c = sy + (yb - sy) * 1.333;
      return {
        ...base,
        d: `M${String(round(sx))} ${String(round(sy))} C${String(round(sx))} ${String(round(c))},${String(round(dx))} ${String(round(c))},${String(round(dx))} ${String(round(dy + 1))}`,
        mx: (sx + dx) / 2,
        my: yb,
        back: true,
      };
    }
    const x1 = a.x + a.w;
    const y1 = a.y + a.h / 2;
    const x2 = b.x;
    const y2 = b.y + b.h / 2;
    if (lane[o.i] !== undefined) {
      const yb = yb0 + (lane[o.i] ?? 0) * LANE;
      return {
        ...base,
        d: `M${String(round(x1))} ${String(round(y1))} C${String(round(x1 + 26))} ${String(round(y1))},${String(round(x1 + 26))} ${String(round(yb))},${String(round(x1 + 52))} ${String(round(yb))} L${String(round(x2 - 52))} ${String(round(yb))} C${String(round(x2 - 26))} ${String(round(yb))},${String(round(x2 - 26))} ${String(round(y2))},${String(round(x2 - 1))} ${String(round(y2))}`,
        mx: (x1 + x2) / 2,
        my: yb,
        back: false,
      };
    }
    const dx = (x2 - x1) / 2;
    return {
      ...base,
      d: `M${String(round(x1))} ${String(round(y1))} C${String(round(x1 + dx))} ${String(round(y1))},${String(round(x2 - dx))} ${String(round(y2))},${String(round(x2 - 1))} ${String(round(y2))}`,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
      back: false,
    };
  });
  return {
    ids,
    boxes,
    edges,
    width: PAD * 2 + count * NODE_W + (count - 1) * GAP_X,
    height: lanes > 0 ? yb0 + lanes * LANE + PAD : PAD * 2 + tall,
  };
}

// ---- The edits -------------------------------------------------------------------------------

export type GraphEditRefusal =
  'read_only' | 'missing' | 'exists' | 'invalid_id' | 'self' | 'terminal_source' | 'unknown_target';

export type GraphEdit =
  | {
      readonly ok: true;
      readonly text: string;
      /** The comments of the text that the edit took away (one entry for each). */
      readonly lost: readonly string[];
      /** The id of the node the edit made or renamed, or the index of the edge it made. */
      readonly id?: string | undefined;
      readonly index?: number | undefined;
    }
  | { readonly ok: false; readonly reason: GraphEditRefusal };

const NODE_ID = /^[a-z][a-z0-9_]{0,63}$/;

interface Open {
  readonly doc: Document;
  readonly nodes: YAMLMap;
  readonly edges: YAMLSeq;
}

function open(text: string): Open | undefined {
  const read = readWorkflowGraph(text);
  if (!read.ok || !read.editable) return undefined;
  const doc = parseDocument(text, { uniqueKeys: true, schema: 'core', prettyErrors: false });
  const nodes = doc.get('nodes', true);
  const edges = doc.get('edges', true);
  if (!isMap(nodes) || !isSeq(edges)) return undefined;
  return { doc, nodes, edges };
}

/** Every comment of a text, one by line, trimmed: what the comparison of two texts looks at. */
export function commentsOf(text: string): string[] {
  const doc = parseDocument(text, { schema: 'core', prettyErrors: false });
  const found: string[] = [];
  const take = (comment: string | null | undefined): void => {
    if (typeof comment !== 'string') return;
    for (const line of comment.split('\n')) {
      const trimmed = line.trim();
      if (trimmed !== '') found.push(trimmed);
    }
  };
  take(doc.commentBefore);
  take(doc.comment);
  visit(doc, {
    Node: (_key, node) => {
      const n = node as { comment?: string | null; commentBefore?: string | null };
      take(n.commentBefore);
      take(n.comment);
    },
  });
  return found;
}

/** The comments of `before` that `after` no longer has (a comment that appears twice counts twice). */
export function lostComments(before: string, after: string): string[] {
  const rest = commentsOf(after);
  const lost: string[] = [];
  for (const comment of commentsOf(before)) {
    const at = rest.indexOf(comment);
    if (at < 0) lost.push(comment);
    else rest.splice(at, 1);
  }
  return lost;
}

function finish(before: string, doc: Document, extra: Partial<GraphEdit> = {}): GraphEdit {
  const text = doc.toString({ lineWidth: 0, doubleQuotedAsJSON: true });
  return { ok: true, text, lost: lostComments(before, text), ...extra } as GraphEdit;
}

const composeEdge = (from: string, to: string, when: string | undefined): string =>
  `${from} -> ${to}${when === undefined || when === '' ? '' : ` when ${when}`}`;

function edgeAt(open_: Open, index: number): EdgeObject | undefined {
  const item = open_.edges.items[index];
  if (item === undefined) return undefined;
  const raw: unknown = isScalar(item) ? item.value : (item as YAMLMap).toJS(open_.doc);
  const normal = normalizeEdge(raw);
  return normal.ok ? normal.edge : undefined;
}

/** Writes `next` over the edge at `index`, in the form the edge already has. */
function writeEdge(open_: Open, index: number, next: EdgeObject): void {
  const item = open_.edges.items[index];
  if (isScalar(item)) {
    item.value = composeEdge(next.from, next.to, next.when);
    return;
  }
  if (!isMap(item)) return;
  const only = item.items.length === 1 ? item.items[0] : undefined;
  const key = only !== undefined && isScalar(only.key) ? only.key.value : undefined;
  if (only !== undefined && typeof key === 'string' && /\swhen\s*$/.test(key)) {
    // `{ "a -> b when": condition }`
    if (next.when === undefined || next.when === '') {
      const plain = open_.doc.createNode(composeEdge(next.from, next.to, undefined));
      const taken = item as { comment?: string | null; commentBefore?: string | null };
      (plain as { comment?: string | null }).comment = taken.comment ?? null;
      (plain as { commentBefore?: string | null }).commentBefore = taken.commentBefore ?? null;
      open_.edges.items[index] = plain;
    } else {
      (only.key as Scalar).value = `${next.from} -> ${next.to} when`;
      only.value = open_.doc.createNode(next.when);
    }
    return;
  }
  item.set('from', next.from);
  item.set('to', next.to);
  if (next.when === undefined || next.when === '') item.delete('when');
  else item.set('when', next.when);
}

/** A free id for a node of this step type: `agent`, `agent2`, `agent3`... */
export function freeNodeId(graph: WorkflowGraph, base: string): string {
  const root = base.replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, 'n');
  const taken = new Set(graph.nodes.map((n) => n.id));
  let id = root;
  for (let n = 2; taken.has(id); n += 1) id = `${root}${String(n)}`;
  return id;
}

export interface NewNode {
  readonly step: string;
  readonly role?: string | undefined;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

/** Adds a node at the end of `nodes`. The id is free (from the step type) unless one is given. */
export function addNode(text: string, node: NewNode, wanted?: string): GraphEdit {
  const o = open(text);
  const read = readWorkflowGraph(text);
  if (o === undefined || !read.ok) return { ok: false, reason: 'read_only' };
  const id = wanted ?? freeNodeId(read.graph, node.step);
  if (!NODE_ID.test(id) || isTerminal(id)) return { ok: false, reason: 'invalid_id' };
  if (o.nodes.has(id)) return { ok: false, reason: 'exists' };
  const body: Record<string, unknown> = { step: node.step };
  if (node.role !== undefined && node.role !== '') body.role = node.role;
  if (node.params !== undefined && Object.keys(node.params).length > 0) body.params = node.params;
  o.nodes.set(id, o.doc.createNode(body));
  return finish(text, o.doc, { id });
}

/** Removes a node, the edges that touch it, and the `start` that names it. */
export function removeNode(text: string, id: string): GraphEdit {
  const o = open(text);
  if (o === undefined) return { ok: false, reason: 'read_only' };
  if (!o.nodes.has(id)) return { ok: false, reason: 'missing' };
  for (let i = o.edges.items.length - 1; i >= 0; i -= 1) {
    const edge = edgeAt(o, i);
    if (edge !== undefined && (edge.from === id || edge.to === id)) o.edges.delete(i);
  }
  o.nodes.delete(id);
  if (o.doc.get('start') === id) o.doc.delete('start');
  return finish(text, o.doc);
}

/**
 * Renames a node: its key, the edges that name it, the `start`, and the `nodes.<id>` references of
 * the texts of the nodes and the edges (`${nodes.review.summary}`). [proposta]
 */
export function renameNode(text: string, from: string, to: string): GraphEdit {
  const o = open(text);
  if (o === undefined) return { ok: false, reason: 'read_only' };
  if (!o.nodes.has(from)) return { ok: false, reason: 'missing' };
  if (from === to) return finish(text, o.doc, { id: to });
  if (!NODE_ID.test(to) || isTerminal(to)) return { ok: false, reason: 'invalid_id' };
  if (o.nodes.has(to)) return { ok: false, reason: 'exists' };
  const pair = o.nodes.items.find((p) => isScalar(p.key) && p.key.value === from);
  if (pair === undefined || !isScalar(pair.key)) return { ok: false, reason: 'missing' };
  pair.key.value = to;
  for (let i = 0; i < o.edges.items.length; i += 1) {
    const edge = edgeAt(o, i);
    if (edge === undefined || (edge.from !== from && edge.to !== from)) continue;
    writeEdge(o, i, {
      ...edge,
      from: edge.from === from ? to : edge.from,
      to: edge.to === from ? to : edge.to,
    });
  }
  const startNode = o.doc.get('start', true);
  if (isScalar(startNode) && startNode.value === from) startNode.value = to;
  const reference = new RegExp(`\\bnodes\\.${from}(?![a-z0-9_])`, 'g');
  for (const root of [o.nodes, o.edges]) {
    visit(root, {
      Scalar: (_key, scalar) => {
        if (typeof scalar.value === 'string' && reference.test(scalar.value)) {
          reference.lastIndex = 0;
          scalar.value = scalar.value.replace(reference, `nodes.${to}`);
        }
        reference.lastIndex = 0;
      },
    });
  }
  return finish(text, o.doc, { id: to });
}

function nodeMapOf(o: Open, id: string): YAMLMap | undefined {
  const node = o.nodes.get(id, true);
  return isMap(node) ? node : undefined;
}

/** Sets `step`, `role` or `description` of a node; an empty value takes the key out. */
export function setNodeField(
  text: string,
  id: string,
  field: 'step' | 'role' | 'description',
  value: string | undefined,
): GraphEdit {
  const o = open(text);
  if (o === undefined) return { ok: false, reason: 'read_only' };
  const node = nodeMapOf(o, id);
  if (node === undefined) return { ok: false, reason: 'missing' };
  if (value === undefined || value === '') node.delete(field);
  else {
    const current = node.get(field, true);
    if (isScalar(current)) current.value = value;
    else node.set(field, value);
  }
  return finish(text, o.doc, { id });
}

/** Sets one param of a node; `undefined` takes it out (and the `params` map with it, when it is the last). */
export function setNodeParam(text: string, id: string, name: string, value: unknown): GraphEdit {
  const o = open(text);
  if (o === undefined) return { ok: false, reason: 'read_only' };
  const node = nodeMapOf(o, id);
  if (node === undefined) return { ok: false, reason: 'missing' };
  const found = node.get('params', true);
  if (value === undefined) {
    if (isMap(found)) {
      found.delete(name);
      if (found.items.length === 0) node.delete('params');
    }
    return finish(text, o.doc, { id });
  }
  let params: YAMLMap;
  if (isMap(found)) params = found;
  else {
    params = new YAMLMap();
    node.set('params', params);
  }
  const current = params.get(name, true);
  if (
    isScalar(current) &&
    (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
  ) {
    current.value = value;
  } else {
    params.set(name, o.doc.createNode(value));
  }
  return finish(text, o.doc, { id });
}

/** Adds the edge `from -> to` (with its condition, when it has one) at the end of `edges`. */
export function addEdge(text: string, from: string, to: string, when?: string): GraphEdit {
  const o = open(text);
  const read = readWorkflowGraph(text);
  if (o === undefined || !read.ok) return { ok: false, reason: 'read_only' };
  if (from === to) return { ok: false, reason: 'self' };
  if (isTerminal(from)) return { ok: false, reason: 'terminal_source' };
  const known = new Set(read.graph.nodes.map((n) => n.id));
  if (!known.has(from) || (!known.has(to) && !isTerminal(to))) {
    return { ok: false, reason: 'unknown_target' };
  }
  if (read.graph.edges.some((e) => e.from === from && e.to === to)) {
    return { ok: false, reason: 'exists' };
  }
  const index = o.edges.items.length;
  o.edges.add(o.doc.createNode(composeEdge(from, to, when?.trim())));
  return finish(text, o.doc, { index });
}

/** Removes the edge at `index` of `edges`. */
export function removeEdge(text: string, index: number): GraphEdit {
  const o = open(text);
  if (o === undefined) return { ok: false, reason: 'read_only' };
  if (index < 0 || index >= o.edges.items.length) return { ok: false, reason: 'missing' };
  o.edges.delete(index);
  return finish(text, o.doc);
}

/** Sets the condition of the edge at `index`; an empty one makes the edge always valid. */
export function setEdgeWhen(text: string, index: number, when: string): GraphEdit {
  const o = open(text);
  if (o === undefined) return { ok: false, reason: 'read_only' };
  const edge = edgeAt(o, index);
  if (edge === undefined) return { ok: false, reason: 'missing' };
  const next: EdgeObject = { ...edge };
  const trimmed = when.trim();
  if (trimmed === '') delete (next as { when?: string }).when;
  else (next as { when?: string }).when = trimmed;
  writeEdge(o, index, next);
  return finish(text, o.doc, { index });
}

// ---- The step types --------------------------------------------------------------------------

export type StepFieldKind = 'text' | 'area' | 'select' | 'number' | 'boolean' | 'json';

/** A param of a step type as a form field. */
export interface StepField {
  readonly name: string;
  readonly kind: StepFieldKind;
  readonly options?: readonly string[] | undefined;
  readonly required: boolean;
}

export interface StepInfo {
  readonly id: string;
  readonly description: string;
  /** `null`: the step uses no role. */
  readonly role: {
    readonly default?: string | undefined;
    readonly allowed: readonly string[] | 'registered';
    readonly required: boolean;
  } | null;
  readonly fields: readonly StepField[];
}

const AREA_FIELDS = new Set(['prompt', 'body', 'message', 'instructions', 'description', 'script']);

interface JsonSchemaNode {
  readonly type?: string | readonly string[];
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly required?: readonly string[];
  readonly anyOf?: readonly JsonSchemaNode[];
  readonly oneOf?: readonly JsonSchemaNode[];
  readonly maxLength?: number;
}

function fieldOf(name: string, schema: JsonSchemaNode, required: boolean): StepField {
  const options = (values: readonly unknown[] | undefined): string[] | undefined => {
    if (values === undefined || values.length === 0) return undefined;
    return values.every((v) => typeof v === 'string') ? (values as string[]) : undefined;
  };
  const listed = options(schema.enum);
  if (listed !== undefined) return { name, kind: 'select', options: listed, required };
  const members = schema.anyOf ?? schema.oneOf;
  if (members !== undefined) {
    const consts = options(members.map((m) => m.const));
    if (consts !== undefined && members.every((m) => m.const !== undefined)) {
      return { name, kind: 'select', options: consts, required };
    }
    const text = members.find((m) => m.type === 'string');
    if (text !== undefined && members.every((m) => m.type === 'string' || m.type === 'null')) {
      return fieldOf(name, text, required);
    }
    return { name, kind: 'json', required };
  }
  const type: string | undefined = typeof schema.type === 'string' ? schema.type : schema.type?.[0];
  if (type === 'string') {
    return {
      name,
      kind: AREA_FIELDS.has(name) || (schema.maxLength ?? 0) > 300 ? 'area' : 'text',
      required,
    };
  }
  if (type === 'number' || type === 'integer') return { name, kind: 'number', required };
  if (type === 'boolean') return { name, kind: 'boolean', required };
  return { name, kind: 'json', required };
}

/** The fields of the params of a step type, read from its schema. Empty when the schema has no shape to read. */
export function stepFieldsOf(spec: StepTypeSpec): readonly StepField[] {
  try {
    const schema = z.toJSONSchema(spec.params, {
      io: 'input',
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }) as JsonSchemaNode;
    const properties =
      schema.properties ?? schema.anyOf?.find((m) => m.properties !== undefined)?.properties;
    if (properties === undefined) return [];
    const required = new Set(schema.required ?? []);
    return Object.entries(properties).map(([name, property]) =>
      fieldOf(name, property, required.has(name)),
    );
  } catch {
    return [];
  }
}

export function stepInfoOf(spec: StepTypeSpec): StepInfo {
  return {
    id: spec.id,
    description: spec.description,
    role:
      spec.role === null
        ? null
        : {
            default: spec.role.default,
            allowed: spec.role.allowed === 'registered' ? 'registered' : [...spec.role.allowed],
            required: spec.role.required === true,
          },
    fields: stepFieldsOf(spec),
  };
}

/** The step types by id, as the forms of the editor read them. */
export function stepCatalog(
  registry: readonly StepTypeSpec[] = BUILTIN_STEP_TYPES,
): ReadonlyMap<string, StepInfo> {
  return new Map(registry.map((spec) => [spec.id, stepInfoOf(spec)]));
}

/** The params a new node of a step type starts with, so the node is a useful one. [proposta] */
export const STEP_DEFAULT_PARAMS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  notify: { message: 'Describe the notice for the Producer.' },
  review: { subject: 'plan' },
  deliver: { mode: 'pr' },
  wait_event: { timeout: '1h' },
  approval: { timeout: '24h', on_timeout: 'stop' },
  comment: { target: 'pr' },
  agent: { prompt: 'Describe the task of this agent.', timeout: '30m' },
  run_play: { from: 'issue', delivery: 'hold' },
  push_play: { play: 'work' },
};

/** A group of the palette: a title key and the step types of it. */
export interface PaletteGroup {
  readonly id: 'play' | 'generic' | 'code_host' | 'agent' | 'bundle_author' | 'task';
  readonly steps: readonly string[];
}

const ids = (list: readonly StepTypeSpec[]): string[] => list.map((s) => s.id);

/** The palette: every step type of the registry, in the groups the registry keeps. */
export function paletteOf(): readonly PaletteGroup[] {
  return [
    {
      id: 'play',
      steps: ids(PLAY_STEP_TYPES).filter((id) => id !== 'run_play' && id !== 'push_play'),
    },
    { id: 'generic', steps: ids(GENERIC_STEP_TYPES) },
    { id: 'code_host', steps: ids(CODE_HOST_STEP_TYPES) },
    {
      id: 'agent',
      steps: [
        ...ids(AGENT_STEP_TYPES),
        ...ids(PLAY_STEP_TYPES).filter((id) => id === 'run_play' || id === 'push_play'),
        ...ids(BRIDGE_STEP_TYPES),
      ],
    },
    { id: 'bundle_author', steps: ids(BUNDLE_AUTHOR_STEP_TYPES) },
    { id: 'task', steps: ids(TASK_STEP_TYPES) },
  ].filter((group) => group.steps.length > 0) as PaletteGroup[];
}

// ---- What the validator and the simulation say about the graph --------------------------------

export type IssueTarget =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'edge'; readonly index: number };

/** What an issue of the validator points at (`nodes.review.params`, `edges[3]`), when it is a node or an edge. */
export function issueTargetOf(path: string): IssueTarget | undefined {
  const node = /^nodes\.([a-z][a-z0-9_]*)/.exec(path);
  if (node?.[1] !== undefined) return { kind: 'node', id: node[1] };
  const edge = /^edges(?:\[|\.)(\d+)/.exec(path);
  if (edge?.[1] !== undefined) return { kind: 'edge', index: Number(edge[1]) };
  return undefined;
}

export type NodeState = 'pending' | 'running' | 'ok' | 'fail';

export interface SimulationView {
  /** The state of each node on the path. */
  readonly states: Readonly<Record<string, NodeState>>;
  /** The edges the walk took, as `from>to`. */
  readonly edges: readonly string[];
  readonly status: 'done' | 'cancelled' | 'failed' | 'truncated';
  readonly ended: string;
}

/** The answer of the daemon (`POST /v1/workflows/simulate`) as states of the nodes and the edges taken. */
export function simulationOf(
  result: Extract<SimulateWorkflowResult, { ok: true }>,
): SimulationView {
  const states: Record<string, NodeState> = {};
  const edges: string[] = [];
  for (const step of result.path) {
    states[step.node] = step.via === 'step_failed' || step.via === 'step_cancelled' ? 'fail' : 'ok';
    if (step.via === 'edge' || step.via === 'limit') edges.push(`${step.node}>${step.to}`);
  }
  return { states, edges, status: result.status, ended: result.ended };
}

/** The ends of a workflow, for the editors. */
export const WORKFLOW_ENDS: readonly string[] = TERMINALS;
