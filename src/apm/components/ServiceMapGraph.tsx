/**
 * The service map canvas (feature 10, DC-MAP-01/02): React Flow + dagre on the edges of the service
 * graph (or raw spans when filters need it). `focus` narrows it to one service and its neighbours.
 * Nodes, edges and popovers are the components of serviceMap/flow; this file wires data, layout,
 * find, legend, popovers and keyboard.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Icon, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import {
  Background,
  ControlButton,
  Controls,
  MiniMap,
  NodeChange,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useApm } from '../ApmContext';
import { onlyAlerting } from '../alerts/serviceAlerts';
import { useFiringAlerts } from '../alerts/useFiringAlerts';
import {
  isProbeRange,
  messagingConsumersQuery,
  ProbeCoverage,
  serviceLanguagesQuery,
  serviceMapEdgesQuery,
} from '../contracts/serviceMap';
import { useContract } from '../contracts/useContract';
import { rangeSecondsOf } from '../sql/buckets';
import { buildFlow, findMatches, stepMatch } from '../serviceMap/flow/build';
import { FindBox } from '../serviceMap/flow/controls/FindBox';
import { Legend } from '../serviceMap/flow/controls/Legend';
import { MAX_DRAWN_NODES, SizeGate } from '../serviceMap/flow/controls/SizeGate';
import { DependencyNode } from '../serviceMap/flow/nodes/DependencyNode';
import { GroupNode } from '../serviceMap/flow/nodes/GroupNode';
import { ServiceNode } from '../serviceMap/flow/nodes/ServiceNode';
import { MapEdge } from '../serviceMap/flow/edges/MapEdge';
import { EdgePopover } from '../serviceMap/flow/popover/EdgePopover';
import { NodePopover } from '../serviceMap/flow/popover/NodePopover';
import { MAP_EDGE_TYPE, MAP_NODE_TYPE, MapDirection, MapFlowNode } from '../serviceMap/flow/model';
import { healthColor, healthOf } from '../serviceMap/flow/style';
import { buildServiceGraph, ServiceGraph } from '../serviceMap/graph';
import { alertsUrl, edgeDiscoverUrl, nodeUrls, UrlContext } from '../serviceMap/urls';

export const DEFAULT_HOPS = 1;
const LOADING_KEY = 'service-map';
/** Fit never zooms out below this: labels stay readable (0.7 cut off tall maps, so a fit shows all). */
const FIT_MIN_ZOOM = 0.4;
/** The minimap sits in the lower-right corner: a fit leaves its size free there instead of drawing under it. */
const MINIMAP_WIDTH = 140;
const MINIMAP_HEIGHT = 90;
const MINIMAP_MARGIN = 20;
const FIT_PADDING = {
  top: '8%',
  left: '8%',
  right: `${MINIMAP_WIDTH + MINIMAP_MARGIN}px`,
  bottom: `${MINIMAP_HEIGHT + MINIMAP_MARGIN}px`,
} as const;
const MINIMAP_NODE_STROKE = 3;
const FIT_MS = 200;
const FOCUS_ZOOM = 1.2;
const POPOVER_WIDTH = 340;
const POPOVER_OFFSET = 12;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2.5;

const NODE_TYPES = {
  [MAP_NODE_TYPE.service]: ServiceNode,
  [MAP_NODE_TYPE.dependency]: DependencyNode,
  [MAP_NODE_TYPE.group]: GroupNode,
};
const EDGE_TYPES = { [MAP_EDGE_TYPE]: MapEdge };
const FIT_OPTIONS = { padding: FIT_PADDING, minZoom: FIT_MIN_ZOOM, duration: FIT_MS };
type XY = { x: number; y: number };
type Size = { width: number; height: number };
const NO_POSITIONS: Record<string, XY> = {};

export interface ServiceMapGraphProps {
  focus?: string;
  hops?: number;
  direction?: MapDirection;
  /** Keep one trace in this many (1 = all); see contracts/serviceMap.ts. */
  sampleEvery?: number;
  /** Draw only the services that have firing alerts. */
  alertsOnly?: boolean;
  /** Reports the whole graph (the page's focus select lists its services). */
  onGraph?: (graph: ServiceGraph) => void;
}

/** `layout` ties a popover to the drawing it was opened on: a new drawing closes it. */
type Popover = { kind: 'node' | 'edge'; id: string; x: number; y: number; layout: unknown };

export function ServiceMapGraph({
  focus,
  hops = DEFAULT_HOPS,
  direction = 'LR',
  sampleEvery = 1,
  alertsOnly = false,
  onGraph,
}: ServiceMapGraphProps) {
  const styles = useStyles2(getStyles);
  const { config, database, conditions, search, view, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const rangeSeconds = rangeSecondsOf(timeRange);
  // Long ranges: destinations are probed on short windows and the sampling choice does not apply.
  const probe = isProbeRange(rangeSeconds);
  const query = serviceMapEdgesQuery({
    database,
    tracesTable: config.logsTable,
    conditions,
    sampleEvery,
    rangeSeconds,
  });
  const edges = useContract(query, config.datasourceUid, timeRange, refreshNonce);
  // Language icons and topic -> consumer edges: small side queries, the map draws without them meanwhile.
  const tables = { database, tracesTable: config.logsTable };
  const languages = useContract(serviceLanguagesQuery(tables), config.datasourceUid, timeRange, refreshNonce);
  const consumers = useContract(
    messagingConsumersQuery({ ...tables, conditions }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const extras = useMemo(
    () => ({ languages: languages.data, consumers: consumers.data, nodes: edges.data?.nodes }),
    [languages.data, consumers.data, edges.data]
  );
  const full = useMemo(() => buildServiceGraph(edges.data?.edges ?? [], extras), [edges.data, extras]);
  const alertCounts = useFiringAlerts(refreshNonce, search.environment);
  const scoped = useMemo(
    () => buildServiceGraph(edges.data?.edges ?? [], { ...extras, focus, hops }),
    [edges.data, extras, focus, hops]
  );
  const graph = useMemo(() => (alertsOnly ? onlyAlerting(scoped, alertCounts) : scoped), [scoped, alertsOnly, alertCounts]);
  const [forcedFor, setForcedFor] = useState<string | undefined>();
  const forced = forcedFor === (focus ?? '');

  useEffect(() => setLoading(LOADING_KEY, edges.loading), [edges.loading, setLoading]);
  useEffect(() => () => setLoading(LOADING_KEY, false), [setLoading]);
  useEffect(() => onGraph?.(full), [full, onGraph]);

  const urlContext: UrlContext = useMemo(
    () => ({ search: search.params.toString(), view, query: search.search, filters: search.filters, timeRange }),
    [search.params, search.search, search.filters, view, timeRange]
  );

  if (edges.error) {
    return (
      <Alert severity="error" title="Unable to load the service map">
        {edges.error}
      </Alert>
    );
  }
  if (edges.data && graph.nodes.length === 0) {
    return (
      <div className={styles.empty} data-testid="apm-map-empty">
        {alertsOnly && scoped.nodes.length > 0
          ? 'No services with active alerts in this map.'
          : focus && full.nodes.length > 0
          ? `No service named "${focus}" in this map.`
          : 'No services available. We can’t find any services to map within the selected time range, search and environment.'}
      </div>
    );
  }
  return (
    <div className={edges.loading ? styles.stale : styles.root} data-testid="apm-map">
      <div className={styles.caption}>
        {graph.nodes.length} services and dependencies, {graph.edges.length} connections
        <Tooltip content={sourceNote(sampleEvery, probe, edges.data?.probe)}>
          <Icon name="info-circle" size="sm" aria-label={sourceNote(sampleEvery, probe, edges.data?.probe)} />
        </Tooltip>
      </div>
      {graph.nodes.length > MAX_DRAWN_NODES && !forced ? (
        <SizeGate count={graph.nodes.length} onShow={() => setForcedFor(focus ?? '')} />
      ) : (
        graph.nodes.length > 0 && (
          <ReactFlowProvider>
            <Canvas
              graph={graph}
              focus={focus}
              direction={direction}
              sampleEvery={probe ? 1 : sampleEvery}
              approximate={probe}
              rangeSeconds={rangeSeconds}
              urlContext={urlContext}
              alertCounts={alertCounts}
            />
          </ReactFlowProvider>
        )
      )}
    </div>
  );
}

interface CanvasProps {
  graph: ServiceGraph;
  focus?: string;
  direction: MapDirection;
  sampleEvery: number;
  approximate: boolean;
  rangeSeconds: number;
  urlContext: UrlContext;
  alertCounts: ReadonlyMap<string, number>;
}

function Canvas({ graph, focus, direction, sampleEvery, approximate, rangeSeconds, urlContext, alertCounts }: CanvasProps) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const popoverBox = useRef<HTMLDivElement>(null);
  const [openPopover, setPopover] = useState<Popover | undefined>();
  const [findText, setFindText] = useState('');
  const [step, setStep] = useState(0);
  const [legendOpen, setLegendOpen] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const fullscreen = useFullscreen(wrapper);

  const base = useMemo(
    () => buildFlow(graph, { rangeSeconds, direction, focus, sampleEvery, approximate }),
    [graph, rangeSeconds, direction, focus, sampleEvery, approximate]
  );
  // Dragged positions hold until the drawing (data, layout, focus) changes or the user resets them.
  const [moved, setMoved] = useState<{ layout: unknown; pos: Record<string, XY> }>({ layout: base.nodes, pos: {} });
  const positions = moved.layout === base.nodes ? moved.pos : NO_POSITIONS;
  // Measured node sizes: controlled nodes must carry them back, or React Flow forgets them on the next
  // render (a drag rebuilds every node) and stops drawing edges, whose handles it can no longer place.
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const matches = useMemo(() => findMatches(graph.nodes, findText), [graph.nodes, findText]);
  const active = matches.length === 0 ? -1 : Math.min(step, matches.length - 1);
  const popover = openPopover?.layout === base.nodes ? openPopover : undefined;
  const matchedIds = useMemo(() => new Set(matches.map((m) => m.id)), [matches]);
  const nodes = useMemo(
    () =>
      base.nodes.map((n) => ({
        ...n,
        position: positions[n.id] ?? n.position,
        measured: sizes[n.id],
        selected: popover?.kind === 'node' && popover.id === n.id,
        data: { ...n.data, matched: matchedIds.has(n.id), alerts: alertCounts.get(n.data.node.name) ?? 0 },
      })),
    [base.nodes, positions, sizes, matchedIds, popover, alertCounts]
  );
  const edges = useMemo(
    () =>
      base.edges.map((e) => ({
        ...e,
        data: { ...e.data!, showLabel: showLabels },
        selected: popover?.kind === 'edge' && popover.id === e.id,
      })),
    [base.edges, showLabels, popover]
  );
  const onNodesChange = useCallback(
    (changes: Array<NodeChange<MapFlowNode>>) => {
      const measured = changes.flatMap((c) =>
        c.type === 'dimensions' && c.dimensions ? [{ id: c.id, size: c.dimensions }] : []
      );
      if (measured.length > 0) {
        setSizes((s) => {
          const next = { ...s };
          measured.forEach((m) => (next[m.id] = m.size));
          return next;
        });
      }
      const drags = changes.flatMap((c) => (c.type === 'position' && c.position ? [{ id: c.id, to: c.position }] : []));
      if (drags.length > 0) {
        setMoved((m) => {
          const pos = m.layout === base.nodes ? { ...m.pos } : {};
          drags.forEach((d) => (pos[d.id] = d.to));
          return { layout: base.nodes, pos };
        });
      }
    },
    [base.nodes]
  );
  const resetLayout = () => {
    setMoved({ layout: base.nodes, pos: {} });
    setTimeout(() => flow.fitView(FIT_OPTIONS), 0);
  };

  // Fit the whole map when the drawing changes (data, focus, layout direction).
  useEffect(() => {
    const t = setTimeout(() => flow.fitView(FIT_OPTIONS), 0);
    return () => clearTimeout(t);
  }, [base.nodes, flow]);

  useFindShortcut(findInput);

  const goToMatch = useCallback(
    (index: number) => {
      const node = base.nodes.find((n) => n.id === matches[index]?.id);
      if (node) {
        const c = flow.getInternalNode(node.id);
        const w = c?.measured.width ?? 0;
        const h = c?.measured.height ?? 0;
        flow.setCenter(node.position.x + w / 2, node.position.y + h / 2, {
          zoom: Math.max(flow.getZoom(), FOCUS_ZOOM),
          duration: FIT_MS,
        });
      }
    },
    [base.nodes, matches, flow]
  );
  // Typing or stepping centres the active match.
  const activeId = matches[active]?.id;
  useEffect(() => {
    if (activeId) {
      goToMatch(active);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new active match recentres, not every relayout
  }, [activeId]);
  const onStep = (dir: 1 | -1) => {
    const next = stepMatch(active, dir, matches.length);
    setStep(next);
  };

  const openAt = (kind: Popover['kind'], id: string, clientX: number, clientY: number) => {
    const box = wrapper.current?.getBoundingClientRect();
    if (!box) {
      return;
    }
    const x = Math.min(Math.max(clientX - box.left + POPOVER_OFFSET, 0), Math.max(box.width - POPOVER_WIDTH, 0));
    const y = Math.max(clientY - box.top + POPOVER_OFFSET, 0);
    setPopover({ kind, id, x, y, layout: base.nodes });
  };
  // The popover's height is only known once drawn: pull it up so its bottom stays inside the canvas.
  useLayoutEffect(() => {
    const height = popoverBox.current?.offsetHeight;
    const canvas = wrapper.current?.getBoundingClientRect().height;
    if (!openPopover || !height || !canvas) {
      return;
    }
    const y = Math.max(Math.min(openPopover.y, canvas - height), 0);
    if (y !== openPopover.y) {
      setPopover({ ...openPopover, y });
    }
  }, [openPopover]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setPopover(undefined);
      return;
    }
    const el = e.target as HTMLElement;
    if (e.key === 'Enter' && el.classList?.contains('react-flow__node') && el.dataset.id) {
      const r = el.getBoundingClientRect();
      openAt('node', el.dataset.id, r.right, r.top);
    }
  };

  const shown = popover ? resolve(popover, graph) : undefined;
  return (
    <div
      ref={wrapper}
      className={fullscreen.active ? styles.canvasFull : styles.canvas}
      role="region"
      aria-label={`Service map with ${graph.nodes.length} services and dependencies.`}
      onKeyDown={onKeyDown}
      data-testid="apm-map-canvas"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        colorMode={theme.isDark ? 'dark' : 'light'}
        nodesDraggable
        onNodesChange={onNodesChange}
        onNodeDragStart={() => setPopover(undefined)}
        nodesConnectable={false}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        fitView
        fitViewOptions={FIT_OPTIONS}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(ev, n) => openAt('node', n.id, ev.clientX, ev.clientY)}
        onEdgeClick={(ev, e) => openAt('edge', e.id, ev.clientX, ev.clientY)}
        onPaneClick={() => setPopover(undefined)}
      >
        <Background />
        <Controls showInteractive={false} fitViewOptions={FIT_OPTIONS}>
          <ControlButton
            onClick={resetLayout}
            title="Reset layout"
            aria-label="Reset layout"
            data-testid="apm-map-reset-layout"
          >
            <Icon name="sync" />
          </ControlButton>
          <ControlButton
            onClick={fullscreen.toggle}
            title={fullscreen.active ? 'Exit fullscreen (esc)' : 'Enter fullscreen'}
            aria-label={fullscreen.active ? 'Exit fullscreen (esc)' : 'Enter fullscreen'}
          >
            <Icon name={fullscreen.active ? 'compress-arrows' : 'expand-arrows-alt'} />
          </ControlButton>
        </Controls>
        <MiniMap
          pannable
          zoomable
          nodeColor={(n) => minimapColor(theme, n as MapFlowNode)}
          nodeStrokeWidth={MINIMAP_NODE_STROKE}
          maskColor={theme.isDark ? 'rgba(0, 0, 0, 0.5)' : 'rgba(240, 240, 240, 0.6)'}
          style={{ background: theme.colors.background.primary, width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT }}
          ariaLabel="Service map minimap. Use to navigate and zoom the map."
        />
      </ReactFlow>
      <div className={styles.topLeft}>
        <FindBox
          ref={findInput}
          text={findText}
          onText={(t) => {
            setFindText(t);
            setStep(0);
          }}
          count={matches.length}
          active={matches[active]?.name}
          onStep={onStep}
        />
      </div>
      <div className={styles.topRight}>
        <Legend
          open={legendOpen}
          onToggle={() => setLegendOpen((o) => !o)}
          showLabels={showLabels}
          onShowLabels={setShowLabels}
        />
      </div>
      {shown && popover && (
        <div
          ref={popoverBox}
          className={styles.popover}
          style={{ left: popover.x, top: popover.y, width: POPOVER_WIDTH }}
        >
          {shown.node ? (
            <NodePopover
              node={shown.node}
              graph={graph}
              scale={base.scale}
              links={nodeUrls(graph, urlContext)(shown.node)}
              alerts={
                shown.node.kind === 'service'
                  ? { count: alertCounts.get(shown.node.name) ?? 0, href: alertsUrl(shown.node.name, urlContext.search) }
                  : undefined
              }
              onClose={() => setPopover(undefined)}
            />
          ) : (
            <EdgePopover
              edge={shown.edge!}
              source={shown.source!}
              target={shown.target!}
              scale={base.scale}
              discover={edgeDiscoverUrl(shown.edge!, graph, urlContext)}
              onClose={() => setPopover(undefined)}
            />
          )}
        </div>
      )}
    </div>
  );
}

function resolve(p: Popover, graph: ServiceGraph) {
  if (p.kind === 'node') {
    const node = graph.nodes.find((n) => n.id === p.id);
    return node && { label: node.name, node };
  }
  const edge = graph.edges.find((e) => e.id === p.id);
  const source = graph.nodes.find((n) => n.id === edge?.source);
  const target = graph.nodes.find((n) => n.id === edge?.target);
  return (
    edge &&
    source &&
    target && { label: `connection from ${source.name} to ${target.name}`, edge, source, target, node: undefined }
  );
}

function sourceNote(sampleEvery: number, probe: boolean, coverage?: ProbeCoverage): string {
  if (probe) {
    return probeNote(coverage);
  }
  const sample =
    sampleEvery > 1
      ? ` Counts are scaled up from one trace in ${sampleEvery} (about ${Math.round(100 / sampleEvery)}%): values are approximate (~).`
      : ' All traces are counted.';
  return `From raw spans: server spans joined to their parent client spans, and client spans no instrumented service answered (dependencies). Browser spans are excluded.${sample}`;
}

function probeNote(coverage?: ProbeCoverage): string {
  const unseen =
    coverage && coverage.total > 0 && coverage.unseen > 0
      ? ` ${Math.round((100 * coverage.unseen) / coverage.total)}% of the calls have a span name the probe did not see and are left out of the connections.`
      : '';
  return `Approximate (long range): every call is counted, but where the calls go was learned from a few short windows of the range, and a connection's latency is the caller's own span.${unseen} Sampling does not apply.`;
}

/** Minimap node fill: the health colour of the node. */
function minimapColor(theme: GrafanaTheme2, n: MapFlowNode): string {
  return healthColor(theme, healthOf(n.data.node.calls, n.data.node.failed));
}

/** Ctrl/Cmd+K focuses the find box instead of the browser's or Grafana's own handler. */
function useFindShortcut(input: React.RefObject<HTMLInputElement>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [input]);
}

function useFullscreen(el: React.RefObject<HTMLElement>): { active: boolean; toggle: () => void } {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const onChange = () => setActive(document.fullscreenElement === el.current && el.current !== null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [el]);
  const toggle = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.current?.requestFullscreen?.();
    }
  };
  return { active, toggle };
}

const getStyles = (theme: GrafanaTheme2) => {
  const canvas = css`
    position: relative;
    width: 100%;
    height: max(520px, calc(100vh - 230px));
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.canvas};
    .react-flow__node:focus-visible {
      outline: 2px solid ${theme.colors.primary.border};
    }
  `;
  const float = css`
    position: absolute;
    z-index: 5;
    top: ${theme.spacing(1)};
  `;
  return {
    root: css``,
    caption: css`
      display: flex;
      align-items: center;
      gap: ${theme.spacing(0.5)};
      color: ${theme.colors.text.secondary};
      font-size: ${theme.typography.bodySmall.fontSize};
      margin-bottom: ${theme.spacing(1)};
    `,
    stale: css`
      opacity: 0.6;
      transition: opacity 0.2s;
    `,
    empty: css`
      padding: ${theme.spacing(4)};
      text-align: center;
      color: ${theme.colors.text.secondary};
    `,
    canvas,
    canvasFull: css`
      ${canvas};
      height: 100vh;
      border: 0;
    `,
    topLeft: css`
      ${float};
      left: ${theme.spacing(1)};
    `,
    topRight: css`
      ${float};
      right: ${theme.spacing(1)};
    `,
    popover: css`
      position: absolute;
      z-index: 10;
      background: ${theme.colors.background.primary};
      border: 1px solid ${theme.colors.border.medium};
      border-radius: ${theme.shape.radius.default};
      box-shadow: ${theme.shadows.z3};
    `,
  };
};
