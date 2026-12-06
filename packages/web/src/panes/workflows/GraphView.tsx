// SPDX-License-Identifier: MPL-2.0
import type { GraphLayout, NodeState, WorkflowGraph } from '@otheater/client';
import type { WebWorkflowsGraphFitMode } from '@otheater/protocol';
import {
  type Connection,
  type Edge,
  type EdgeProps,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { type KeyboardEvent, type Ref, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { roleName } from '../../role-name.js';

/*
 * The graph of the tab Workflows, drawn by xyflow (`@xyflow/react`, MIT; the attribution it shows is
 * kept). The shapes, the colors and the sizes are the ones of the mockup: the nodes and the edges are
 * custom ones styled by `styles/workflows.css`. The positions come from the automatic layout of the
 * client (`layoutGraph`) and never from the person: a node is not draggable, an edge is ordered by the
 * layout. What the person does here is pick a node or an edge and connect two nodes. (P15b of Phase 12)
 */

export type GraphPick =
  { readonly t: 'n'; readonly id: string } | { readonly t: 'e'; readonly index: number };

/** What the walk of the simulation painted: the state of each node and the edges it took (`from>to`). */
export interface GraphSim {
  readonly states: Readonly<Record<string, NodeState>>;
  readonly edges: ReadonlySet<string>;
}

export interface GraphViewProps {
  readonly graph: WorkflowGraph;
  readonly layout: GraphLayout;
  /** The node the flow enters (it is marked in the properties, not here). */
  readonly pick: GraphPick | undefined;
  /** The node an edge is being made from ("Ligar a partir daqui"), when there is one. */
  readonly link: string | undefined;
  readonly editable: boolean;
  /** Nodes the validator found an error in, and a warning in, with the text of the problem. */
  readonly bad: ReadonlyMap<string, string>;
  readonly warn: ReadonlyMap<string, string>;
  /** Edges the validator found an error in. */
  readonly badEdges: ReadonlySet<number>;
  readonly sim: GraphSim | undefined;
  /** `web.workflows.graph_fit` (P21e): `mockup` draws at zoom 1 from the corner, `fit` shrinks to fit. */
  readonly fit: WebWorkflowsGraphFitMode;
  /** `web.workflows.graph_max_height` (P21e): the tallest the box grows, in pixels. */
  readonly maxHeight: number;
  readonly label: string;
  /** The box that holds the graph (the palette drops onto it). */
  readonly boxRef?: Ref<HTMLDivElement> | undefined;
  readonly over: boolean;
  readonly onPickNode: (id: string) => void;
  readonly onPickEdge: (index: number) => void;
  readonly onClear: () => void;
  readonly onLink: (from: string, to: string) => void;
  readonly onKey: (event: KeyboardEvent<HTMLDivElement>) => void;
}

interface Badge {
  readonly tone: 'ok' | 'run' | 'err' | 'warn';
  readonly glyph: string;
  readonly title: string;
}

interface WNodeData extends Record<string, unknown> {
  readonly title: string;
  readonly sub: string;
  readonly end: boolean;
  readonly cls: string;
  readonly badge: Badge | undefined;
  readonly connectable: boolean;
}

interface WEdgeData extends Record<string, unknown> {
  readonly d: string;
  readonly mx: number;
  readonly my: number;
  readonly when: string | undefined;
  readonly tone: 'n' | 's' | 'o' | 'b';
  readonly tip: string;
}

type WNodeType = Node<WNodeData, 'wnode'>;
type WEdgeType = Edge<WEdgeData, 'wedge'>;

function cut(text: string, size: number): string {
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
}

function WNode({ data }: NodeProps<WNodeType>) {
  return (
    <div className={data.cls}>
      {data.end ? null : (
        <Handle type="source" position={Position.Right} isConnectable={data.connectable} />
      )}
      <Handle type="target" position={Position.Left} isConnectable={data.connectable} />
      {/* SVG text at the mockup's offsets (12, 20 and 37 from the box): HTML text and SVG text land
          on different pixels with some system fonts (the Ubuntu runner of the CI), so the node draws its
          text the way the mockup does. */}
      <svg
        className="wtxt"
        role="img"
        aria-label={data.end ? data.title : `${data.title}, ${data.sub}`}
      >
        <text className="id" x={12} y={data.end ? 19 : 20}>
          {data.title}
        </text>
        {data.end ? null : (
          <text className="st" x={12} y={37}>
            {data.sub}
          </text>
        )}
      </svg>
      {data.badge === undefined ? null : (
        <span className={`bgd bg-${data.badge.tone}`} title={data.badge.title}>
          {data.badge.glyph}
        </span>
      )}
    </div>
  );
}

/** The path comes from the layout (`LayoutEdge.d`), in the coordinates of the nodes; the marker is the edge's own. */
function WEdge({ id, data }: EdgeProps<WEdgeType>) {
  if (data === undefined) return null;
  const mark = `mk-${id}`;
  const kind = data.tone === 'b' ? 'n' : data.tone;
  return (
    <g>
      <defs>
        <marker
          id={mark}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path className={`m-${kind}`} d="M0 0L10 5L0 10z" />
        </marker>
      </defs>
      <path className="hit" d={data.d} />
      <path
        className={`e${data.tone === 's' ? ' sel' : data.tone === 'o' ? ' ok' : data.tone === 'b' ? ' bad' : ''}`}
        d={data.d}
        markerEnd={`url(#${mark})`}
      />
      {data.when === undefined ? null : (
        <circle className="c" cx={data.mx} cy={data.my} r={4.5}>
          <title>{data.tip}</title>
        </circle>
      )}
    </g>
  );
}

const NODE_TYPES = { wnode: WNode };
const EDGE_TYPES = { wedge: WEdge };

/**
 * `graph_fit: mockup` (default): the mockup draws the graph at its natural size (scale 1), from the top
 * left corner of the box, and what does not fit is cut (the box scrolls there). So the view starts at
 * zoom 1, origin 0,0, and goes back there whenever the layout changes; the person can still pan and
 * zoom from that point.
 */
const HOME = { x: 0, y: 0, zoom: 1 } as const;

/** `graph_fit: fit`: the `fitView` of React Flow, shrinking the graph (never past 0.4) to fit the box. */
const FIT = { padding: 0.08, maxZoom: 1, minZoom: 0.4 } as const;

/** The height of the box: as tall as the graph (and the 2 px of its border), up to `maxHeight`. */
export function graphBoxHeight(layoutHeight: number, maxHeight: number): number {
  return Math.min(layoutHeight + 2, maxHeight);
}

function Home({ signature }: { readonly signature: string }) {
  const { setViewport } = useReactFlow();
  useEffect(() => {
    void setViewport(HOME);
  }, [setViewport, signature]);
  return null;
}

/** Fits the graph into the box again whenever the layout (or the box) changes. */
function Fit({ signature }: { readonly signature: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    void fitView(FIT);
  }, [fitView, signature]);
  return null;
}

function Flow(props: GraphViewProps) {
  const { t } = useTranslation();
  const { graph, layout, pick, link, editable, bad, warn, badEdges, sim } = props;

  const nodes = useMemo(() => {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    return layout.ids.map((id): WNodeType => {
      const box = layout.boxes[id];
      const node = byId.get(id);
      const end = box?.terminal === true || node === undefined;
      const state = sim?.states[id];
      const error = bad.get(id);
      const warning = warn.get(id);
      let badge: Badge | undefined;
      if (!end && state !== undefined && state !== 'pending') {
        badge =
          state === 'ok'
            ? { tone: 'ok', glyph: '✓', title: t('workflows.sim.done') }
            : state === 'running'
              ? { tone: 'run', glyph: '▶', title: t('workflows.sim.running') }
              : { tone: 'err', glyph: '✗', title: t('workflows.sim.failed') };
      } else if (!end && error !== undefined) badge = { tone: 'err', glyph: '!', title: error };
      else if (!end && warning !== undefined) badge = { tone: 'warn', glyph: '!', title: warning };
      const classes = ['wnode'];
      if (end) classes.push('n-end');
      else if (state === 'running') classes.push('n-run');
      else if (state === 'ok') classes.push('n-ok');
      else if (state === 'fail') classes.push('n-err');
      if (error !== undefined) classes.push('bad');
      if (pick?.t === 'n' && pick.id === id) classes.push('sel');
      if (link !== undefined && link !== id) classes.push('tgt');
      if (link === id) classes.push('lig');
      const w = box?.w ?? 0;
      const h = box?.h ?? 0;
      const role = node?.role === undefined ? '' : ` · ${roleName(t, node.role)}`;
      return {
        id,
        type: 'wnode',
        position: { x: box?.x ?? 0, y: box?.y ?? 0 },
        width: w,
        height: h,
        data: {
          title: cut(id, 19),
          sub: cut(`${node?.step ?? ''}${role}`, 24),
          end,
          cls: classes.join(' '),
          badge,
          connectable: editable && !end,
        },
        // Known from the layout, so the edges draw before the browser measures anything.
        handles: [
          { type: 'target', position: Position.Left, x: 0, y: h / 2, width: 1, height: 1 },
          ...(end
            ? []
            : [
                {
                  type: 'source' as const,
                  position: Position.Right,
                  x: w,
                  y: h / 2,
                  width: 1,
                  height: 1,
                },
              ]),
        ],
        draggable: false,
        selectable: false,
        focusable: false,
        deletable: false,
      };
    });
  }, [graph, layout, sim, bad, warn, pick, link, editable, t]);

  const edges = useMemo(
    () =>
      layout.edges.map((edge): WEdgeType => {
        const selected = pick?.t === 'e' && pick.index === edge.index;
        const taken = sim?.edges.has(`${edge.from}>${edge.to}`) === true;
        return {
          id: `e${String(edge.index)}`,
          source: edge.from,
          target: edge.to,
          type: 'wedge',
          data: {
            d: edge.d,
            mx: edge.mx,
            my: edge.my,
            when: edge.when,
            tone: selected ? 's' : taken ? 'o' : badEdges.has(edge.index) ? 'b' : 'n',
            tip: `${t('workflows.props.when')}: ${edge.when ?? ''}`,
          },
          selectable: false,
          focusable: false,
          deletable: false,
        };
      }),
    [layout, pick, sim, badEdges, t],
  );

  const signature = `${String(layout.width)}x${String(layout.height)}:${layout.ids.join(',')}`;
  const connect = (connection: Connection): void => {
    if (connection.source !== '' && connection.target !== '')
      props.onLink(connection.source, connection.target);
  };

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      nodesDraggable={false}
      nodesConnectable={editable}
      elementsSelectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      zoomOnScroll={false}
      zoomOnDoubleClick={false}
      preventScrolling={false}
      minZoom={0.4}
      maxZoom={1.5}
      defaultViewport={HOME}
      fitView={props.fit === 'fit'}
      fitViewOptions={FIT}
      onNodeClick={(_event, node) => {
        if (props.link !== undefined && props.link !== node.id) props.onLink(props.link, node.id);
        else props.onPickNode(node.id);
      }}
      onEdgeClick={(_event, edge) => {
        const index = Number(edge.id.slice(1));
        if (Number.isInteger(index)) props.onPickEdge(index);
      }}
      onPaneClick={props.onClear}
      onConnect={connect}
    >
      {props.fit === 'fit' ? (
        <Fit signature={`${signature}:${String(props.maxHeight)}`} />
      ) : (
        <Home signature={signature} />
      )}
    </ReactFlow>
  );
}

export function GraphView(props: GraphViewProps) {
  const { t } = useTranslation();
  const empty = props.graph.nodes.length === 0;
  return (
    <div
      className={`gbox wfg${props.editable ? '' : ' ro'}${props.over ? ' over' : ''}`}
      ref={props.boxRef}
      tabIndex={0}
      role="group"
      aria-label={props.label}
      // The box is as tall as the graph, up to `web.workflows.graph_max_height` (430 in the mockup).
      style={
        empty
          ? { height: 'auto' }
          : { height: graphBoxHeight(props.layout.height, props.maxHeight) }
      }
      onKeyDown={props.onKey}
    >
      {empty ? (
        <p className="cmp gempty">{t('workflows.graph.empty')}</p>
      ) : (
        <ReactFlowProvider>
          <Flow {...props} />
        </ReactFlowProvider>
      )}
    </div>
  );
}
