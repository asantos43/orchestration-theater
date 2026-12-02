// SPDX-License-Identifier: MPL-2.0
import type { DemandRow } from '@otheater/client';
import { describe, expect, it } from 'vitest';
import { GRAPH_NODE, demandGraph, toneOf } from './graph.js';

function row(
  id: string,
  state: DemandRow['state'],
  dependsOn: readonly string[] = [],
  pendingDeps: readonly string[] = [],
): DemandRow {
  return { id, title: `Demand ${id}`, state, dependsOn, pendingDeps, waiting: false };
}

describe('the layout of the demand graph', () => {
  it('puts each demand one column after its latest dependency', () => {
    const graph = demandGraph([
      row('D1', 'approved'),
      row('D2', 'running', ['D1']),
      row('D3', 'pending', ['D1', 'D2'], ['D2']),
    ]);
    const column = Object.fromEntries(graph.nodes.map((node) => [node.id, node.column]));
    expect(column).toEqual({ D1: 0, D2: 1, D3: 2 });
    const d3 = graph.nodes.find((node) => node.id === 'D3');
    expect(d3?.x).toBe(2 * (GRAPH_NODE.width + GRAPH_NODE.gapX));
  });

  it('draws one edge per known dependency and ignores an unknown id or itself', () => {
    const graph = demandGraph([row('D1', 'approved', ['D1', 'D9']), row('D2', 'pending', ['D1'])]);
    expect(graph.edges).toEqual([{ id: 'D1->D2', from: 'D1', to: 'D2' }]);
  });

  it('centers the shorter columns on the tallest one', () => {
    const graph = demandGraph([
      row('D1', 'approved'),
      row('D2', 'approved'),
      row('D3', 'pending', ['D1', 'D2'], []),
    ]);
    const step = GRAPH_NODE.height + GRAPH_NODE.gapY;
    const ys = Object.fromEntries(graph.nodes.map((node) => [node.id, node.y]));
    expect(ys.D1).toBe(0);
    expect(ys.D2).toBe(step);
    expect(ys.D3).toBe(step / 2);
  });

  it('does not loop on a cycle', () => {
    const graph = demandGraph([row('A', 'pending', ['B']), row('B', 'pending', ['A'])]);
    expect(graph.nodes).toHaveLength(2);
  });

  it('is empty for no demand', () => {
    expect(demandGraph([])).toEqual({ nodes: [], edges: [] });
  });
});

describe('the tone of a demand', () => {
  it('follows the state and the dependencies', () => {
    expect(toneOf({ state: 'approved', pendingDeps: [] })).toBe('ok');
    expect(toneOf({ state: 'running', pendingDeps: [] })).toBe('run');
    expect(toneOf({ state: 'in_review', pendingDeps: [] })).toBe('run');
    expect(toneOf({ state: 'failed', pendingDeps: [] })).toBe('fail');
    expect(toneOf({ state: 'blocked', pendingDeps: [] })).toBe('fail');
    expect(toneOf({ state: 'cancelled', pendingDeps: [] })).toBe('fail');
    expect(toneOf({ state: 'pending', pendingDeps: ['D1'] })).toBe('wait');
    expect(toneOf({ state: 'ready', pendingDeps: [] })).toBe('q');
  });
});
