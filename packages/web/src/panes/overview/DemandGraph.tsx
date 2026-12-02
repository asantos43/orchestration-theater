// SPDX-License-Identifier: MPL-2.0
import type { TFunction } from 'i18next';
import type { DemandRow } from '@otheater/client';
import { Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { GRAPH_NODE, demandGraph, type GraphNodeTone } from './graph.js';

/*
 * The demand graph of the Overview, drawn with xyflow (`@xyflow/react`, MIT) in the look of the
 * mockup's boxes. It is read only: nothing is dragged, connected or selected. The layout is the
 * pure `demandGraph`; this file gives each box its text and the library its options.
 */

interface DemandNodeData extends Record<string, unknown> {
  readonly title: string;
  readonly sub: string;
  readonly tone: GraphNodeTone;
}

type DemandNode = Node<DemandNodeData, 'demand'>;

function DemandNodeView(props: NodeProps<DemandNode>) {
  const { title, sub, tone } = props.data;
  return (
    <div className={`dnode n-${tone}`} title={`${title} · ${sub}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <b>{title}</b>
      <small>{sub}</small>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

// Outside the component: xyflow wants the same object on every render.
const NODE_TYPES = { demand: DemandNodeView };
const FIT_VIEW = { padding: 0.08, maxZoom: 1 };
const PRO_OPTIONS = { hideAttribution: false };
/** The room the graph gets: its height plus the margins, kept between these bounds (pixels). */
const MIN_HEIGHT = 150;
const MAX_HEIGHT = 340;

function stateText(row: DemandRow, t: TFunction) {
  if (row.pendingDeps.length > 0 && (row.state === 'pending' || row.state === 'ready')) {
    return t('overview.dag.waitsFor', { deps: row.pendingDeps.join(', ') });
  }
  if (row.waiting) return t('overview.dag.waitingExecutor');
  if (row.state === 'pending' || row.state === 'ready') return t('overview.dag.queued');
  return t(`overview.demands.state.${row.state}`);
}

export function DemandGraph(props: { readonly rows: readonly DemandRow[] }) {
  const { t } = useTranslation();
  const { nodes, edges, height } = useMemo(() => {
    const graph = demandGraph(props.rows);
    const byId = new Map(props.rows.map((row) => [row.id, row]));
    const toneOf = new Map(graph.nodes.map((node) => [node.id, node.tone]));
    const flowNodes: DemandNode[] = graph.nodes.map((node) => {
      const row = byId.get(node.id);
      return {
        id: node.id,
        type: 'demand',
        position: { x: node.x, y: node.y },
        width: GRAPH_NODE.width,
        height: GRAPH_NODE.height,
        draggable: false,
        selectable: false,
        connectable: false,
        data: {
          title: row === undefined ? node.id : `${row.id} · ${row.title}`,
          sub: row === undefined ? '' : stateText(row, t),
          tone: node.tone,
        },
      };
    });
    const flowEdges: Edge[] = graph.edges.map((edge) => {
      const tone = toneOf.get(edge.to);
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        type: 'smoothstep',
        selectable: false,
        focusable: false,
        className: tone === 'run' ? 'e-run' : tone === 'ok' ? 'e-ok' : '',
      };
    });
    const bottom = Math.max(0, ...graph.nodes.map((node) => node.y + GRAPH_NODE.height));
    return {
      nodes: flowNodes,
      edges: flowEdges,
      height: Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, bottom + 40)),
    };
  }, [props.rows, t]);

  return (
    <div className="dag-flow" style={{ height: `${String(height)}px` }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={FIT_VIEW}
        minZoom={0.3}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        proOptions={PRO_OPTIONS}
        aria-label={t('overview.dag.label')}
      />
    </div>
  );
}
