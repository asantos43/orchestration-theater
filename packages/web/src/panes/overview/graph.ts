// SPDX-License-Identifier: MPL-2.0
import type { DemandRow } from '@otheater/client';

/*
 * The layout of the demand graph of the Overview (P8 of docs/32). Pure: no React, no xyflow, so the
 * test can check where each demand lands. The mockup draws the graph from the left (the demands
 * with no dependency) to the right (the ones that wait for the rest); [proposta] each demand sits
 * one column after its latest dependency, and the columns are centered on each other.
 */

/** The size of a node and the gaps, in pixels (the mockup's boxes are 140 by 50, 50 apart). */
export const GRAPH_NODE = { width: 150, height: 50, gapX: 50, gapY: 20 } as const;

/** The look of a node: the classes `n-ok`, `n-run`, `n-wait`, `n-q` of the mockup, and `n-fail`. */
export type GraphNodeTone = 'ok' | 'run' | 'wait' | 'q' | 'fail';

export interface GraphNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** The column, from 0. */
  readonly column: number;
  readonly tone: GraphNodeTone;
}

export interface GraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

export interface DemandGraph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

/**
 * The tone of a demand: done, running (or in review), failed (failed, blocked, cancelled), waiting
 * for a dependency, or only queued.
 */
export function toneOf(row: Pick<DemandRow, 'state' | 'pendingDeps'>): GraphNodeTone {
  switch (row.state) {
    case 'approved':
      return 'ok';
    case 'running':
    case 'in_review':
      return 'run';
    case 'failed':
    case 'blocked':
    case 'cancelled':
      return 'fail';
    case 'pending':
    case 'ready':
      return row.pendingDeps.length > 0 ? 'wait' : 'q';
  }
}

/** The column of each demand: 0 with no dependency, else one after the latest one. A cycle or an unknown id does not loop. */
function columns(rows: readonly DemandRow[]): Map<string, number> {
  const known = new Set(rows.map((row) => row.id));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const result = new Map<string, number>();
  const walking = new Set<string>();
  const columnOf = (id: string): number => {
    const done = result.get(id);
    if (done !== undefined) return done;
    if (walking.has(id)) return 0;
    walking.add(id);
    const deps = (byId.get(id)?.dependsOn ?? []).filter((dep) => known.has(dep) && dep !== id);
    const column = deps.length === 0 ? 0 : Math.max(...deps.map(columnOf)) + 1;
    walking.delete(id);
    result.set(id, column);
    return column;
  };
  for (const row of rows) columnOf(row.id);
  return result;
}

export function demandGraph(rows: readonly DemandRow[]): DemandGraph {
  const column = columns(rows);
  const perColumn = new Map<number, DemandRow[]>();
  for (const row of rows) {
    const at = column.get(row.id) ?? 0;
    perColumn.set(at, [...(perColumn.get(at) ?? []), row]);
  }
  const tallest = Math.max(0, ...[...perColumn.values()].map((list) => list.length));
  const step = GRAPH_NODE.height + GRAPH_NODE.gapY;
  const nodes: GraphNode[] = [];
  for (const [at, list] of perColumn) {
    const top = ((tallest - list.length) * step) / 2;
    list.forEach((row, index) => {
      nodes.push({
        id: row.id,
        column: at,
        x: at * (GRAPH_NODE.width + GRAPH_NODE.gapX),
        y: top + index * step,
        tone: toneOf(row),
      });
    });
  }
  const known = new Set(rows.map((row) => row.id));
  const edges = rows.flatMap((row) =>
    row.dependsOn
      .filter((dep) => known.has(dep) && dep !== row.id)
      .map((dep): GraphEdge => ({ id: `${dep}->${row.id}`, from: dep, to: row.id })),
  );
  return { nodes: nodes.sort((a, b) => a.column - b.column || a.y - b.y), edges };
}
