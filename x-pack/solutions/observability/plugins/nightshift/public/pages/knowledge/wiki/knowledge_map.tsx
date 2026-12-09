/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EuiButtonIcon, EuiIcon, EuiPanel, EuiPortal, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css, keyframes } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import {
  UNOWNED_CLUSTER,
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import type { GraphLayout } from './graph_layout';
import { KIND_ICONS, useKindColors } from './kind_style';
import { FoundInOverlay } from './map_key';
import { useConfidenceColors } from './confidence_indicator';
import { visibleEdgeLabels, visibleLabels, type LabelCandidate } from './label_layout';
import { MIN_ZOOM, ZOOM_STEP, wheelZoomFactor, zoomToward } from './map_zoom';
import { NO_VALUE } from './facets';
import { readableTextColor } from './treemap_layout';
import { HOVER_DELAY } from './node_hover_card';
import { confidenceOf } from './confidence';

interface Transform {
  x: number;
  y: number;
  k: number;
}

/** A node whose radius is under this many screen pixels is a plain dot; bigger ones show the icon. */
const ICON_MIN_RADIUS_PX = 8;
const DOT_PX = 3;
export const CARD_LEAVE_DELAY = 220;
/** The entry whose relationships are shown is drawn this much bigger. */
const CENTER_SCALE = 1.5;
/** Service names appear once you zoom in far enough to read them. */
const LABEL_ZOOM = 1.6;
/** A hub with dozens of services would bury the map in labels. */
const MAX_NEIGHBOUR_LABELS = 16;

const fadeIn = keyframes`
  from { opacity: 0; }
  to { opacity: 1; }
`;

const pulse = keyframes`
  0% { stroke-opacity: 0.9; stroke-width: 2px; }
  70% { stroke-opacity: 0; stroke-width: 14px; }
  100% { stroke-opacity: 0; stroke-width: 14px; }
`;

const scaleIn = keyframes`
  from { opacity: 0; transform: scale(0.4); }
  to { opacity: 1; transform: scale(1); }
`;

const secondSourcePulse = keyframes`
  0% { stroke-opacity: 1; stroke-width: 3px; }
  100% { stroke-opacity: 0; stroke-width: 16px; }
`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Below this width the key and the Found in panel start folded. */
export const NARROW_MAP = 720;
/**
 * The relationships view opens at a zoom where every node shows its icon, centred on the entry
 * (the ring layout puts it at the origin, in the middle of its bounds).
 */
export const RELATIONSHIPS_MIN_ZOOM = 0.75;

export const fitTransform = (
  layout: GraphLayout,
  width: number,
  height: number,
  relationships = false
): Transform => {
  // Labels hang below and beside their nodes, so leave room for them inside the panel.
  const margin = 70;
  const minX = layout.bounds.minX - margin;
  const minY = layout.bounds.minY - margin / 2;
  const maxX = layout.bounds.maxX + margin;
  const maxY = layout.bounds.maxY + margin;
  const fitted = clamp(
    Math.min(width / (maxX - minX), height / (maxY - minY)) * 0.92,
    MIN_ZOOM,
    1.4
  );
  const k = relationships ? Math.max(fitted, RELATIONSHIPS_MIN_ZOOM) : fitted;
  return {
    k,
    x: width / 2 - ((minX + maxX) / 2) * k,
    y: height / 2 - ((minY + maxY) / 2) * k,
  };
};

export interface KnowledgeMapProps {
  graph: KnowledgeGraph;
  layout: GraphLayout;
  /** Nodes left out by the type and certainty filters. */
  hidden: Set<string>;
  /** Nodes matching the search, when there is one. */
  matches?: Set<string>;
  selectedId?: string;
  /** Changes whenever the map should move to the selected node. */
  focusKey?: number;
  onSelect: (id: string | undefined) => void;
  height: number;
  /** The content of the card that opens when the pointer rests on a node. */
  renderHoverCard?: (node: KnowledgeNode) => React.ReactNode;
  /**
   * Set when the map is grouped: what each cluster is called and holds, and what a click on its
   * label does. Without it the clusters are drawn as before.
   */
  clusterInfo?: {
    labels: Map<string, { label: string; count: number; kind?: KnowledgeNodeKind }>;
    /** What the clusters are, for the key: "teams". */
    groupingLabel: string;
    onClusterClick: (value: string) => void;
  };
  /** Other groups a node belongs to besides its cluster, drawn as faint links. */
  alsoIn?: Map<string, string[]>;
  /** With no grouping there are no clusters, just the links. */
  showClusters?: boolean;
  /** What colours the nodes: their type, how sure we are (high, medium, low) or their source. */
  colorBy?: 'type' | 'confidence' | 'source';
  /** With `colorBy: 'source'`: the colour of each source. */
  sourceColors?: Map<string, string>;
  /**
   * With `colorBy: 'source'`: the sources that found each node. The first colours the node; a
   * second (and more) shows as a ring around it.
   */
  nodeSources?: Map<string, string[]>;
  /** Nodes that just gained a second source: they pulse once. */
  pulseIds?: ReadonlySet<string>;
  /** Nodes that arrived since the map first drew: they fade and scale in. */
  enteringIds?: ReadonlySet<string>;
  /** Read-only and small: no full screen button. */
  compact?: boolean;
  /** Controlled full screen, so the page can keep it across filter changes. */
  fullScreen?: boolean;
  onFullScreenChange?: (fullScreen: boolean) => void;
  /** Shown at the top of the map in full screen: the search bar and the chips of the list view. */
  toolbar?: React.ReactNode;
  /** The entry whose relationships are shown: drawn larger and outlined. */
  centerId?: string;
  /** What each link says, drawn on it (relationships view). */
  edgeLabels?: Map<string, string>;
  /** The investigations the entry in the middle was found in: the map draws no node for them. */
  foundIn?: string[];
  /** Floats at the top-left of the canvas, e.g. the Group by control; Found in sits under it. */
  topLeft?: React.ReactNode;
}

export function KnowledgeMap({
  graph,
  layout,
  hidden,
  matches,
  selectedId,
  focusKey,
  onSelect,
  height: heightProp,
  renderHoverCard,
  clusterInfo,
  alsoIn,
  showClusters = true,
  colorBy = 'type',
  sourceColors,
  nodeSources,
  pulseIds,
  enteringIds,
  compact = false,
  fullScreen: fullScreenProp,
  onFullScreenChange,
  toolbar,
  centerId,
  edgeLabels,
  foundIn,
  topLeft,
}: KnowledgeMapProps) {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const levelColors = useConfidenceColors();
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // Full screen: the map's own element is moved into a fixed layer sized to the viewport (below
  // flyouts, below the page's fixed headers), not re-created, so zoom, selection and the hover card
  // survive going in and out. The browser's Fullscreen API is not used.
  // Full screen can be held by the page, so it survives filter changes that remount the map.
  const [localFullScreen, setLocalFullScreen] = useState(false);
  const fullScreen = fullScreenProp ?? localFullScreen;
  const setFullScreen = (next: boolean | ((current: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(fullScreen) : next;
    setLocalFullScreen(value);
    onFullScreenChange?.(value);
  };
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  const [layerEl, setLayerEl] = useState<HTMLDivElement | null>(null);
  const [layerHeight, setLayerHeight] = useState<number>();
  const fullScreenButton = useRef<HTMLButtonElement>(null);
  const wasFullScreen = useRef(false);
  const host = useMemo(() => {
    const element = document.createElement('div');
    element.style.height = '100%';
    return element;
  }, []);
  useLayoutEffect(() => {
    const target = fullScreen ? layerEl : slotEl;
    if (target && host.parentNode !== target) {
      target.appendChild(host);
    }
  }, [fullScreen, layerEl, slotEl, host]);
  useEffect(() => () => host.remove(), [host]);
  useEffect(() => {
    if (!layerEl || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) =>
      setLayerHeight(Math.round(entry.contentRect.height))
    );
    observer.observe(layerEl);
    return () => observer.disconnect();
  }, [layerEl]);
  // Esc leaves full screen, unless something on top (a popover, a menu) took the key first.
  useEffect(() => {
    if (!fullScreen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setFullScreen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [fullScreen]);
  // Back in the page, focus is on the button that was used.
  useEffect(() => {
    if (wasFullScreen.current && !fullScreen) {
      fullScreenButton.current?.focus();
    }
    wasFullScreen.current = fullScreen;
  }, [fullScreen]);
  const height = fullScreen ? (layerHeight ?? window.innerHeight) : heightProp;
  // The full-screen toolbar is opaque and sits on top of the canvas, so everything drawn in the
  // canvas's corner (Group by, Colour by, the fit) starts below it.
  const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
  const [toolbarHeight, setToolbarHeight] = useState(0);
  useEffect(() => {
    if (!toolbarEl || typeof ResizeObserver === 'undefined') {
      setToolbarHeight(0);
      return;
    }
    setToolbarHeight(Math.round(toolbarEl.getBoundingClientRect().height));
    const observer = new ResizeObserver(([entry]) =>
      setToolbarHeight(Math.round(entry.target.getBoundingClientRect().height))
    );
    observer.observe(toolbarEl);
    return () => observer.disconnect();
  }, [toolbarEl]);
  const coveredTop = fullScreen && toolbar ? toolbarHeight : 0;
  const [width, setWidth] = useState(900);
  const [transform, setTransform] = useState<Transform | undefined>();
  const [hoverId, setHoverId] = useState<string | undefined>();
  // The card opens a moment after the pointer settles, and goes when it leaves or the map moves.
  const [cardId, setCardId] = useState<string | undefined>();
  const cardTimer = useRef<ReturnType<typeof setTimeout>>();
  const showCard = (id: string) => {
    clearTimeout(cardTimer.current);
    cardTimer.current = setTimeout(() => setCardId(id), HOVER_DELAY);
  };
  const hideCard = () => {
    clearTimeout(cardTimer.current);
    setCardId(undefined);
  };
  // Leaving a node gives the pointer a moment to reach the card, whose buttons can be clicked.
  const hideCardSoon = () => {
    clearTimeout(cardTimer.current);
    cardTimer.current = setTimeout(() => setCardId(undefined), CARD_LEAVE_DELAY);
  };
  const drag = useRef<{ x: number; y: number; moved: boolean } | undefined>();
  useEffect(() => () => clearTimeout(cardTimer.current), []);
  // Until someone pans or zooms, the map keeps fitting itself as teams and services load in.
  const interacted = useRef(false);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width || 900));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    // Fit into what the toolbar leaves visible.
    const fitted = fitTransform(layout, width, height - coveredTop, centerId !== undefined);
    setTransform({ ...fitted, y: fitted.y + coveredTop });
  }, [layout, width, height, coveredTop, centerId]);
  // Corner panels start folded on a narrow map so they never cover the graph.
  const narrow = width < NARROW_MAP;
  useEffect(() => {
    if (!interacted.current) {
      fit();
    }
  }, [fit]);

  // A different set of entries (a filter changed) frames the whole graph again; after that the
  // person's own pan and zoom are left alone. Entering full screen refits through `fit` changing
  // (new size), unless the person has already zoomed by hand.
  const fitKey = `${layout.positions.size}:${hidden.size}`;
  const lastFitKey = useRef(fitKey);
  useEffect(() => {
    if (lastFitKey.current !== fitKey) {
      lastFitKey.current = fitKey;
      interacted.current = false;
      fit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // A search frames its matches, wherever the map was looking.
  useEffect(() => {
    if (!matches || matches.size === 0) {
      return;
    }
    const points = [...matches]
      .map((id) => layout.positions.get(id))
      .filter((position): position is NonNullable<typeof position> => position !== undefined);
    if (points.length === 0) {
      return;
    }
    interacted.current = true;
    const minX = Math.min(...points.map((p) => p.x - p.r)) - 90;
    const maxX = Math.max(...points.map((p) => p.x + p.r)) + 90;
    const minY = Math.min(...points.map((p) => p.y - p.r)) - 60;
    const maxY = Math.max(...points.map((p) => p.y + p.r)) + 60;
    const k = clamp(Math.min(width / (maxX - minX), height / (maxY - minY)), MIN_ZOOM, 2.5);
    setTransform({
      k,
      x: width / 2 - ((minX + maxX) / 2) * k,
      y: height / 2 - ((minY + maxY) / 2) * k,
    });
  }, [matches, layout, width, height]);

  // Follow the selection: a team fills the map with its cluster, anything else is zoomed in on.
  useEffect(() => {
    const position = selectedId ? layout.positions.get(selectedId) : undefined;
    if (!position || focusKey === undefined) {
      return;
    }
    interacted.current = true;
    const cluster = layout.clusters.find((candidate) => candidate.id === selectedId);
    setTransform((current) => {
      const k = cluster
        ? clamp(height / (cluster.r * 2.3), 0.4, 3)
        : Math.max(current?.k ?? 1, 2.2);
      const x = cluster?.x ?? position.x;
      const y = cluster?.y ?? position.y;
      return { k, x: width / 2 - x * k, y: height / 2 - y * k };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    interacted.current = true;
    setTransform((current) => (current ? zoomToward(current, factor, px, py) : current));
  }, []);

  // React registers wheel listeners as passive, so the page would scroll as well as the map zoom.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      // Lines and pages become pixels, a flick is capped, and pinch has its own gentler rate.
      zoomAt(
        wheelZoomFactor(event, rect.height),
        event.clientX - rect.left,
        event.clientY - rect.top
      );
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const focusId = hoverId ?? selectedId;
  const focusSet = useMemo(() => {
    if (!focusId) {
      return undefined;
    }
    return new Set([focusId, ...(graph.neighbours.get(focusId) ?? [])]);
  }, [focusId, graph]);

  const isDimmed = (id: string) =>
    (focusSet !== undefined && !focusSet.has(id)) ||
    (focusSet === undefined && matches !== undefined && !matches.has(id));

  const fullScreenLabel = fullScreen
    ? i18n.translate('xpack.nightshift.knowledge.map.exitFullScreen', {
        defaultMessage: 'Exit full screen',
      })
    : i18n.translate('xpack.nightshift.knowledge.map.fullScreen', {
        defaultMessage: 'Full screen',
      });
  const t = transform ?? { x: 0, y: 0, k: 1 };
  const labelSize = 11 / t.k;
  const textHalo = css`
    animation: ${fadeIn} 200ms ease-out;
    paint-order: stroke;
    stroke: ${euiTheme.colors.backgroundBasePlain};
    stroke-width: ${3 / t.k}px;
    stroke-linejoin: round;
    pointer-events: none;
  `;

  const clusterLabelClass = css`
    animation: ${fadeIn} 200ms ease-out;
    paint-order: stroke;
    stroke: ${euiTheme.colors.backgroundBasePlain};
    stroke-width: ${3 / t.k}px;
    stroke-linejoin: round;
    cursor: pointer;
    &:hover,
    &:focus-visible {
      fill: ${euiTheme.colors.primary};
      text-decoration: underline;
      outline: none;
    }
  `;
  const visibleNodes = graph.nodes.filter((node) => !hidden.has(node.id));
  const teamOf = (clusterId: string) => graph.byId.get(clusterId);

  const clusterLabelOf = (clusterId: string): string | undefined => {
    const info = clusterInfo?.labels.get(clusterId);
    const hub = teamOf(clusterId);
    const unowned = clusterInfo ? clusterId === NO_VALUE : clusterId === UNOWNED_CLUSTER;
    return clusterInfo
      ? info && `${info.label} · ${info.count}`
      : hub
        ? undefined
        : unowned
          ? i18n.translate('xpack.nightshift.knowledge.map.unowned', {
              defaultMessage: 'No owner',
            })
          : i18n.translate('xpack.nightshift.knowledge.map.otherKnowledge', {
              defaultMessage: 'Other knowledge',
            });
  };

  // While searching, only the matches (and what you point at) are named, so they stand out.
  const showLabel = (node: KnowledgeNode) =>
    node.id === focusId ||
    ((focusSet?.size ?? 0) <= MAX_NEIGHBOUR_LABELS && (focusSet?.has(node.id) ?? false)) ||
    (matches ? matches.has(node.id) : node.kind === 'team' || t.k >= LABEL_ZOOM);

  // Labels are zoom-aware: none when zoomed far out (except the selected or hovered one), and
  // never two on top of each other, the bigger group or node first.
  const labelCandidates: LabelCandidate[] = [
    ...(showClusters
      ? layout.clusters.flatMap((cluster) => {
          const text = clusterLabelOf(cluster.id);
          return text
            ? [
                {
                  id: `cluster:${cluster.id}`,
                  text,
                  x: cluster.x * t.k + t.x,
                  y: (cluster.y - cluster.r - 6 / t.k) * t.k + t.y,
                  fontPx: 12,
                  priority: 1000 + cluster.r,
                },
              ]
            : [];
        })
      : []),
    ...visibleNodes.flatMap((node) => {
      const position = layout.positions.get(node.id);
      if (!position || !showLabel(node)) {
        return [];
      }
      return [
        {
          id: `node:${node.id}`,
          text: node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label,
          x: position.x * t.k + t.x,
          y: (position.y + position.r + labelSize * 1.15) * t.k + t.y,
          fontPx: 11,
          priority: (node.kind === 'team' ? 500 : 0) + position.r,
          force:
            node.id === selectedId ||
            node.id === focusId ||
            node.id === hoverId ||
            Boolean(matches?.has(node.id)),
        },
      ];
    }),
  ];
  const shownLabels = visibleLabels(labelCandidates, t.k);
  // Edge labels: only those of the hovered or selected node's links, or, zoomed in, those that fit.
  const shownEdgeLabels = visibleEdgeLabels(
    edgeLabels
      ? graph.edges.flatMap((edge) => {
          const a = layout.positions.get(edge.source);
          const b = layout.positions.get(edge.target);
          const text = edgeLabels.get(edge.id);
          if (!a || !b || !text || hidden.has(edge.source) || hidden.has(edge.target)) {
            return [];
          }
          return [
            {
              id: edge.id,
              x: ((a.x + b.x) / 2) * t.k + t.x,
              y: ((a.y + b.y) / 2) * t.k + t.y,
              text,
              fontPx: 10,
              lit: focusId !== undefined && (edge.source === focusId || edge.target === focusId),
            },
          ];
        })
      : [],
    t.k
  );

  const body = (
    <div
      ref={containerRef}
      className={css`
        position: relative;
        height: ${height}px;
        border-radius: ${euiTheme.border.radius.medium};
        overflow: hidden;
        background: radial-gradient(
          circle at 50% 45%,
          ${euiTheme.colors.backgroundBasePlain} 0%,
          ${euiTheme.colors.backgroundBaseSubdued} 100%
        );
        cursor: ${drag.current ? 'grabbing' : 'grab'};
        user-select: none;
      `}
      data-test-subj="nightshiftKnowledgeMap"
    >
      <svg
        ref={svgRef}
        width="100%"
        height={height}
        role="img"
        aria-label={i18n.translate('xpack.nightshift.knowledge.map.ariaLabel', {
          defaultMessage: 'Knowledge map',
        })}
        onPointerDown={(event) => {
          hideCard();
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
          (event.target as Element).setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) {
            return;
          }
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (!start.moved && Math.hypot(dx, dy) < 3) {
            return;
          }
          start.moved = true;
          interacted.current = true;
          drag.current = { x: event.clientX, y: event.clientY, moved: true };
          setTransform(
            (current) => current && { ...current, x: current.x + dx, y: current.y + dy }
          );
        }}
        onDoubleClick={(event) => {
          // On empty space (not a node or a cluster label), a double click is one step in.
          const target = event.target as Element;
          if (target.closest?.('[data-node-id]') || target.closest?.('[role=button]')) {
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          zoomAt(ZOOM_STEP, event.clientX - rect.left, event.clientY - rect.top);
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          drag.current = undefined;
          if (start?.moved) {
            return;
          }
          const id = (event.target as Element)
            .closest?.('[data-node-id]')
            ?.getAttribute('data-node-id');
          onSelect(id ?? undefined);
        }}
      >
        <defs>
          {Object.entries(colors).map(([kind, color]) => (
            <radialGradient key={kind} id={`nightshift-halo-${kind}`}>
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="70%" stopColor={color} stopOpacity={0.08} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </radialGradient>
          ))}
        </defs>
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          {showClusters
            ? layout.clusters.map((cluster) => {
                const hub = teamOf(cluster.id);
                const info = clusterInfo?.labels.get(cluster.id);
                const unowned = clusterInfo
                  ? cluster.id === NO_VALUE
                  : cluster.id === UNOWNED_CLUSTER;
                const haloKind = clusterInfo ? (info?.kind ?? 'service') : (hub?.kind ?? 'service');
                const label = clusterLabelOf(cluster.id);
                return (
                  <g key={cluster.id} opacity={focusSet && !focusSet.has(cluster.id) ? 0.4 : 1}>
                    <circle
                      cx={cluster.x}
                      cy={cluster.y}
                      r={cluster.r}
                      fill={`url(#nightshift-halo-${haloKind})`}
                      stroke={unowned ? euiTheme.colors.borderBaseSubdued : 'none'}
                      strokeDasharray={unowned ? `${6 / t.k} ${6 / t.k}` : undefined}
                      strokeWidth={1 / t.k}
                    />
                    {label && shownLabels.has(`cluster:${cluster.id}`) && (
                      <text
                        x={cluster.x}
                        y={cluster.y - cluster.r - 6 / t.k}
                        textAnchor="middle"
                        fontSize={12 / t.k}
                        fontWeight={600}
                        fill={euiTheme.colors.textSubdued}
                        className={clusterInfo ? clusterLabelClass : textHalo}
                        role={clusterInfo ? 'button' : undefined}
                        tabIndex={clusterInfo ? 0 : undefined}
                        aria-label={clusterInfo ? label : undefined}
                        data-test-subj={`nightshiftKnowledgeMapCluster-${cluster.id}`}
                        onPointerDown={clusterInfo ? (event) => event.stopPropagation() : undefined}
                        onPointerUp={
                          clusterInfo
                            ? (event) => {
                                event.stopPropagation();
                                drag.current = undefined;
                                clusterInfo.onClusterClick(cluster.id);
                              }
                            : undefined
                        }
                        onKeyDown={
                          clusterInfo
                            ? (event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault();
                                  clusterInfo.onClusterClick(cluster.id);
                                }
                              }
                            : undefined
                        }
                      >
                        {label}
                      </text>
                    )}
                  </g>
                );
              })
            : null}
          <g>
            {graph.edges.map((edge) => {
              if (hidden.has(edge.source) || hidden.has(edge.target)) {
                return null;
              }
              const a = layout.positions.get(edge.source);
              const b = layout.positions.get(edge.target);
              if (!a || !b) {
                return null;
              }
              const lit =
                focusId !== undefined && (edge.source === focusId || edge.target === focusId);
              return (
                <g key={edge.id}>
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={lit ? euiTheme.colors.primary : euiTheme.colors.borderBasePlain}
                    strokeOpacity={lit ? 0.9 : focusSet ? 0.06 : edgeLabels ? 0.35 : 0.22}
                    strokeWidth={(lit ? 1.6 : edgeLabels ? 1.2 : 0.8) / t.k}
                    strokeDasharray={
                      edge.certainty === 'unconfirmed' ? `${3 / t.k} ${3 / t.k}` : undefined
                    }
                  />
                  {edgeLabels?.has(edge.id) && shownEdgeLabels.has(edge.id) ? (
                    <text
                      x={(a.x + b.x) / 2}
                      y={(a.y + b.y) / 2}
                      textAnchor="middle"
                      fontSize={10 / t.k}
                      fill={euiTheme.colors.textSubdued}
                      className={textHalo}
                      data-test-subj={`nightshiftKnowledgeMapEdgeLabel-${edge.id}`}
                    >
                      {edgeLabels.get(edge.id)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>
          {alsoIn && clusterInfo ? (
            <g data-test-subj="nightshiftKnowledgeMapAlsoIn">
              {[...alsoIn].flatMap(([nodeId, clusterIds]) => {
                const from = layout.positions.get(nodeId);
                if (!from || hidden.has(nodeId)) {
                  return [];
                }
                return clusterIds.flatMap((clusterId) => {
                  const to = layout.clusters.find((cluster) => cluster.id === clusterId);
                  return to
                    ? [
                        <line
                          key={`${nodeId}->${clusterId}`}
                          x1={from.x}
                          y1={from.y}
                          x2={to.x}
                          y2={to.y}
                          stroke={euiTheme.colors.borderBasePlain}
                          strokeOpacity={0.12}
                          strokeWidth={0.8 / t.k}
                          strokeDasharray={`${2 / t.k} ${4 / t.k}`}
                        />,
                      ]
                    : [];
                });
              })}
            </g>
          ) : null}
          <g>
            {visibleNodes.map((node) => {
              const position = layout.positions.get(node.id);
              if (!position) {
                return null;
              }
              // Type colours by default; or one colour per confidence level, as in the list.
              const level = confidenceOf(node).level;
              const found = nodeSources?.get(node.id) ?? [];
              const color =
                colorBy === 'confidence'
                  ? levelColors[level]
                  : colorBy === 'source'
                    ? (sourceColors?.get(found[0] ?? '') ?? euiTheme.colors.mediumShade)
                    : colors[node.kind];
              const ringColors =
                colorBy === 'source'
                  ? found
                      .slice(1)
                      .map((source) => sourceColors?.get(source))
                      .filter((ring): ring is string => ring !== undefined)
                  : [];
              const entering = enteringIds?.has(node.id) ?? false;
              const isCenter = node.id === centerId;
              // One shape for every type: the icon says which. Far out, nodes shrink to dots.
              const radius = position.r * (isCenter ? CENTER_SCALE : 1);
              const showIcon = radius * t.k >= ICON_MIN_RADIUS_PX;
              const drawn = showIcon ? radius : Math.max(radius * 0.45, DOT_PX / t.k);
              const shape = {
                fill: color,
                fillOpacity: 0.92,
                stroke: euiTheme.colors.backgroundBasePlain,
                strokeWidth: 1.5 / t.k,
              };
              const iconSize = radius * 1.15;
              const dimmed = isDimmed(node.id);
              const selected = node.id === selectedId;
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  data-test-subj={`nightshiftKnowledgeMapNode-${node.id}`}
                  opacity={dimmed ? (matches && !focusSet ? 0.08 : 0.18) : 1}
                  className={css`
                    cursor: pointer;
                    transition: opacity 150ms;
                    ${
                      entering
                        ? `transform-box: fill-box; transform-origin: center; animation: ${scaleIn} 400ms ease-out;
                         @media (prefers-reduced-motion: reduce) { animation: none; }`
                        : ''
                    }
                  `}
                  tabIndex={0}
                  role="button"
                  aria-label={node.label}
                  onPointerEnter={() => {
                    setHoverId(node.id);
                    showCard(node.id);
                  }}
                  onPointerLeave={() => {
                    setHoverId(undefined);
                    hideCardSoon();
                  }}
                  onFocus={() => {
                    setHoverId(node.id);
                    showCard(node.id);
                  }}
                  onBlur={() => {
                    setHoverId(undefined);
                    hideCard();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(node.id);
                    }
                  }}
                >
                  {selected && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={position.r + 3 / t.k}
                      fill="none"
                      stroke={color}
                      className={css`
                        animation: ${pulse} 1.8s ease-out infinite;
                      `}
                    />
                  )}
                  {matches?.has(node.id) && !selected && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={position.r + 3 / t.k}
                      fill="none"
                      stroke={euiTheme.colors.warning}
                      strokeWidth={2 / t.k}
                    />
                  )}
                  {ringColors.map((ring, ringIndex) => (
                    <circle
                      key={ringIndex}
                      cx={position.x}
                      cy={position.y}
                      r={drawn + (3 + ringIndex * 3) / t.k}
                      fill="none"
                      stroke={ring}
                      strokeWidth={2 / t.k}
                      data-test-subj={`nightshiftKnowledgeMapRing-${node.id}`}
                    />
                  ))}
                  {pulseIds?.has(node.id) && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={drawn + 3 / t.k}
                      fill="none"
                      stroke={ringColors[ringColors.length - 1] ?? color}
                      className={css`
                        animation: ${secondSourcePulse} 1.2s ease-out 2;
                        @media (prefers-reduced-motion: reduce) {
                          animation: none;
                        }
                      `}
                      data-test-subj={`nightshiftKnowledgeMapPulse-${node.id}`}
                    />
                  )}
                  {isCenter && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={drawn + 4 / t.k}
                      fill="none"
                      stroke={euiTheme.colors.primary}
                      strokeWidth={2.5 / t.k}
                      data-test-subj="nightshiftKnowledgeMapCenter"
                    />
                  )}
                  <circle cx={position.x} cy={position.y} r={drawn} {...shape} />
                  {showIcon && (
                    <foreignObject
                      x={position.x - iconSize / 2}
                      y={position.y - iconSize / 2}
                      width={iconSize}
                      height={iconSize}
                      pointerEvents="none"
                    >
                      <EuiIcon
                        type={KIND_ICONS[node.kind]}
                        color={readableTextColor(color)}
                        style={{ width: iconSize, height: iconSize }}
                        aria-hidden
                        data-test-subj={`nightshiftKnowledgeMapIcon-${node.kind}`}
                      />
                    </foreignObject>
                  )}
                  {shownLabels.has(`node:${node.id}`) && (
                    <text
                      x={position.x}
                      y={position.y + position.r + labelSize * 1.15}
                      textAnchor="middle"
                      fontSize={node.kind === 'team' ? labelSize * 1.15 : labelSize}
                      fontWeight={node.kind === 'team' ? 700 : 400}
                      fill={euiTheme.colors.textParagraph}
                      className={textHalo}
                    >
                      {node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </g>
      </svg>
      <EuiPanel
        paddingSize="xs"
        hasShadow
        className={css`
          position: absolute;
          left: ${euiTheme.size.m};
          bottom: ${euiTheme.size.m};
          display: flex;
          flex-direction: column;
          gap: 2px;
        `}
      >
        <EuiButtonIcon
          iconType="plus"
          aria-label={i18n.translate('xpack.nightshift.knowledge.map.zoomIn', {
            defaultMessage: 'Zoom in',
          })}
          onClick={() => zoomAt(ZOOM_STEP, width / 2, height / 2)}
          data-test-subj="nightshiftKnowledgeMapZoomIn"
        />
        <EuiButtonIcon
          iconType="minus"
          aria-label={i18n.translate('xpack.nightshift.knowledge.map.zoomOut', {
            defaultMessage: 'Zoom out',
          })}
          onClick={() => zoomAt(1 / ZOOM_STEP, width / 2, height / 2)}
        />
        <EuiButtonIcon
          iconType="bullseye"
          aria-label={i18n.translate('xpack.nightshift.knowledge.map.fit', {
            defaultMessage: 'Fit to screen',
          })}
          onClick={fit}
          data-test-subj="nightshiftKnowledgeMapFit"
        />
        {compact ? null : (
          <EuiToolTip content={fullScreenLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              buttonRef={fullScreenButton}
              iconType={fullScreen ? 'fullScreenExit' : 'fullScreen'}
              aria-label={fullScreenLabel}
              aria-pressed={fullScreen}
              onClick={() => setFullScreen((current) => !current)}
              data-test-subj="nightshiftKnowledgeMapFullScreen"
            />
          </EuiToolTip>
        )}
      </EuiPanel>
      {renderHoverCard && cardId && !drag.current?.moved ? (
        <HoverCardShell
          node={graph.byId.get(cardId)}
          position={layout.positions.get(cardId)}
          transform={t}
          width={width}
          height={height}
          render={renderHoverCard}
          onEnter={() => clearTimeout(cardTimer.current)}
          onLeave={hideCard}
        />
      ) : null}
      {topLeft || (foundIn && foundIn.length > 0) ? (
        <div
          data-test-subj="nightshiftKnowledgeMapTopLeft"
          className={css`
            position: absolute;
            left: ${euiTheme.size.s};
            top: calc(${euiTheme.size.s} + ${coveredTop}px);
            z-index: 2;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: ${euiTheme.size.s};
            max-block-size: calc(100% - ${euiTheme.size.l} - ${coveredTop}px);
          `}
        >
          {topLeft ? (
            <EuiPanel paddingSize="xs" hasShadow data-test-subj="nightshiftKnowledgeMapGroupBy">
              {topLeft}
            </EuiPanel>
          ) : null}
          {foundIn && foundIn.length > 0 ? (
            <FoundInOverlay titles={foundIn} narrow={narrow} />
          ) : null}
        </div>
      ) : null}
      {fullScreen && toolbar ? (
        <div
          ref={setToolbarEl}
          data-test-subj="nightshiftKnowledgeMapToolbar"
          className={css`
            position: absolute;
            inset-inline: 0;
            inset-block-start: 0;
            padding: ${euiTheme.size.s} ${euiTheme.size.m};
            background: ${euiTheme.colors.backgroundBasePlain};
            border-block-end: ${euiTheme.border.thin};
            line-height: normal;
            overflow: visible;
            z-index: 1;
          `}
        >
          {toolbar}
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      <div
        ref={setSlotEl}
        style={{ height: heightProp }}
        data-test-subj="nightshiftKnowledgeMapSlot"
      />
      {fullScreen ? (
        <EuiPortal>
          <div
            ref={setLayerEl}
            role="dialog"
            aria-label={i18n.translate('xpack.nightshift.knowledge.map.fullScreenLabel', {
              defaultMessage: 'Knowledge map, full screen',
            })}
            data-test-subj="nightshiftKnowledgeMapFullScreenLayer"
            className={css`
              position: fixed;
              inset-inline: 0;
              inset-block-end: 0;
              /* Below the page's fixed headers, and below flyouts so an entry opens above the map. */
              inset-block-start: var(--euiFixedHeadersOffset, 0px);
              z-index: ${Number(euiTheme.levels.maskBelowHeader)};
              background: ${euiTheme.colors.backgroundBasePlain};
            `}
          />
        </EuiPortal>
      ) : null}
      {createPortal(body, host)}
    </>
  );
}

const CARD_WIDTH = 280;
const CARD_GAP = 10;

/**
 * Places the hover card above the node (below when there is no room), centred on it and kept inside
 * the map, a gap clear of the node so it never covers what you are pointing at.
 */
const HoverCardShell = ({
  node,
  position,
  transform,
  width,
  height,
  render,
  onEnter,
  onLeave,
}: {
  onEnter?: () => void;
  onLeave?: () => void;
  node?: KnowledgeNode;
  position?: { x: number; y: number; r: number };
  transform: Transform;
  width: number;
  height: number;
  render: (node: KnowledgeNode) => React.ReactNode;
}) => {
  const { euiTheme } = useEuiTheme();
  if (!node || !position) {
    return null;
  }
  const x = position.x * transform.k + transform.x;
  const y = position.y * transform.k + transform.y;
  const radius = position.r * transform.k;
  const left = Math.min(Math.max(x, CARD_WIDTH / 2 + 8), Math.max(width - CARD_WIDTH / 2 - 8, 0));
  const above = y > height * 0.45;
  return (
    <div
      role="tooltip"
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      data-test-subj="nightshiftKnowledgeHoverCardShell"
      data-placement={above ? 'above' : 'below'}
      className={css`
        position: absolute;
        pointer-events: auto;
        z-index: 2;
        inline-size: ${CARD_WIDTH}px;
        left: ${left}px;
        top: ${above ? y - radius - CARD_GAP : y + radius + CARD_GAP}px;
        transform: translate(-50%, ${above ? '-100%' : '0'});
        padding: ${euiTheme.size.s} ${euiTheme.size.m};
        background: ${euiTheme.colors.backgroundBasePlain};
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.medium};
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
      `}
    >
      {render(node)}
    </div>
  );
};
